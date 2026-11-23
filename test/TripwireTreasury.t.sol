// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {ITripwire} from "../src/ITripwire.sol";
import {TripwireTreasury} from "../src/TripwireTreasury.sol";

contract Token {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

/// Like USDT: transfer returns nothing.
contract SilentToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }
}

contract FalseToken {
    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

/// Stands for any protocol a treasury deposits into.
contract Staking {
    Token public token;
    mapping(address => uint256) public staked;

    constructor(Token t) {
        token = t;
    }

    function stake(uint256 amount) external payable {
        if (amount != 0) token.transferFrom(msg.sender, address(this), amount);
        staked[msg.sender] += amount + msg.value;
    }

    function fail() external pure {
        revert("nope");
    }
}

contract TripwireTreasuryTest is Base {
    address constant NATIVE = address(0);
    TripwireTreasury t;
    Token token;
    Staking staking;
    uint256 deadline;

    function setUp() public override {
        super.setUp();
        t = _create(owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), true, pqKey);
        vm.deal(address(t), 100 ether);
        token = new Token();
        token.mint(address(t), 1000e18);
        staking = new Staking(token);
        deadline = block.timestamp + 1 hours;
    }

    function _creationSig(
        ITripwire registry_,
        address owner_,
        uint128 capNormal,
        uint128 capDrill,
        bool rehearsal,
        bytes memory key
    ) internal view returns (bytes memory) {
        bytes32 digest = keccak256(
            abi.encode(
                keccak256(
                    "TripwireTreasuryCreate(uint256 chainId,address registry,address owner,uint256 capNormal,uint256 capDrill,uint256 period,bool rehearsal,bytes32 pqKeyHash)"
                ),
                block.chainid,
                registry_,
                owner_,
                uint256(capNormal),
                uint256(capDrill),
                PERIOD,
                rehearsal,
                keccak256(key)
            )
        );
        return _sig(key, digest);
    }

    function _create(address owner_, uint128 capNormal, uint128 capDrill, bool rehearsal, bytes memory key)
        internal
        returns (TripwireTreasury)
    {
        return new TripwireTreasury(
            registry,
            owner_,
            capNormal,
            capDrill,
            PERIOD,
            rehearsal,
            key,
            _creationSig(registry, owner_, capNormal, capDrill, rehearsal, key)
        );
    }

    function _auth(bytes32 digest) internal view returns (TripwireTreasury.PqAuth memory) {
        return _authWith(pqKey, digest);
    }

    function _authWith(bytes memory key, bytes32 digest) internal view returns (TripwireTreasury.PqAuth memory a) {
        a.deadline = deadline;
        a.pubkeys = new bytes[](1);
        a.sigs = new bytes[](1);
        a.pubkeys[0] = key;
        a.sigs[0] = _sig(key, digest);
    }

    /// Both test keys, in ascending hash order.
    function _authBoth(bytes32 digest) internal view returns (TripwireTreasury.PqAuth memory a) {
        (bytes memory lo, bytes memory hi) =
            keccak256(pqKey) < keccak256(otherPqKey) ? (pqKey, otherPqKey) : (otherPqKey, pqKey);
        a.deadline = deadline;
        a.pubkeys = new bytes[](2);
        a.sigs = new bytes[](2);
        a.pubkeys[0] = lo;
        a.sigs[0] = _sig(lo, digest);
        a.pubkeys[1] = hi;
        a.sigs[1] = _sig(hi, digest);
    }

    function _addOtherKey() internal {
        bytes32 h = keccak256(otherPqKey);
        t.addKeyPQ(otherPqKey, _sig(otherPqKey, t.enrollDigest(h)), _auth(t.addKeyDigest(h, t.nonce(), deadline)));
    }

    function _setCap(address asset, uint128 normal, uint128 drill) internal {
        t.setCapPQ(asset, normal, drill, _auth(t.setCapDigest(asset, normal, drill, t.nonce(), deadline)));
    }

    // ---------------------------------------------------------------- tokens

    function test_tokenWithoutCapCannotBeSpentByOrdinaryKey() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, 1, 0));
        t.spend(address(token), alice, 1);
    }

    function test_ordinaryKeySpendsTokenInsideItsCap() public {
        _setCap(address(token), 50e18, 5e18);
        vm.startPrank(owner);
        t.spend(address(token), alice, 30e18);
        t.spend(address(token), alice, 20e18);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, 1, 0));
        t.spend(address(token), alice, 1);
        vm.stopPrank();
        assertEq(token.balanceOf(alice), 50e18);
    }

    function test_capsAreSeparatePerAsset() public {
        _setCap(address(token), 50e18, 5e18);
        vm.startPrank(owner);
        t.spend(address(token), alice, 50e18);
        t.spend(NATIVE, alice, CAP_NORMAL);
        vm.stopPrank();
        assertEq(alice.balance, CAP_NORMAL);
        assertEq(t.remainingAllowance(address(token)), 0);
        assertEq(t.remainingAllowance(NATIVE), 0);
    }

    function test_tokenWindowResetsAfterPeriod() public {
        _setCap(address(token), 50e18, 5e18);
        vm.prank(owner);
        t.spend(address(token), alice, 50e18);
        vm.warp(block.timestamp + PERIOD);
        assertEq(t.remainingAllowance(address(token)), 50e18);
        vm.prank(owner);
        t.spend(address(token), alice, 50e18);
    }

    function test_tokenCapTightensWithLevel() public {
        _setCap(address(token), 50e18, 5e18);
        _breakDrill();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, 6e18, 5e18));
        t.spend(address(token), alice, 6e18);
        _breakSecp();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, 1, 0));
        t.spend(address(token), alice, 1);
    }

    function test_pqSpendsAnyTokenAmountAtLevel2() public {
        _breakDrill();
        _breakSecp();
        t.spendPQ(
            address(token), alice, 900e18, _auth(t.spendDigest(address(token), alice, 900e18, t.nonce(), deadline))
        );
        assertEq(token.balanceOf(alice), 900e18);
    }

    function test_pqSpendSignedForOneTokenIsRefusedForAnother() public {
        TripwireTreasury.PqAuth memory a = _auth(t.spendDigest(address(token), alice, 1e18, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.spendPQ(NATIVE, alice, 1e18, a);
    }

    function test_tokenThatReturnsNothingIsAccepted() public {
        SilentToken s = new SilentToken();
        s.mint(address(t), 10e18);
        t.spendPQ(address(s), alice, 10e18, _auth(t.spendDigest(address(s), alice, 10e18, t.nonce(), deadline)));
        assertEq(s.balanceOf(alice), 10e18);
    }

    function test_tokenThatReturnsFalseIsRefused() public {
        address f = address(new FalseToken());
        TripwireTreasury.PqAuth memory a = _auth(t.spendDigest(f, alice, 1, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.TransferFailed.selector);
        t.spendPQ(f, alice, 1, a);
    }

    function test_addressWithoutCodeIsRefusedAsToken() public {
        address f = makeAddr("not a token");
        TripwireTreasury.PqAuth memory a = _auth(t.spendDigest(f, alice, 1, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.TransferFailed.selector);
        t.spendPQ(f, alice, 1, a);
    }

    function testFuzz_ordinaryKeyNeverExceedsTokenCapInAPeriod(uint96[8] memory amounts) public {
        _setCap(address(token), 50e18, 5e18);
        vm.startPrank(owner);
        for (uint256 i; i < amounts.length; i++) {
            try t.spend(address(token), alice, amounts[i]) {} catch {}
        }
        vm.stopPrank();
        assertLe(token.balanceOf(alice), 50e18);
    }

    // ------------------------------------------------------------------ caps

    function test_capChangeNeedsPostQuantumSignature() public {
        TripwireTreasury.PqAuth memory a =
            _authWith(otherPqKey, t.setCapDigest(NATIVE, 90 ether, 0, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.WrongPqKey.selector);
        t.setCapPQ(NATIVE, 90 ether, 0, a);
    }

    function test_capCanBeLoweredToZero() public {
        _setCap(NATIVE, 0, 0);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, 1, 0));
        t.spend(NATIVE, alice, 1);
    }

    function test_drillCapAboveNormalCapRefused() public {
        TripwireTreasury.PqAuth memory a = _auth(t.setCapDigest(NATIVE, 1, 2, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadConfig.selector);
        t.setCapPQ(NATIVE, 1, 2, a);
    }

    // ---------------------------------------------------------------- freeze

    function test_ownerFreezesOrdinaryKeyAndOnlyPqLiftsIt() public {
        vm.prank(owner);
        t.freeze();
        assertEq(t.remainingAllowance(NATIVE), 0);
        vm.prank(owner);
        vm.expectRevert(TripwireTreasury.OwnerKeyFrozen.selector);
        t.spend(NATIVE, alice, 1);
        t.spendPQ(NATIVE, alice, 1 ether, _auth(t.spendDigest(NATIVE, alice, 1 ether, t.nonce(), deadline)));
        t.unfreezePQ(_auth(t.unfreezeDigest(t.nonce(), deadline)));
        vm.prank(owner);
        t.spend(NATIVE, alice, 1);
    }

    function test_guardianCanFreezeAndNothingElse() public {
        address guardian = makeAddr("guardian");
        t.setGuardianPQ(guardian, _auth(t.setGuardianDigest(guardian, t.nonce(), deadline)));
        vm.startPrank(guardian);
        vm.expectRevert(TripwireTreasury.NotOwner.selector);
        t.spend(NATIVE, alice, 1);
        t.freeze();
        vm.stopPrank();
        assertTrue(t.frozen());
    }

    function test_strangerCannotFreeze() public {
        vm.prank(alice);
        vm.expectRevert(TripwireTreasury.NotOwnerOrGuardian.selector);
        t.freeze();
    }

    function test_removedGuardianCannotFreeze() public {
        address guardian = makeAddr("guardian");
        t.setGuardianPQ(guardian, _auth(t.setGuardianDigest(guardian, t.nonce(), deadline)));
        t.setGuardianPQ(address(0), _auth(t.setGuardianDigest(address(0), t.nonce(), deadline)));
        vm.prank(guardian);
        vm.expectRevert(TripwireTreasury.NotOwnerOrGuardian.selector);
        t.freeze();
    }

    // --------------------------------------------------------------- execute

    function test_executeApprovesAndStakes() public {
        bytes memory approve = abi.encodeCall(Token.approve, (address(staking), 100e18));
        t.executePQ(address(token), 0, approve, _auth(t.executeDigest(address(token), 0, approve, t.nonce(), deadline)));
        bytes memory stake = abi.encodeCall(Staking.stake, (100e18));
        t.executePQ(
            address(staking),
            2 ether,
            stake,
            _auth(t.executeDigest(address(staking), 2 ether, stake, t.nonce(), deadline))
        );
        assertEq(staking.staked(address(t)), 100e18 + 2 ether);
        assertEq(token.balanceOf(address(staking)), 100e18);
    }

    function test_executeSignatureIsBoundToCalldata() public {
        bytes memory signed = abi.encodeCall(Token.approve, (address(staking), 1));
        bytes memory sent = abi.encodeCall(Token.approve, (alice, type(uint256).max));
        TripwireTreasury.PqAuth memory a = _auth(t.executeDigest(address(token), 0, signed, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.executePQ(address(token), 0, sent, a);
    }

    function test_executeCannotBeReplayed() public {
        bytes memory stake = abi.encodeCall(Staking.stake, (0));
        TripwireTreasury.PqAuth memory a = _auth(t.executeDigest(address(staking), 1 ether, stake, t.nonce(), deadline));
        t.executePQ(address(staking), 1 ether, stake, a);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.executePQ(address(staking), 1 ether, stake, a);
    }

    function test_executeBubblesFailureAndKeepsNonce() public {
        bytes memory data = abi.encodeCall(Staking.fail, ());
        uint256 n = t.nonce();
        TripwireTreasury.PqAuth memory a = _auth(t.executeDigest(address(staking), 0, data, n, deadline));
        vm.expectRevert();
        t.executePQ(address(staking), 0, data, a);
        assertEq(t.nonce(), n);
    }

    function test_executeCannotCallTheTreasuryItself() public {
        bytes memory data = abi.encodeCall(TripwireTreasury.spend, (NATIVE, alice, 1));
        TripwireTreasury.PqAuth memory a = _auth(t.executeDigest(address(t), 0, data, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.SelfCall.selector);
        t.executePQ(address(t), 0, data, a);
    }

    function test_ordinaryKeyHasNoWayToExecute() public {
        bytes memory data = abi.encodeCall(Token.approve, (owner, type(uint256).max));
        TripwireTreasury.PqAuth memory a = _auth(bytes32(0));
        a.sigs[0] = new bytes(4627);
        vm.prank(owner);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.executePQ(address(token), 0, data, a);
    }

    // ------------------------------------------------- carried over from v1

    function test_treasuryIsBornWithItsPostQuantumKey() public {
        TripwireTreasury fresh = _create(owner, 1 ether, 0, false, pqKey);
        assertEq(fresh.keyCount(), 1);
        assertEq(fresh.threshold(), 1);
        assertTrue(fresh.isPqKey(keccak256(pqKey)));
        (bool ok,) = address(fresh).call{value: 1 ether}("");
        assertTrue(ok);
    }

    function test_creationNeedsProofOfTheKey() public {
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        new TripwireTreasury(registry, owner, 1 ether, 0, PERIOD, false, pqKey, new bytes(4627));
    }

    function test_possessionProofIsBoundToTheOwner() public {
        bytes32 d = t.createDigest(registry, alice, 1 ether, 0, PERIOD, false, keccak256(pqKey));
        bytes memory sigForAlice = _sig(pqKey, d);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        new TripwireTreasury(registry, owner, 1 ether, 0, PERIOD, false, pqKey, sigForAlice);
    }

    function test_possessionProofIsBoundToEverySetting() public {
        bytes memory sig = _creationSig(registry, owner, 1 ether, 0, false, pqKey);
        new TripwireTreasury(registry, owner, 1 ether, 0, PERIOD, false, pqKey, sig);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        new TripwireTreasury(registry, owner, 2 ether, 0, PERIOD, false, pqKey, sig);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        new TripwireTreasury(registry, owner, 1 ether, 0, PERIOD + 1, false, pqKey, sig);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        new TripwireTreasury(registry, owner, 1 ether, 0, PERIOD, true, pqKey, sig);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        new TripwireTreasury(ITripwire(address(vault)), owner, 1 ether, 0, PERIOD, false, pqKey, sig);
    }

    function test_thresholdAboveTheMaximumIsRefused() public {
        uint256 tooMany = t.MAX_THRESHOLD() + 1;
        TripwireTreasury.PqAuth memory a = _auth(t.setThresholdDigest(tooMany, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadThreshold.selector);
        t.setThresholdPQ(tooMany, a);
    }

    function test_replaceOwnerWhileFrozenThenUnfreeze() public {
        vm.prank(owner);
        t.freeze();
        t.setOwnerPQ(alice, _auth(t.setOwnerDigest(alice, t.nonce(), deadline)));
        t.unfreezePQ(_auth(t.unfreezeDigest(t.nonce(), deadline)));
        vm.prank(owner);
        vm.expectRevert(TripwireTreasury.NotOwnerOrGuardian.selector);
        t.freeze();
        assertFalse(t.frozen());
    }

    function test_nativeCapAndPqSpendStillWork() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, CAP_NORMAL + 1, CAP_NORMAL));
        t.spend(NATIVE, alice, CAP_NORMAL + 1);
        t.spendPQ(NATIVE, alice, 50 ether, _auth(t.spendDigest(NATIVE, alice, 50 ether, t.nonce(), deadline)));
        assertEq(alice.balance, 50 ether);
    }

    function test_ownerChangeByPostQuantumOnly() public {
        t.setOwnerPQ(alice, _auth(t.setOwnerDigest(alice, t.nonce(), deadline)));
        assertEq(t.owner(), alice);
    }

    // ------------------------------------------------------ shared approval

    function test_backupKeyCanActAloneAtThresholdOne() public {
        _addOtherKey();
        assertEq(t.keyCount(), 2);
        t.spendPQ(
            NATIVE, alice, 1 ether, _authWith(otherPqKey, t.spendDigest(NATIVE, alice, 1 ether, t.nonce(), deadline))
        );
        assertEq(alice.balance, 1 ether);
    }

    function test_lostKeyIsReplacedWithTheBackup() public {
        _addOtherKey();
        bytes32 lost = keccak256(pqKey);
        t.removeKeyPQ(lost, _authWith(otherPqKey, t.removeKeyDigest(lost, t.nonce(), deadline)));
        TripwireTreasury.PqAuth memory a = _auth(t.spendDigest(NATIVE, alice, 1 ether, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.WrongPqKey.selector);
        t.spendPQ(NATIVE, alice, 1 ether, a);
    }

    function test_twoOfTwoNeedsBothKeys() public {
        _addOtherKey();
        t.setThresholdPQ(2, _auth(t.setThresholdDigest(2, t.nonce(), deadline)));
        bytes32 d = t.spendDigest(NATIVE, alice, 1 ether, t.nonce(), deadline);
        TripwireTreasury.PqAuth memory one = _auth(d);
        vm.expectRevert(TripwireTreasury.TooFewSignatures.selector);
        t.spendPQ(NATIVE, alice, 1 ether, one);
        t.spendPQ(NATIVE, alice, 1 ether, _authBoth(d));
        assertEq(alice.balance, 1 ether);
    }

    function test_sameKeyTwiceDoesNotCountAsTwo() public {
        _addOtherKey();
        t.setThresholdPQ(2, _auth(t.setThresholdDigest(2, t.nonce(), deadline)));
        bytes32 d = t.spendDigest(NATIVE, alice, 1 ether, t.nonce(), deadline);
        TripwireTreasury.PqAuth memory a = _authBoth(d);
        a.pubkeys[1] = a.pubkeys[0];
        a.sigs[1] = a.sigs[0];
        vm.expectRevert(TripwireTreasury.KeysNotAscending.selector);
        t.spendPQ(NATIVE, alice, 1 ether, a);
    }

    function test_oneBadSignatureAmongTwoIsRefused() public {
        _addOtherKey();
        t.setThresholdPQ(2, _auth(t.setThresholdDigest(2, t.nonce(), deadline)));
        TripwireTreasury.PqAuth memory a = _authBoth(t.spendDigest(NATIVE, alice, 1 ether, t.nonce(), deadline));
        a.sigs[1] = new bytes(4627);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.spendPQ(NATIVE, alice, 1 ether, a);
    }

    function test_thresholdCannotExceedKeysOrBeZero() public {
        TripwireTreasury.PqAuth memory a = _auth(t.setThresholdDigest(2, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadThreshold.selector);
        t.setThresholdPQ(2, a);
        a = _auth(t.setThresholdDigest(0, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadThreshold.selector);
        t.setThresholdPQ(0, a);
    }

    function test_cannotRemoveKeysBelowThreshold() public {
        bytes32 only = keccak256(pqKey);
        TripwireTreasury.PqAuth memory a = _auth(t.removeKeyDigest(only, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadThreshold.selector);
        t.removeKeyPQ(only, a);
    }

    function test_newKeyMustProvePossession() public {
        bytes32 h = keccak256(otherPqKey);
        TripwireTreasury.PqAuth memory a = _auth(t.addKeyDigest(h, t.nonce(), deadline));
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.addKeyPQ(otherPqKey, new bytes(4627), a);
    }

    function test_sameKeyCannotBeEnrolledTwice() public {
        bytes32 h = keccak256(pqKey);
        TripwireTreasury.PqAuth memory a = _auth(t.addKeyDigest(h, t.nonce(), deadline));
        bytes memory possession = _sig(pqKey, t.enrollDigest(h));
        vm.expectRevert(TripwireTreasury.KeyAlreadyEnrolled.selector);
        t.addKeyPQ(pqKey, possession, a);
    }

    function test_cancelVoidsOutstandingAuthorisation() public {
        TripwireTreasury.PqAuth memory spend = _auth(t.spendDigest(NATIVE, alice, 1 ether, t.nonce(), deadline));
        t.cancelPQ(_auth(t.cancelDigest(t.nonce(), deadline)));
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.spendPQ(NATIVE, alice, 1 ether, spend);
    }

    function test_deadlineRules() public {
        TripwireTreasury.PqAuth memory a = _auth(t.cancelDigest(t.nonce(), deadline));
        a.deadline = block.timestamp + 8 days;
        vm.expectRevert(TripwireTreasury.DeadlineTooFar.selector);
        t.cancelPQ(a);
        a.deadline = block.timestamp - 1;
        vm.expectRevert(TripwireTreasury.Expired.selector);
        t.cancelPQ(a);
    }
}
