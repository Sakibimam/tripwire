// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

// src/DrillCurve.sol

/// @title DrillCurve
/// @notice A 40-bit short-Weierstrass curve y^2 = x^3 + ax + b over F_p, of prime order n.
/// It is deliberately weak: its discrete log falls to a laptop in about a second. Tripwire uses it
/// as the "fire drill" rung, so the whole alarm path can be exercised for real, today.
/// Every constant is derived from a public phrase by tools/gen_drill_curve.py (nothing up my sleeve).
library DrillCurve {
    uint256 internal constant P = 678315428977;
    uint256 internal constant A = 615981375519;
    uint256 internal constant B = 11202779234;
    uint256 internal constant N = 678316288201;
    uint256 internal constant GX = 119330258258;
    uint256 internal constant GY = 474364327582;

    function isOnCurve(uint256 x, uint256 y) internal pure returns (bool) {
        if (x >= P || y >= P) return false;
        return mulmod(y, y, P) == addmod(addmod(mulmod(mulmod(x, x, P), x, P), mulmod(A, x, P), P), B, P);
    }

    /// @dev Modular inverse by Fermat's little theorem. `v` must be non-zero mod P.
    function inv(uint256 v) internal pure returns (uint256 r) {
        r = 1;
        uint256 e = P - 2;
        while (e != 0) {
            if (e & 1 == 1) r = mulmod(r, v, P);
            v = mulmod(v, v, P);
            e >>= 1;
        }
    }

    /// @dev Affine addition. (0, 0) is the point at infinity; it is not on the curve because B != 0.
    function add(uint256 x1, uint256 y1, uint256 x2, uint256 y2) internal pure returns (uint256 x3, uint256 y3) {
        if (x1 == 0 && y1 == 0) return (x2, y2);
        if (x2 == 0 && y2 == 0) return (x1, y1);
        uint256 l;
        if (x1 == x2) {
            if (addmod(y1, y2, P) == 0) return (0, 0);
            l = mulmod(addmod(mulmod(3, mulmod(x1, x1, P), P), A, P), inv(mulmod(2, y1, P)), P);
        } else {
            l = mulmod(addmod(y2, P - y1, P), inv(addmod(x2, P - x1, P)), P);
        }
        x3 = addmod(mulmod(l, l, P), P - addmod(x1, x2, P), P);
        y3 = addmod(mulmod(l, addmod(x1, P - x3, P), P), P - y1, P);
    }

    /// @notice k * G, for 0 < k < N.
    function mulBase(uint256 k) internal pure returns (uint256 x, uint256 y) {
        uint256 bit = 1 << 39;
        while (bit != 0) {
            (x, y) = add(x, y, x, y);
            if (k & bit != 0) (x, y) = add(x, y, GX, GY);
            bit >>= 1;
        }
    }
}

// src/ITripwire.sol

/// @notice What any contract needs in order to react to Tripwire: one view call.
interface ITripwire {
    /// @return 0 = no break proven, 1 = drill curve broken (rehearsal registries only), 2 = secp256k1 broken. Never decreases.
    function level() external view returns (uint8);
}

// src/examples/CanaryPausedBridge.sol

