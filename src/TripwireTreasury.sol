// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {ITripwire} from "./ITripwire.sol";

/// @title TripwireTreasury
/// @notice The second-generation vault: the same two-key rule as TripwireVault, for a treasury
/// that holds tokens and has to act on chain, not only pay out native QOR.
///
///   - The owner's ordinary (secp256k1) key spends native QOR and ERC-20 tokens, each inside its
///     own cap per period. A token with no cap set cannot be spent by the ordinary key at all.
///   - The cap tightens with the canary registry's level exactly as in TripwireVault: level 1
///     uses the drill cap, level 2 means the ordinary key spends nothing.
///   - The owner, or a guardian the post-quantum key names, can freeze the ordinary key at once.
///   - One ML-DSA-87 key is enough to start. More can be enrolled and a threshold set, so that
///     M of N keys must sign (shared approval), or so that a backup key exists (1 of 2).
///   - Anything above a cap, lifting a freeze, any call to another contract, and every change of control needs an
///     ML-DSA-87 signature checked by QoreChain's pqcVerify precompile.
///
/// There is no admin and no upgrade path.
contract TripwireTreasury {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    uint256 internal constant MLDSA87_PUBKEY_LENGTH = 2592;
    uint256 internal constant MLDSA87_SIGNATURE_LENGTH = 4627;
    uint256 internal constant REGISTRY_GAS = 50_000;
    uint256 public constant MAX_AUTH_LIFETIME = 7 days;
    /// @notice Stands for native QOR wherever a token address is expected.
    address public constant NATIVE = address(0);
    /// @notice Most signers a threshold may require. Each ML-DSA-87 check costs about 312k gas
    /// on Diana with its calldata, so 16 signers stay well inside one 30M-gas transaction; a
    /// threshold that could not fit would lock the post-quantum path for good.
    uint256 public constant MAX_THRESHOLD = 16;

    bytes32 public constant CREATE_TYPEHASH = keccak256(
        "TripwireTreasuryCreate(uint256 chainId,address registry,address owner,uint256 capNormal,uint256 capDrill,uint256 period,bool rehearsal,bytes32 pqKeyHash)"
    );
    bytes32 public constant ENROLL_TYPEHASH =
        keccak256("TripwireTreasuryEnroll(uint256 chainId,address treasury,bytes32 pqKeyHash)");
    bytes32 public constant SPEND_TYPEHASH = keccak256(
        "TripwireTreasurySpend(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address token,address to,uint256 amount)"
    );
    bytes32 public constant EXECUTE_TYPEHASH = keccak256(
        "TripwireTreasuryExecute(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address target,uint256 value,bytes32 dataHash)"
    );
    bytes32 public constant SET_CAP_TYPEHASH = keccak256(
        "TripwireTreasurySetCap(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address token,uint256 capNormal,uint256 capDrill)"
    );
    bytes32 public constant UNFREEZE_TYPEHASH =
        keccak256("TripwireTreasuryUnfreeze(uint256 chainId,address treasury,uint256 nonce,uint256 deadline)");
    bytes32 public constant SET_GUARDIAN_TYPEHASH = keccak256(
        "TripwireTreasurySetGuardian(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address newGuardian)"
    );
    bytes32 public constant SET_OWNER_TYPEHASH = keccak256(
        "TripwireTreasurySetOwner(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address newOwner)"
    );
    bytes32 public constant CANCEL_TYPEHASH =
        keccak256("TripwireTreasuryCancel(uint256 chainId,address treasury,uint256 nonce,uint256 deadline)");
    bytes32 public constant ADD_KEY_TYPEHASH = keccak256(
        "TripwireTreasuryAddKey(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,bytes32 newPqKeyHash)"
    );
    bytes32 public constant REMOVE_KEY_TYPEHASH = keccak256(
        "TripwireTreasuryRemoveKey(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,bytes32 pqKeyHash)"
    );
    bytes32 public constant SET_THRESHOLD_TYPEHASH = keccak256(
        "TripwireTreasurySetThreshold(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,uint256 threshold)"
    );

    /// @notice A post-quantum authorisation: `threshold` or more enrolled ML-DSA-87 public keys,
    /// ordered by ascending keccak256 hash, each with its signature over the action's digest,
    /// and the time after which the signatures are refused.
    struct PqAuth {
        uint256 deadline;
        bytes[] pubkeys;
        bytes[] sigs;
    }

    struct Cap {
        uint128 normal;
        uint128 drill;
    }

    struct Window {
        uint64 start;
        uint192 spent;
    }

    ITripwire public immutable registry;
    uint256 public immutable period;
    /// @notice True only for a sandbox treasury. See `level`.
    bool public immutable rehearsal;

    address public owner;
    /// @notice Enrolled ML-DSA-87 public keys, by keccak256 hash.
    mapping(bytes32 pqKeyHash => bool) public isPqKey;
    /// @notice How many keys are enrolled. Never zero.
    uint256 public keyCount;
    /// @notice How many different enrolled keys must sign a post-quantum action.
    uint256 public threshold;
    /// @notice Counts post-quantum authorisations; each signature is usable once.
    uint256 public nonce;
    /// @notice May freeze the ordinary key and do nothing else: a second device, a colleague or
    /// a watcher service. Zero when unset.
    address public guardian;
    /// @notice While true the ordinary key spends nothing, as at level 2. Set by `freeze`,
    /// cleared only with a post-quantum signature.
    bool public frozen;
    /// @notice Per-asset caps for the ordinary key. NATIVE is address(0).
    mapping(address token => Cap) public caps;
    mapping(address token => Window) public windows;
    uint256 private _entered;

    event Deposited(address indexed from, uint256 amount);
    event PqKeyEnrolled(bytes32 indexed pqKeyHash);
    event PqKeyAdded(bytes32 indexed pqKeyHash, uint256 nonce);
    event PqKeyRemoved(bytes32 indexed pqKeyHash, uint256 nonce);
    event ThresholdChanged(uint256 threshold, uint256 nonce);
    event OwnerChanged(address indexed oldOwner, address indexed newOwner, uint256 nonce);
    event AuthorisationCancelled(uint256 nonce);
    event Frozen(address indexed by);
    event Unfrozen(uint256 nonce);
    event GuardianChanged(address indexed oldGuardian, address indexed newGuardian, uint256 nonce);
    event CapSet(address indexed token, uint256 capNormal, uint256 capDrill, uint256 nonce);
    event Spent(
        address indexed token, address indexed to, uint256 amount, uint8 level, bool postQuantum, uint256 nonce
    );
    event Executed(address indexed target, uint256 value, bytes32 dataHash, uint256 nonce);

    error NotOwner();
    error NotOwnerOrGuardian();
    error OwnerKeyFrozen();
    error ZeroAddress();
    error ZeroAmount();
    error BadConfig();
    error Expired();
    error DeadlineTooFar();
    error WrongPqKey();
    error TooFewSignatures();
    error KeysNotAscending();
    error KeyAlreadyEnrolled();
    error BadThreshold();
    error BadPqSignature();
    error OverCap(uint256 requested, uint256 remaining);
    error TransferFailed();
    error CallFailed(bytes returnData);
    error SelfCall();
    error Reentrancy();

    modifier nonReentrant() {
        if (_entered == 1) revert Reentrancy();
        _entered = 1;
        _;
        _entered = 0;
    }

    /// @notice The first post-quantum key is bound here, in the same transaction that creates
    /// the treasury, so there is never a moment when the ordinary key alone decides who holds
    /// post-quantum authority over anything sent to this address.
    /// @param rehearsal_ True only for a sandbox: lets the drill rung tighten the caps.
    /// @param possessionSig The key's ML-DSA-87 signature over createDigest: the chain, every
    /// parameter here and the key's hash. It is not bound to this address (which the signer may
    /// not know yet), so replaying it can only create an identical treasury: same registry,
    /// owner, caps, period, rehearsal flag and key. It cannot create one with other settings.
    constructor(
        ITripwire registry_,
        address owner_,
        uint128 capNormal_,
        uint128 capDrill_,
        uint256 period_,
        bool rehearsal_,
        bytes memory pqPubkey,
        bytes memory possessionSig
    ) payable {
        if (address(registry_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        if (capDrill_ > capNormal_ || period_ == 0) revert BadConfig();
        registry = registry_;
        owner = owner_;
        period = period_;
        rehearsal = rehearsal_;
        caps[NATIVE] = Cap(capNormal_, capDrill_);
        emit CapSet(NATIVE, capNormal_, capDrill_, 0);
        bytes32 h = keccak256(pqPubkey);
        _requirePq(
            pqPubkey, possessionSig, createDigest(registry_, owner_, capNormal_, capDrill_, period_, rehearsal_, h)
        );
        isPqKey[h] = true;
        keyCount = 1;
        threshold = 1;
        emit PqKeyEnrolled(h);
        if (msg.value != 0) emit Deposited(msg.sender, msg.value);
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    // ----------------------------------------------------------------- views

    /// @notice Current alarm level, read live from the registry; any failure reads as level 2.
    /// @dev Level 1 is the drill rung, which anyone can trip for free. Outside a rehearsal it is
    /// read as level 0, whatever registry this treasury points at, so it never cuts a cap.
    function level() public view returns (uint8) {
        (bool ok, bytes memory ret) =
            address(registry).staticcall{gas: REGISTRY_GAS}(abi.encodeCall(ITripwire.level, ()));
        if (!ok || ret.length != 32) return 2;
        uint256 l = uint256(bytes32(ret));
        if (l >= 2) return 2;
        return l == 1 && rehearsal ? 1 : 0;
    }

    /// @notice What the ordinary key may spend of `token` per period at the current level.
    function currentCap(address token) public view returns (uint256) {
        if (frozen) return 0;
        return _capAt(token, level());
    }

    /// @notice What the ordinary key can still spend of `token` right now.
    function remainingAllowance(address token) public view returns (uint256) {
        uint256 cap = currentCap(token);
        Window memory w = windows[token];
        uint256 spent = block.timestamp >= w.start + period ? 0 : w.spent;
        return cap > spent ? cap - spent : 0;
    }

    /// @notice What the first key signs when the treasury is created: possession of the key and
    /// every setting the treasury is created with.
    function createDigest(
        ITripwire registry_,
        address owner_,
        uint128 capNormal_,
        uint128 capDrill_,
        uint256 period_,
        bool rehearsal_,
        bytes32 pqKeyHash_
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                CREATE_TYPEHASH,
                block.chainid,
                registry_,
                owner_,
                uint256(capNormal_),
                uint256(capDrill_),
                period_,
                rehearsal_,
                pqKeyHash_
            )
        );
    }

    /// @notice What a key added later signs to prove possession.
    function enrollDigest(bytes32 pqKeyHash_) public view returns (bytes32) {
        return keccak256(abi.encode(ENROLL_TYPEHASH, block.chainid, address(this), pqKeyHash_));
    }

    function spendDigest(address token, address to, uint256 amount, uint256 nonce_, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(SPEND_TYPEHASH, block.chainid, address(this), nonce_, deadline, token, to, amount));
    }

    function executeDigest(address target, uint256 value, bytes calldata data, uint256 nonce_, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(EXECUTE_TYPEHASH, block.chainid, address(this), nonce_, deadline, target, value, keccak256(data))
        );
    }

    function setCapDigest(address token, uint128 capNormal, uint128 capDrill, uint256 nonce_, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(SET_CAP_TYPEHASH, block.chainid, address(this), nonce_, deadline, token, capNormal, capDrill)
        );
    }

    function unfreezeDigest(uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(UNFREEZE_TYPEHASH, block.chainid, address(this), nonce_, deadline));
    }

    function setGuardianDigest(address newGuardian, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(SET_GUARDIAN_TYPEHASH, block.chainid, address(this), nonce_, deadline, newGuardian));
    }

    function setOwnerDigest(address newOwner, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(SET_OWNER_TYPEHASH, block.chainid, address(this), nonce_, deadline, newOwner));
    }

    function cancelDigest(uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(CANCEL_TYPEHASH, block.chainid, address(this), nonce_, deadline));
    }

    function addKeyDigest(bytes32 newPqKeyHash, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(ADD_KEY_TYPEHASH, block.chainid, address(this), nonce_, deadline, newPqKeyHash));
    }

    function removeKeyDigest(bytes32 pqKeyHash, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(REMOVE_KEY_TYPEHASH, block.chainid, address(this), nonce_, deadline, pqKeyHash));
    }

    function setThresholdDigest(uint256 threshold_, uint256 nonce_, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(SET_THRESHOLD_TYPEHASH, block.chainid, address(this), nonce_, deadline, threshold_));
    }

    // -------------------------------------------------------------- spending

    /// @notice Spend native QOR (token = address(0)) or an ERC-20 with the owner's ordinary key,
    /// inside that asset's current cap.
    function spend(address token, address to, uint256 amount) external nonReentrant {
        if (msg.sender != owner) revert NotOwner();
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (frozen) revert OwnerKeyFrozen();
        uint8 l = level();
        Window memory w = windows[token];
        if (block.timestamp >= w.start + period) w = Window(uint64(block.timestamp), 0);
        uint256 cap = _capAt(token, l);
        uint256 remaining = cap > w.spent ? cap - w.spent : 0;
        if (amount > remaining) revert OverCap(amount, remaining);
        w.spent += uint192(amount);
        windows[token] = w;
        emit Spent(token, to, amount, l, false, nonce);
        _send(token, to, amount);
    }

    /// @notice Spend any amount of any asset with an ML-DSA-87 signature. Anyone may submit it.
    function spendPQ(address token, address to, uint256 amount, PqAuth calldata auth) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint256 n = _usePq(auth, spendDigest(token, to, amount, nonce, auth.deadline));
        emit Spent(token, to, amount, level(), true, n);
        _send(token, to, amount);
    }

    /// @notice Call another contract from the treasury (stake, swap, vote, approve) with an
    /// ML-DSA-87 signature over the exact target, value and calldata. The ordinary key can never
    /// do this: a call can move any asset, so no cap could bound it.
    /// @dev The treasury cannot call itself, so every change of its own state goes through the
    /// function written for it.
    function executePQ(address target, uint256 value, bytes calldata data, PqAuth calldata auth)
        external
        nonReentrant
        returns (bytes memory ret)
    {
        if (target == address(0)) revert ZeroAddress();
        if (target == address(this)) revert SelfCall();
        uint256 n = _usePq(auth, executeDigest(target, value, data, nonce, auth.deadline));
        emit Executed(target, value, keccak256(data), n);
        bool ok;
        (ok, ret) = target.call{value: value}(data);
        if (!ok) revert CallFailed(ret);
    }

    // --------------------------------------------------------------- control

    /// @notice Stop the ordinary key at once, without waiting for any public proof: for a lost
    /// laptop, a phished key or a spend nobody recognises. The owner or the guardian can do it.
    /// @dev Someone who stole the ordinary key can call this too, and so can a guardian gone
    /// wrong, again after every unfreeze. Post-quantum actions work while frozen, so the remedy
    /// is to replace the owner (setOwnerPQ) or the guardian (setGuardianPQ) first, then unfreeze.
    /// Someone who stole the ordinary key can call this too. All it costs the treasury is
    /// one post-quantum signature to undo, and the thief has frozen themselves out.
    function freeze() external {
        if (msg.sender != owner && msg.sender != guardian) revert NotOwnerOrGuardian();
        frozen = true;
        emit Frozen(msg.sender);
    }

    /// @notice Lift a freeze. Only with a post-quantum signature.
    function unfreezePQ(PqAuth calldata auth) external {
        uint256 n = _usePq(auth, unfreezeDigest(nonce, auth.deadline));
        frozen = false;
        emit Unfrozen(n);
    }

    /// @notice Name or remove (address(0)) the guardian. Only with a post-quantum signature.
    function setGuardianPQ(address newGuardian, PqAuth calldata auth) external {
        uint256 n = _usePq(auth, setGuardianDigest(newGuardian, nonce, auth.deadline));
        emit GuardianChanged(guardian, newGuardian, n);
        guardian = newGuardian;
    }

    /// @notice Set the ordinary key's caps for one asset. Only with a post-quantum signature.
    function setCapPQ(address token, uint128 capNormal, uint128 capDrill, PqAuth calldata auth) external {
        if (capDrill > capNormal) revert BadConfig();
        uint256 n = _usePq(auth, setCapDigest(token, capNormal, capDrill, nonce, auth.deadline));
        caps[token] = Cap(capNormal, capDrill);
        emit CapSet(token, capNormal, capDrill, n);
    }

    /// @notice Replace the owner. Only with a post-quantum signature.
    function setOwnerPQ(address newOwner, PqAuth calldata auth) external {
        if (newOwner == address(0)) revert ZeroAddress();
        uint256 n = _usePq(auth, setOwnerDigest(newOwner, nonce, auth.deadline));
        emit OwnerChanged(owner, newOwner, n);
        owner = newOwner;
    }

    /// @notice Void every authorisation signed for the current nonce by using the nonce up.
    function cancelPQ(PqAuth calldata auth) external {
        emit AuthorisationCancelled(_usePq(auth, cancelDigest(nonce, auth.deadline)));
    }

    /// @notice Enroll another ML-DSA-87 key: a co-signer, or a backup kept somewhere else. The
    /// new key proves possession by signing enrollDigest. The threshold does not change.
    function addKeyPQ(bytes calldata newPqPubkey, bytes calldata newKeyPossessionSig, PqAuth calldata auth) external {
        bytes32 h = keccak256(newPqPubkey);
        if (isPqKey[h]) revert KeyAlreadyEnrolled();
        uint256 n = _usePq(auth, addKeyDigest(h, nonce, auth.deadline));
        _requirePq(newPqPubkey, newKeyPossessionSig, enrollDigest(h));
        isPqKey[h] = true;
        keyCount += 1;
        emit PqKeyAdded(h, n);
    }

    /// @notice Remove an enrolled key (lost, leaked, or a co-signer who left). Refused if fewer
    /// keys than the threshold would remain.
    function removeKeyPQ(bytes32 pqKeyHash, PqAuth calldata auth) external {
        if (!isPqKey[pqKeyHash]) revert WrongPqKey();
        if (keyCount - 1 < threshold) revert BadThreshold();
        uint256 n = _usePq(auth, removeKeyDigest(pqKeyHash, nonce, auth.deadline));
        isPqKey[pqKeyHash] = false;
        keyCount -= 1;
        emit PqKeyRemoved(pqKeyHash, n);
    }

    /// @notice Set how many enrolled keys must sign: between 1 and the number enrolled, and at
    /// most MAX_THRESHOLD.
    function setThresholdPQ(uint256 threshold_, PqAuth calldata auth) external {
        if (threshold_ == 0 || threshold_ > keyCount || threshold_ > MAX_THRESHOLD) revert BadThreshold();
        uint256 n = _usePq(auth, setThresholdDigest(threshold_, nonce, auth.deadline));
        threshold = threshold_;
        emit ThresholdChanged(threshold_, n);
    }

    // -------------------------------------------------------------- internal

    function _capAt(address token, uint8 l) internal view returns (uint256) {
        if (l == 0) return caps[token].normal;
        if (l == 1) return caps[token].drill;
        return 0;
    }

    function _usePq(PqAuth calldata auth, bytes32 digest) internal returns (uint256 usedNonce) {
        if (block.timestamp > auth.deadline) revert Expired();
        if (auth.deadline - block.timestamp > MAX_AUTH_LIFETIME) revert DeadlineTooFar();
        uint256 count = auth.pubkeys.length;
        if (count < threshold || count != auth.sigs.length) revert TooFewSignatures();
        bytes32 previous;
        for (uint256 i; i < count; ++i) {
            bytes32 h = keccak256(auth.pubkeys[i]);
            // Strictly ascending hashes: the same key cannot be counted twice.
            if (i != 0 && h <= previous) revert KeysNotAscending();
            if (!isPqKey[h]) revert WrongPqKey();
            _requirePq(auth.pubkeys[i], auth.sigs[i], digest);
            previous = h;
        }
        usedNonce = nonce;
        nonce = usedNonce + 1;
    }

    function _requirePq(bytes memory pqPubkey, bytes memory pqSig, bytes32 digest) internal view {
        if (pqPubkey.length != MLDSA87_PUBKEY_LENGTH || pqSig.length != MLDSA87_SIGNATURE_LENGTH) {
            revert BadPqSignature();
        }
        (bool ok, bytes memory ret) = PQC_VERIFY.staticcall(
            abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pqPubkey, pqSig, abi.encodePacked(digest))
        );
        // Fail closed: a missing precompile, a revert or anything but an exact `true` is a refusal.
        if (!ok || ret.length != 32 || uint256(bytes32(ret)) != 1) revert BadPqSignature();
    }

    function _send(address token, address to, uint256 amount) internal {
        if (token == NATIVE) {
            (bool sent,) = to.call{value: amount}("");
            if (!sent) revert TransferFailed();
            return;
        }
        // Tokens that return nothing are accepted; an address with no code is not.
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        if (!ok || token.code.length == 0 || (ret.length != 0 && (ret.length != 32 || uint256(bytes32(ret)) != 1))) {
            revert TransferFailed();
        }
    }
}
