// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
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
        t = new TripwireTreasury(registry, owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), PERIOD);
        vm.deal(owner, 100 ether);
        bytes memory possession = _sig(pqKey, t.enrollDigest(keccak256(pqKey)));
        vm.prank(owner);
        t.enroll{value: 100 ether}(pqKey, possession);
        token = new Token();
        token.mint(address(t), 1000e18);
        staking = new Staking(token);
        deadline = block.timestamp + 1 hours;
    }

    function _auth(bytes32 digest) internal view returns (TripwireTreasury.PqAuth memory) {
        return TripwireTreasury.PqAuth(deadline, pqKey, _sig(pqKey, digest));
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
        TripwireTreasury.PqAuth memory a = TripwireTreasury.PqAuth(
            deadline, otherPqKey, _sig(otherPqKey, t.setCapDigest(NATIVE, 90 ether, 0, t.nonce(), deadline))
        );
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
        TripwireTreasury.PqAuth memory a = TripwireTreasury.PqAuth(deadline, pqKey, new bytes(4627));
        vm.prank(owner);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        t.executePQ(address(token), 0, data, a);
    }

    // ------------------------------------------------- carried over from v1

    function test_unenrolledTreasuryRefusesNativeDeposits() public {
        TripwireTreasury fresh = new TripwireTreasury(registry, owner, 1 ether, 0, PERIOD);
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(fresh).call{value: 1 ether}("");
        assertFalse(ok);
    }

    function test_nativeCapAndPqSpendStillWork() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, CAP_NORMAL + 1, CAP_NORMAL));
        t.spend(NATIVE, alice, CAP_NORMAL + 1);
        t.spendPQ(NATIVE, alice, 50 ether, _auth(t.spendDigest(NATIVE, alice, 50 ether, t.nonce(), deadline)));
        assertEq(alice.balance, 50 ether);
    }

    function test_ownerAndKeyChangeByPostQuantumOnly() public {
        t.setOwnerPQ(alice, _auth(t.setOwnerDigest(alice, t.nonce(), deadline)));
        assertEq(t.owner(), alice);
        bytes32 h = keccak256(otherPqKey);
        t.rotateKeyPQ(otherPqKey, _sig(otherPqKey, t.enrollDigest(h)), _auth(t.rotateKeyDigest(h, t.nonce(), deadline)));
        assertEq(t.pqKeyHash(), h);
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
