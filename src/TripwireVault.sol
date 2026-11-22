// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {ITripwire} from "./ITripwire.sol";

/// @title TripwireVault
/// @notice A treasury with two keys. The owner's ordinary (secp256k1) key can spend up to a cap
/// per period. The cap tightens by itself when the canary registry reports a break:
///
///   level 0 (normal)             owner key spends up to `capNormal` per period
///   level 1 (drill broken)       owner key spends up to `capDrill` per period
///   level 2 (secp256k1 broken)   owner key spends nothing
///
/// Anything above the cap, and every change of control (new owner, new post-quantum key), needs
/// an ML-DSA-87 signature checked by QoreChain's pqcVerify precompile. That path never closes.
///
/// There is no admin, no upgrade path and no way to raise a cap or lower the level.
contract TripwireVault {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    uint256 internal constant MLDSA87_PUBKEY_LENGTH = 2592;
    uint256 internal constant MLDSA87_SIGNATURE_LENGTH = 4627;
    uint256 internal constant REGISTRY_GAS = 50_000;
    /// @notice A post-quantum authorisation may not be valid for longer than this from the
    /// moment it is used, so a signed message that leaks cannot be held back indefinitely.
    uint256 public constant MAX_AUTH_LIFETIME = 7 days;

    bytes32 public constant ENROLL_TYPEHASH =
        keccak256("TripwireEnroll(uint256 chainId,address vault,bytes32 pqKeyHash)");
    bytes32 public constant SPEND_TYPEHASH = keccak256(
        "TripwireSpend(uint256 chainId,address vault,uint256 nonce,uint256 deadline,address to,uint256 amount)"
    );
    bytes32 public constant SET_OWNER_TYPEHASH =
        keccak256("TripwireSetOwner(uint256 chainId,address vault,uint256 nonce,uint256 deadline,address newOwner)");
    bytes32 public constant CANCEL_TYPEHASH =
        keccak256("TripwireCancel(uint256 chainId,address vault,uint256 nonce,uint256 deadline)");
    bytes32 public constant ROTATE_KEY_TYPEHASH = keccak256(
        "TripwireRotateKey(uint256 chainId,address vault,uint256 nonce,uint256 deadline,bytes32 newPqKeyHash)"
    );

    ITripwire public immutable registry;
    uint256 public immutable capNormal;
    uint256 public immutable capDrill;
    uint256 public immutable period;

    address public owner;
    /// @notice keccak256 of the enrolled ML-DSA-87 public key. Zero until `enroll` succeeds.
    bytes32 public pqKeyHash;
    /// @notice Counts post-quantum authorisations; each signature is usable once.
    uint256 public nonce;
    uint256 public windowStart;
    uint256 public spentInWindow;
    uint256 private _entered;

    event Deposited(address indexed from, uint256 amount);
    event PqKeyEnrolled(bytes32 indexed pqKeyHash);
    event PqKeyRotated(bytes32 indexed oldPqKeyHash, bytes32 indexed newPqKeyHash, uint256 nonce);
    event OwnerChanged(address indexed oldOwner, address indexed newOwner, uint256 nonce);
    event AuthorisationCancelled(uint256 nonce);
    event Spent(address indexed to, uint256 amount, uint8 level, bool postQuantum, uint256 nonce);

    error NotOwner();
    error NotArmed();
    error OwnerKeyFrozen();
    error AlreadyArmed();
    error ZeroAddress();
    error ZeroAmount();
    error BadConfig();
    error Expired();
    error DeadlineTooFar();
    error WrongPqKey();
    error BadPqSignature();
    error OverCap(uint256 requested, uint256 remaining);
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_entered == 1) revert Reentrancy();
        _entered = 1;
        _;
        _entered = 0;
    }

    /// @dev Not payable: a vault holds nothing until a post-quantum key is bound to it.
    constructor(ITripwire registry_, address owner_, uint256 capNormal_, uint256 capDrill_, uint256 period_) {
        if (address(registry_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        if (capDrill_ > capNormal_ || period_ == 0) revert BadConfig();
        registry = registry_;
        owner = owner_;
        capNormal = capNormal_;
        capDrill = capDrill_;
        period = period_;
    }

    /// @notice Deposits are refused until a post-quantum key is enrolled, so the vault never
    /// holds funds that only an ordinary key guards, or that no key could release.
    receive() external payable {
        if (pqKeyHash == bytes32(0)) revert NotArmed();
        emit Deposited(msg.sender, msg.value);
    }

    // ----------------------------------------------------------------- views

    /// @notice Current alarm level, read live from the registry.
    /// @dev The registry is an external contract chosen at deployment. If it reverts, runs out
    /// of its gas allowance or returns anything but one word, the vault assumes the worst
    /// (level 2): the ordinary key is frozen and the post-quantum path stays open. A registry
    /// can therefore never block a post-quantum spend.
    function level() public view returns (uint8) {
        (bool ok, bytes memory ret) =
            address(registry).staticcall{gas: REGISTRY_GAS}(abi.encodeCall(ITripwire.level, ()));
        if (!ok || ret.length != 32) return 2;
        uint256 l = uint256(bytes32(ret));
        return l > 2 ? 2 : uint8(l);
    }

    /// @notice What the owner's ordinary key may spend per period at the current level.
    function currentCap() public view returns (uint256) {
        uint8 l = level();
        if (l == 0) return capNormal;
        if (l == 1) return capDrill;
        return 0;
    }

    /// @notice What the owner's ordinary key can still spend right now.
    function remainingAllowance() public view returns (uint256) {
        uint256 cap = currentCap();
        uint256 spent = block.timestamp >= windowStart + period ? 0 : spentInWindow;
        return cap > spent ? cap - spent : 0;
    }

    function enrollDigest(bytes32 pqKeyHash_) public view returns (bytes32) {
        return keccak256(abi.encode(ENROLL_TYPEHASH, block.chainid, address(this), pqKeyHash_));
    }

    function spendDigest(address to, uint256 amount, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(SPEND_TYPEHASH, block.chainid, address(this), nonce_, deadline, to, amount));
    }

    function setOwnerDigest(address newOwner, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(SET_OWNER_TYPEHASH, block.chainid, address(this), nonce_, deadline, newOwner));
    }

    function cancelDigest(uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(CANCEL_TYPEHASH, block.chainid, address(this), nonce_, deadline));
    }

    function rotateKeyDigest(bytes32 newPqKeyHash, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(ROTATE_KEY_TYPEHASH, block.chainid, address(this), nonce_, deadline, newPqKeyHash));
    }

    // ------------------------------------------------------------ enrollment

    /// @notice One-time: the owner binds an ML-DSA-87 public key to this vault. The key must
    /// sign enrollDigest, proving the owner really holds it. Nothing can be deposited or spent
    /// before this; the first deposit may ride along with the call.
    /// @dev At level 2 the owner key is presumed forgeable, so enrollment is refused. The vault
    /// is empty at that point, so nothing is stranded.
    function enroll(bytes calldata pqPubkey, bytes calldata possessionSig) external payable {
        if (msg.sender != owner) revert NotOwner();
        if (pqKeyHash != bytes32(0)) revert AlreadyArmed();
        if (level() >= 2) revert OwnerKeyFrozen();
        bytes32 h = keccak256(pqPubkey);
        _requirePq(pqPubkey, possessionSig, enrollDigest(h));
        pqKeyHash = h;
        emit PqKeyEnrolled(h);
        if (msg.value != 0) emit Deposited(msg.sender, msg.value);
    }

    // -------------------------------------------------------------- spending

    /// @notice Spend with the owner's ordinary key, inside the current cap.
    function spend(address payable to, uint256 amount) external nonReentrant {
        if (msg.sender != owner) revert NotOwner();
        if (pqKeyHash == bytes32(0)) revert NotArmed();
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint8 l = level();
        if (block.timestamp >= windowStart + period) {
            windowStart = block.timestamp;
            spentInWindow = 0;
        }
        uint256 cap = l == 0 ? capNormal : l == 1 ? capDrill : 0;
        uint256 remaining = cap > spentInWindow ? cap - spentInWindow : 0;
        if (amount > remaining) revert OverCap(amount, remaining);
        spentInWindow += amount;
        emit Spent(to, amount, l, false, nonce);
        _send(to, amount);
    }

    /// @notice Spend any amount with an ML-DSA-87 signature over spendDigest(to, amount, nonce, deadline).
    /// Anyone may submit it: the signature is the authorisation, so this still works when no
    /// ordinary key can be trusted.
    function spendPQ(
        address payable to,
        uint256 amount,
        uint256 deadline,
        bytes calldata pqPubkey,
        bytes calldata pqSig
    ) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint256 n = _usePq(pqPubkey, pqSig, deadline, spendDigest(to, amount, nonce, deadline));
        emit Spent(to, amount, level(), true, n);
        _send(to, amount);
    }

    // --------------------------------------------------------------- control

    /// @notice Replace the owner. Only with a post-quantum signature.
    function setOwnerPQ(address newOwner, uint256 deadline, bytes calldata pqPubkey, bytes calldata pqSig) external {
        if (newOwner == address(0)) revert ZeroAddress();
        uint256 n = _usePq(pqPubkey, pqSig, deadline, setOwnerDigest(newOwner, nonce, deadline));
        emit OwnerChanged(owner, newOwner, n);
        owner = newOwner;
    }

    /// @notice Void every authorisation signed for the current nonce (a leaked or regretted
    /// one) by using the nonce up. Needs a post-quantum signature over cancelDigest.
    function cancelPQ(uint256 deadline, bytes calldata pqPubkey, bytes calldata pqSig) external {
        emit AuthorisationCancelled(_usePq(pqPubkey, pqSig, deadline, cancelDigest(nonce, deadline)));
    }

    /// @notice Replace the post-quantum key. The current key authorises the change and the new
    /// key proves possession by signing enrollDigest.
    function rotateKeyPQ(
        bytes calldata newPqPubkey,
        bytes calldata newKeyPossessionSig,
        uint256 deadline,
        bytes calldata pqPubkey,
        bytes calldata pqSig
    ) external {
        bytes32 newHash = keccak256(newPqPubkey);
        uint256 n = _usePq(pqPubkey, pqSig, deadline, rotateKeyDigest(newHash, nonce, deadline));
        _requirePq(newPqPubkey, newKeyPossessionSig, enrollDigest(newHash));
        emit PqKeyRotated(pqKeyHash, newHash, n);
        pqKeyHash = newHash;
    }

    // -------------------------------------------------------------- internal

    function _usePq(bytes calldata pqPubkey, bytes calldata pqSig, uint256 deadline, bytes32 digest)
        internal
        returns (uint256 usedNonce)
    {
        bytes32 enrolled = pqKeyHash;
        if (enrolled == bytes32(0)) revert NotArmed();
        if (block.timestamp > deadline) revert Expired();
        if (deadline - block.timestamp > MAX_AUTH_LIFETIME) revert DeadlineTooFar();
        if (keccak256(pqPubkey) != enrolled) revert WrongPqKey();
        _requirePq(pqPubkey, pqSig, digest);
        usedNonce = nonce;
        nonce = usedNonce + 1;
    }

    function _requirePq(bytes calldata pqPubkey, bytes calldata pqSig, bytes32 digest) internal view {
        if (pqPubkey.length != MLDSA87_PUBKEY_LENGTH || pqSig.length != MLDSA87_SIGNATURE_LENGTH) {
            revert BadPqSignature();
        }
        (bool ok, bytes memory ret) = PQC_VERIFY.staticcall(
            abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pqPubkey, pqSig, abi.encodePacked(digest))
        );
        // Fail closed: a missing precompile, a revert or anything but an exact `true` is a refusal.
        if (!ok || ret.length != 32 || uint256(bytes32(ret)) != 1) revert BadPqSignature();
    }

    function _send(address payable to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