/// @title CanaryPausedBridge
/// @notice A second, unrelated reader of the same registry, to show the canary is shared
/// infrastructure and not a private flag of the vault. It is a toy escrow: deposits always work,
/// releases signed by an ordinary key stop the moment secp256k1 is reported broken.
contract CanaryPausedBridge {
    ITripwire public immutable registry;
    address public immutable operator;
    mapping(address => uint256) public balanceOf;

    error Paused(uint8 level);
    error NotOperator();
    error Insufficient();
    error TransferFailed();

    constructor(ITripwire registry_, address operator_) {
        registry = registry_;
        operator = operator_;
    }

    modifier whileSecp256k1Holds() {
        uint8 l = registry.level();
        if (l >= 2) revert Paused(l);
        _;
    }

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function release(address depositor, address payable to, uint256 amount) external whileSecp256k1Holds {
        if (msg.sender != operator) revert NotOperator();
        if (balanceOf[depositor] < amount) revert Insufficient();
        balanceOf[depositor] -= amount;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Depositors can always take their own funds back, at any level.
    function withdraw(uint256 amount) external {
        if (balanceOf[msg.sender] < amount) revert Insufficient();
        balanceOf[msg.sender] -= amount;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}

// src/TripwireTreasury.sol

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

// src/TripwireVault.sol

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

// src/CanaryRegistry.sol

/// @title CanaryRegistry
/// @notice Two public keys nobody holds the private key for. Whoever proves they can use one
/// trips the matching rung, permanently, for every contract that reads `level()`.
///
/// Rung 1 (drill): a key on a 40-bit curve. Anyone can break it in seconds, for free, so it
/// exists only in rehearsal registries (`drillRung == true`), where the alarm path can be
/// exercised end to end. The canonical registry is built without it: there, `level()` can only
/// ever move on a signature from the secp256k1 canary key.
/// Rung 2 (secp256k1): a key on the curve that secures EVM accounts. A valid signature from it
/// means secp256k1 keys can be forged in public.
///
/// Limits, stated plainly: this detects a break that somebody chooses to demonstrate here. It
/// cannot detect an attacker who breaks secp256k1 and stays silent, and it is not a guarantee
/// of early warning. There is no owner, no admin and no way to reset a rung.
contract CanaryRegistry is ITripwire {
    uint8 public constant LEVEL_NORMAL = 0;
    uint8 public constant LEVEL_DRILL_BROKEN = 1;
    uint8 public constant LEVEL_SECP256K1_BROKEN = 2;

    string public constant DRILL_PHRASE = "Tripwire canary key v1: drill-40. Nobody chose this key.";
    string public constant SECP256K1_PHRASE = "Tripwire canary key v1: secp256k1. Nobody chose this key.";
    uint256 public constant PHRASE_COUNTER = 1;

    /// @notice Drill canary public key: the first point whose x is keccak256(DRILL_PHRASE, counter) mod p.
    uint256 public constant DRILL_QX = 381223915680;
    uint256 public constant DRILL_QY = 6260917406;

    /// @notice secp256k1 canary public key, derived the same way from SECP256K1_PHRASE.
    uint256 public constant SECP256K1_QX = 0xcbf080a78a4c75f67767807541f5e39cf8042ff8f9d084aaf8c709de2d663625;
    uint256 public constant SECP256K1_QY = 0x94c7f390d728625aad42d412ce1d4dcaf2c94676e00c8874d315be46f9e12292;
    address public constant SECP256K1_NOBODY = 0x3Fa5f833F7BD6001ad4191915Fc13ceeC551c16c;

    uint256 private constant SECP256K1_P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F;
    uint256 private constant SECP256K1_HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// @notice The address whose signature trips rung 2. SECP256K1_NOBODY in the real registry;
    /// a sandbox registry may use a key its creator holds so the last rung can be rehearsed.
    address public immutable secp256k1Canary;
    /// @notice Whether rung 1 exists here. False in the canonical registry: a rung anyone can
    /// trip for free must never change a real vault's cap.
    bool public immutable drillRung;

    uint64 public drillBrokenAt;
    uint64 public secp256k1BrokenAt;
    address public drillBreaker;
    address public secp256k1Breaker;

    event RungBroken(uint8 indexed level, address indexed breaker, uint256 timestamp);

    error AlreadyBroken();
    error InvalidProof();
    error ZeroCanary();
    error DrillRungOff();

    constructor(address secp256k1Canary_, bool drillRung_) {
        if (secp256k1Canary_ == address(0)) revert ZeroCanary();
        secp256k1Canary = secp256k1Canary_;
        drillRung = drillRung_;
    }

    /// @inheritdoc ITripwire
    function level() public view returns (uint8) {
        if (secp256k1BrokenAt != 0) return LEVEL_SECP256K1_BROKEN;
        if (drillBrokenAt != 0) return LEVEL_DRILL_BROKEN;
        return LEVEL_NORMAL;
    }

    /// @notice True when rung 2 is guarded by the key nobody holds and there is no drill rung:
    /// the only thing that can move this registry is a public break of secp256k1.
    function isCanonical() external view returns (bool) {
        return secp256k1Canary == SECP256K1_NOBODY && !drillRung;
    }

    /// @notice Trip rung 1 by revealing the drill key's discrete log: privateKey * G == Q.
    /// @dev The proof is the secret itself, so a pending proof can be copied by someone else.
    /// That only changes who is logged as `drillBreaker`; nothing is paid out.
    function proveDrillBreak(uint256 privateKey) external {
        if (!drillRung) revert DrillRungOff();
        if (drillBrokenAt != 0) revert AlreadyBroken();
        if (privateKey == 0 || privateKey >= DrillCurve.N) revert InvalidProof();
        (uint256 x, uint256 y) = DrillCurve.mulBase(privateKey);
        if (x != DRILL_QX || y != DRILL_QY) revert InvalidProof();
        drillBrokenAt = uint64(block.timestamp);
        drillBreaker = msg.sender;
        emit RungBroken(LEVEL_DRILL_BROKEN, msg.sender, block.timestamp);
    }

    /// @notice The digest a claimant must sign with the canary key. Bound to this chain, this
    /// registry and the claimant, so a proof cannot be replayed elsewhere or re-attributed.
    function breakProofDigest(address claimant) public view returns (bytes32) {
        return keccak256(abi.encode("Tripwire secp256k1 break proof", block.chainid, address(this), claimant));
    }

    /// @notice Trip rung 2 with a signature from the secp256k1 canary key over breakProofDigest(msg.sender).
    function proveSecp256k1Break(uint8 v, bytes32 r, bytes32 s) external {
        if (secp256k1BrokenAt != 0) revert AlreadyBroken();
        if (uint256(s) > SECP256K1_HALF_N || (v != 27 && v != 28)) revert InvalidProof();
        address signer = ecrecover(breakProofDigest(msg.sender), v, r, s);
        if (signer == address(0) || signer != secp256k1Canary) revert InvalidProof();
        secp256k1BrokenAt = uint64(block.timestamp);
        secp256k1Breaker = msg.sender;
        emit RungBroken(LEVEL_SECP256K1_BROKEN, msg.sender, block.timestamp);
    }

    /// @notice Recomputes, on chain, that both canary keys come from their public phrases:
    /// x = keccak256(phrase, counter) mod p, the point is on the curve, y is even, and the
    /// secp256k1 point hashes to SECP256K1_NOBODY. Anyone can call this to check nobody picked the keys.
    function verifyDerivation() external pure returns (bool) {
        if (uint256(keccak256(abi.encodePacked(DRILL_PHRASE, PHRASE_COUNTER))) % DrillCurve.P != DRILL_QX) {
            return false;
        }
        if (!DrillCurve.isOnCurve(DRILL_QX, DRILL_QY) || DRILL_QY & 1 != 0) return false;

        if (uint256(keccak256(abi.encodePacked(SECP256K1_PHRASE, PHRASE_COUNTER))) % SECP256K1_P != SECP256K1_QX) {
            return false;
        }
        uint256 rhs =
            addmod(mulmod(mulmod(SECP256K1_QX, SECP256K1_QX, SECP256K1_P), SECP256K1_QX, SECP256K1_P), 7, SECP256K1_P);
        if (mulmod(SECP256K1_QY, SECP256K1_QY, SECP256K1_P) != rhs || SECP256K1_QY & 1 != 0) return false;
        return address(uint160(uint256(keccak256(abi.encodePacked(SECP256K1_QX, SECP256K1_QY))))) == SECP256K1_NOBODY;
    }
}

// src/TripwireFactory.sol

/// @title TripwireFactory
/// @notice Deploys vaults. `createVault` attaches a vault to an existing registry. A new vault
/// is empty and refuses deposits until its owner has enrolled an ML-DSA-87 key.
/// `createSandbox` also deploys a private registry whose rung-2 canary is a key the caller
/// chooses, so one person can rehearse every level without touching anyone else's vault.
contract TripwireFactory {
    event VaultCreated(address indexed owner, address indexed vault, address indexed registry, bool sandbox);

    function createVault(ITripwire registry, uint256 capNormal, uint256 capDrill, uint256 period)
        external
        returns (TripwireVault vault)
    {
        vault = new TripwireVault(registry, msg.sender, capNormal, capDrill, period);
        emit VaultCreated(msg.sender, address(vault), address(registry), false);
    }

    function createSandbox(address sandboxCanary, uint256 capNormal, uint256 capDrill, uint256 period)
        external
        returns (CanaryRegistry registry, TripwireVault vault)
    {
        registry = new CanaryRegistry(sandboxCanary, true);
        vault = new TripwireVault(registry, msg.sender, capNormal, capDrill, period);
        emit VaultCreated(msg.sender, address(vault), address(registry), true);
    }
}

// src/TripwireTreasuryFactory.sol

/// @title TripwireTreasuryFactory
/// @notice Creates treasuries so that anyone can find them by event. It holds nothing and has
/// no authority over what it creates: the caller becomes the owner, and the treasury itself
/// checks the first ML-DSA-87 key's signature over every setting (TripwireTreasury.createDigest),
/// so this factory cannot create a treasury with settings the key did not sign.
///
/// A treasury is either production or a rehearsal, and the factory fixes the registry for each.
/// A production treasury can only use `canonicalRegistry`, which moves on nothing but a public
/// break of secp256k1. A rehearsal can only use a registry this factory made, whose alarm key
/// its creator holds. So a `TreasuryCreated` event from this factory with `rehearsal = false`
/// always means the canonical registry, and nobody holding a rehearsal registry's alarm key can
/// stop the everyday key of a production treasury.
///
/// A rehearsal registry's address must be known before the key signs, so it is created first
/// with `createRehearsalRegistry`, then passed to `createTreasury` with `rehearsal = true`.
contract TripwireTreasuryFactory {
    ITripwire public immutable canonicalRegistry;
    /// @notice Registries made by `createRehearsalRegistry`.
    mapping(address registry => bool) public isRehearsalRegistry;

    event TreasuryCreated(address indexed owner, address indexed treasury, address indexed registry, bool rehearsal);
    event RehearsalRegistryCreated(address indexed creator, address indexed registry);

    error NotCanonical();
    error WrongRegistry();

    constructor(CanaryRegistry canonicalRegistry_) {
        if (!canonicalRegistry_.isCanonical()) revert NotCanonical();
        canonicalRegistry = canonicalRegistry_;
    }

    /// @notice Create a treasury owned by the caller. Any value sent becomes its first deposit.
    function createTreasury(
        ITripwire registry,
        uint128 capNormal,
        uint128 capDrill,
        uint256 period,
        bool rehearsal,
        bytes calldata pqPubkey,
        bytes calldata possessionSig
    ) external payable returns (TripwireTreasury treasury) {
        if (rehearsal ? !isRehearsalRegistry[address(registry)] : registry != canonicalRegistry) {
            revert WrongRegistry();
        }
        treasury = new TripwireTreasury{value: msg.value}(
            registry, msg.sender, capNormal, capDrill, period, rehearsal, pqPubkey, possessionSig
        );
        emit TreasuryCreated(msg.sender, address(treasury), address(registry), rehearsal);
    }

    /// @notice Create a registry with a drill rung whose rung-2 canary is a key the caller
    /// chooses, for rehearsing the alarm levels. `createTreasury` accepts it only for a rehearsal.
    function createRehearsalRegistry(address rehearsalCanary) external returns (CanaryRegistry registry) {
        registry = new CanaryRegistry(rehearsalCanary, true);
        isRehearsalRegistry[address(registry)] = true;
        emit RehearsalRegistryCreated(msg.sender, address(registry));
    }
}

// src/_AuditAll.sol
