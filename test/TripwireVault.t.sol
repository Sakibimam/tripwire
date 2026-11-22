// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base, GarbagePqcVerify} from "./Base.t.sol";
import {TripwireVault} from "../src/TripwireVault.sol";
import {TripwireFactory} from "../src/TripwireFactory.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {ITripwire} from "../src/ITripwire.sol";

contract Reenterer {
    TripwireVault vault;
    bytes data;
    bool public innerOk;
    bytes public innerRet;

    function arm(TripwireVault v, bytes calldata d) external {
        vault = v;
        data = d;
    }

    receive() external payable {
        if (data.length != 0) (innerOk, innerRet) = address(vault).call(data);
    }
}

contract Rejecter {
    receive() external payable {
        revert("no");
    }
}

contract RevertingRegistry {
    function level() external pure returns (uint8) {
        revert("down");
    }
}

contract GasBurningRegistry {
    function level() external pure returns (uint8) {
        while (true) {}
        return 0;
    }
}

contract OutOfRangeRegistry {
    function level() external pure returns (uint256) {
        return 7;
    }
}

contract TripwireVaultTest is Base {
    uint256 deadline;

    function setUp() public override {
        super.setUp();
        deadline = block.timestamp + 1 hours;
    }

    function _spendSig(address to, uint256 amount) internal view returns (bytes memory) {
        return _sig(pqKey, vault.spendDigest(to, amount, vault.nonce(), deadline));
    }

    // ------------------------------------------------------------ config

    function test_constructorChecks() public {
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        new TripwireVault(ITripwire(address(0)), owner, 1, 1, 1);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        new TripwireVault(registry, address(0), 1, 1, 1);
        vm.expectRevert(TripwireVault.BadConfig.selector);
        new TripwireVault(registry, owner, 1, 2, 1);
        vm.expectRevert(TripwireVault.BadConfig.selector);
        new TripwireVault(registry, owner, 2, 1, 0);
    }

    function test_depositsAlwaysWork() public {
        _breakSecp();
        (bool ok,) = address(vault).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(vault).balance, 101 ether);
    }

    // -------------------------------------------------------- enrollment

    function _fresh() internal returns (TripwireVault v) {
        v = new TripwireVault(registry, owner, CAP_NORMAL, CAP_DRILL, PERIOD);
    }

    function test_nothingSpendableBeforeEnrollment() public {
        TripwireVault v = _fresh();
        vm.prank(owner);
        vm.expectRevert(TripwireVault.NotArmed.selector);
        v.spend(alice, 1 ether);
        bytes memory sig = _sig(pqKey, v.spendDigest(alice, 1 ether, 0, deadline));
        vm.expectRevert(TripwireVault.NotArmed.selector);
        v.spendPQ(alice, 1 ether, deadline, pqKey, sig);
    }

    function test_enrollNeedsOwnerAndProofOfPossession() public {
        TripwireVault v = _fresh();
        bytes32 h = keccak256(pqKey);
        bytes memory good = _sig(pqKey, v.enrollDigest(h));
        vm.expectRevert(TripwireVault.NotOwner.selector);
        v.enroll(pqKey, good);
        bytes memory foreign = _sig(pqKey, vault.enrollDigest(h));
        vm.startPrank(owner);
        // A possession proof made for another vault is not accepted.
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        v.enroll(pqKey, foreign);
        v.enroll(pqKey, good);
        assertEq(v.pqKeyHash(), h);
        vm.expectRevert(TripwireVault.AlreadyArmed.selector);
        v.enroll(pqKey, good);
        vm.stopPrank();
    }

    function test_enrollRefusedOnceSecp256k1IsBroken() public {
        TripwireVault v = _fresh();
        _breakSecp();
        bytes memory good = _sig(pqKey, v.enrollDigest(keccak256(pqKey)));
        vm.prank(owner);
        vm.expectRevert(TripwireVault.OwnerKeyFrozen.selector);
        v.enroll(pqKey, good);
    }

    // ------------------------------------------------------- owner spend

    function test_ownerSpendsWithinCap() public {
        vm.prank(owner);
        vault.spend(alice, 4 ether);
        assertEq(alice.balance, 4 ether);
        assertEq(vault.remainingAllowance(), 6 ether);
    }

    function test_ownerCannotExceedCap() public {
        vm.startPrank(owner);
        vault.spend(alice, 10 ether);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 1, 0));
        vault.spend(alice, 1);
        vm.stopPrank();
    }

    function test_onlyOwnerSpends() public {
        vm.prank(alice);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vault.spend(alice, 1 ether);
    }

    function test_spendRejectsZeroes() public {
        vm.startPrank(owner);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vault.spend(payable(address(0)), 1);
        vm.expectRevert(TripwireVault.ZeroAmount.selector);
        vault.spend(alice, 0);
        vm.stopPrank();
    }

    function test_capResetsEachPeriod() public {
        vm.startPrank(owner);
        vault.spend(alice, 10 ether);
        skip(PERIOD - 1);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 1 ether, 0));
        vault.spend(alice, 1 ether);
        skip(1);
        assertEq(vault.remainingAllowance(), 10 ether);
        vault.spend(alice, 10 ether);
        vm.stopPrank();
    }

    function test_drillBreakTightensCapImmediately() public {
        vm.prank(owner);
        vault.spend(alice, 0.4 ether);
        _breakDrill();
        assertEq(vault.currentCap(), CAP_DRILL);
        assertEq(vault.remainingAllowance(), 0.6 ether);
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 0.7 ether, 0.6 ether));
        vault.spend(alice, 0.7 ether);
        vault.spend(alice, 0.6 ether);
        vm.stopPrank();
    }

    function test_drillBreakAfterLargerSpendLeavesNothingThisPeriod() public {
        vm.prank(owner);
        vault.spend(alice, 5 ether);
        _breakDrill();
        assertEq(vault.remainingAllowance(), 0);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 1, 0));
        vault.spend(alice, 1);
    }

    function test_secpBreakFreezesOwnerKeyForGood() public {
        _breakSecp();
        assertEq(vault.currentCap(), 0);
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 1, 0));
        vault.spend(alice, 1);
        skip(10 * PERIOD);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 1, 0));
        vault.spend(alice, 1);
        vm.stopPrank();
    }

    // ---------------------------------------------------------- PQ spend

    function test_pqSpendAboveCapAtEveryLevel() public {
        vault.spendPQ(alice, 20 ether, deadline, pqKey, _spendSig(alice, 20 ether));
        _breakDrill();
        vault.spendPQ(alice, 20 ether, deadline, pqKey, _spendSig(alice, 20 ether));
        _breakSecp();
        vm.prank(makeAddr("anyRelayer"));
        vault.spendPQ(alice, 20 ether, deadline, pqKey, _spendSig(alice, 20 ether));
        assertEq(alice.balance, 60 ether);
        assertEq(vault.nonce(), 3);
    }

    function test_pqSpendDoesNotConsumeOwnerAllowance() public {
        vault.spendPQ(alice, 50 ether, deadline, pqKey, _spendSig(alice, 50 ether));
        assertEq(vault.remainingAllowance(), CAP_NORMAL);
    }

    function test_pqSignatureCannotBeReplayed() public {
        bytes memory sig = _spendSig(alice, 1 ether);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, sig);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, sig);
    }

    function test_pqSignatureIsBoundToEveryField() public {
        bytes memory sig = _spendSig(alice, 1 ether);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(payable(owner), 1 ether, deadline, pqKey, sig);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 2 ether, deadline, pqKey, sig);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 1 ether, deadline + 1, pqKey, sig);
    }

    function test_pqSignatureIsBoundToVaultAndChain() public {
        TripwireVault v = _fresh();
        bytes memory possession = _sig(pqKey, v.enrollDigest(keccak256(pqKey)));
        vm.prank(owner);
        v.enroll(pqKey, possession);
        bytes memory sig = _spendSig(alice, 1 ether);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        v.spendPQ(alice, 1 ether, deadline, pqKey, sig);
        vm.chainId(1);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, sig);
    }

    function test_pqSignatureForOneActionCannotAuthoriseAnother() public {
        // Same nonce, same deadline, address-shaped argument: only the type hash differs.
        bytes memory sig = _sig(pqKey, vault.setOwnerDigest(alice, vault.nonce(), deadline));
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 0 + 1, deadline, pqKey, sig);
    }

    function test_pqExpired() public {
        bytes memory sig = _spendSig(alice, 1 ether);
        vm.warp(deadline + 1);
        vm.expectRevert(TripwireVault.Expired.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, sig);
    }

    function test_pqWrongKeyRefused() public {
        // A perfectly valid signature, by a key that is not the enrolled one.
        bytes memory sig = _sig(otherPqKey, vault.spendDigest(alice, 1 ether, 0, deadline));
        vm.expectRevert(TripwireVault.WrongPqKey.selector);
        vault.spendPQ(alice, 1 ether, deadline, otherPqKey, sig);
    }

    function test_pqMalformedLengthsRefused() public {
        bytes memory sig = _spendSig(alice, 1 ether);
        bytes memory shortSig = new bytes(4626);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, shortSig);
        vm.expectRevert(TripwireVault.WrongPqKey.selector);
        vault.spendPQ(alice, 1 ether, deadline, hex"", sig);
    }

    function testFuzz_pqTamperedSignatureRefused(uint16 index, uint8 flip) public {
        vm.assume(flip != 0);
        bytes memory sig = _spendSig(alice, 1 ether);
        uint256 i = bound(index, 0, 31); // the bytes the mock checks; the real precompile is covered by docs/PROOF.md
        sig[i] = bytes1(uint8(sig[i]) ^ flip);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, sig);
    }

    function test_failsClosedWithoutPrecompile() public {
        bytes memory sig = _spendSig(alice, 1 ether);
        vm.etch(PQC_VERIFY, hex"");
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, sig);
    }

    function test_failsClosedOnNonBooleanAnswer() public {
        bytes memory sig = _spendSig(alice, 1 ether);
        vm.etch(PQC_VERIFY, address(new GarbagePqcVerify()).code);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, sig);
    }

    function test_pqSpendRejectsZeroes() public {
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vault.spendPQ(payable(address(0)), 1, deadline, pqKey, "");
        vm.expectRevert(TripwireVault.ZeroAmount.selector);
        vault.spendPQ(alice, 0, deadline, pqKey, "");
    }

    function test_transferFailureReverts() public {
        address payable r = payable(address(new Rejecter()));
        vm.prank(owner);
        vm.expectRevert(TripwireVault.TransferFailed.selector);
        vault.spend(r, 1 ether);
        bytes memory sig = _spendSig(r, 1 ether);
        vm.expectRevert(TripwireVault.TransferFailed.selector);
        vault.spendPQ(r, 1 ether, deadline, pqKey, sig);
        assertEq(vault.nonce(), 0);
        bytes memory tooMuch = _spendSig(alice, 1000 ether);
        vm.expectRevert(TripwireVault.TransferFailed.selector);
        vault.spendPQ(alice, 1000 ether, deadline, pqKey, tooMuch);
    }

    // -------------------------------------------------------- reentrancy

    function test_reentrantOwnerSpendIsBlocked() public {
        Reenterer re = new Reenterer();
        // Make the re-entering contract the owner, so only the guard stands in the way.
        vault.setOwnerPQ(address(re), deadline, pqKey, _sig(pqKey, vault.setOwnerDigest(address(re), 0, deadline)));
        re.arm(vault, abi.encodeCall(TripwireVault.spend, (payable(address(re)), 1 ether)));
        vm.prank(address(re));
        vault.spend(payable(address(re)), 1 ether);
        assertFalse(re.innerOk());
        assertEq(bytes4(re.innerRet()), TripwireVault.Reentrancy.selector);
        assertEq(address(re).balance, 1 ether);
    }

    function test_reentrantPqReplayIsBlocked() public {
        Reenterer re = new Reenterer();
        bytes memory sig = _spendSig(address(re), 1 ether);
        re.arm(vault, abi.encodeCall(TripwireVault.spendPQ, (payable(address(re)), 1 ether, deadline, pqKey, sig)));
        vault.spendPQ(payable(address(re)), 1 ether, deadline, pqKey, sig);
        assertFalse(re.innerOk());
        assertEq(address(re).balance, 1 ether);
        assertEq(vault.nonce(), 1);
    }

    // ----------------------------------------------------------- control

    function test_ownerChangeNeedsPqSignature() public {
        vault.setOwnerPQ(alice, deadline, pqKey, _sig(pqKey, vault.setOwnerDigest(alice, 0, deadline)));
        assertEq(vault.owner(), alice);
        vm.prank(owner);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vault.spend(alice, 1);
        vm.prank(alice);
        vault.spend(alice, 1 ether);
    }

    function test_ownerChangeRefusals() public {
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vault.setOwnerPQ(address(0), deadline, pqKey, "");
        bytes memory forged = _sig(otherPqKey, vault.setOwnerDigest(alice, 0, deadline));
        vm.expectRevert(TripwireVault.WrongPqKey.selector);
        vault.setOwnerPQ(alice, deadline, otherPqKey, forged);
        bytes memory wrongTarget = _sig(pqKey, vault.setOwnerDigest(owner, 0, deadline));
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.setOwnerPQ(alice, deadline, pqKey, wrongTarget);
    }

    function test_rotatePqKey() public {
        bytes32 newHash = keccak256(otherPqKey);
        bytes memory auth = _sig(pqKey, vault.rotateKeyDigest(newHash, 0, deadline));
        bytes memory possession = _sig(otherPqKey, vault.enrollDigest(newHash));
        vault.rotateKeyPQ(otherPqKey, possession, deadline, pqKey, auth);
        assertEq(vault.pqKeyHash(), newHash);
        // The old key is dead, the new one works.
        bytes memory oldSig = _sig(pqKey, vault.spendDigest(alice, 1 ether, 1, deadline));
        vm.expectRevert(TripwireVault.WrongPqKey.selector);
        vault.spendPQ(alice, 1 ether, deadline, pqKey, oldSig);
        vault.spendPQ(
            alice, 1 ether, deadline, otherPqKey, _sig(otherPqKey, vault.spendDigest(alice, 1 ether, 1, deadline))
        );
    }

    function test_rotateNeedsBothSignatures() public {
        bytes32 newHash = keccak256(otherPqKey);
        bytes memory auth = _sig(pqKey, vault.rotateKeyDigest(newHash, 0, deadline));
        bytes memory possession = _sig(otherPqKey, vault.enrollDigest(newHash));
        // No proof that the new key exists and is held: refused, so the vault cannot be bricked by a typo.
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.rotateKeyPQ(otherPqKey, new bytes(4627), deadline, pqKey, auth);
        // New key holder alone cannot take over.
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.rotateKeyPQ(otherPqKey, possession, deadline, pqKey, new bytes(4627));
        assertEq(vault.pqKeyHash(), keccak256(pqKey));
        assertEq(vault.nonce(), 0);
    }

    // ------------------------------------------------------------- fuzz

    function testFuzz_ownerNeverExceedsCapInAPeriod(uint256[8] memory amounts, uint8 breakAt) public {
        uint256 spent;
        uint256 startLevelCap = CAP_NORMAL;
        for (uint256 i; i < amounts.length; ++i) {
            if (i == breakAt % 8) _breakDrill();
            uint256 amount = bound(amounts[i], 1, 12 ether);
            vm.prank(owner);
            try vault.spend(alice, amount) {
                spent += amount;
                assertLe(spent, vault.currentCap());
            } catch {}
        }
        assertLe(spent, startLevelCap);
        assertEq(alice.balance, spent);
    }

    function testFuzz_strangerCannotMoveFunds(
        address caller,
        bytes calldata junkKey,
        bytes calldata junkSig,
        uint256 amount
    ) public {
        vm.assume(caller != owner);
        amount = bound(amount, 1, 100 ether);
        vm.startPrank(caller);
        vm.expectRevert();
        vault.spend(alice, amount);
        vm.expectRevert();
        vault.spendPQ(alice, amount, deadline, junkKey, junkSig);
        vm.expectRevert();
        vault.setOwnerPQ(caller, deadline, junkKey, junkSig);
        vm.stopPrank();
        assertEq(address(vault).balance, 100 ether);
    }

    // ------------------------------------------- findings from the attack review

    /// No vault holds funds without a bound ML-DSA-87 key: deposits are refused until enrollment.
    function test_unenrolledVaultRefusesDeposits() public {
        TripwireVault v = _fresh();
        (bool ok, bytes memory ret) = address(v).call{value: 1 ether}("");
        assertFalse(ok);
        assertEq(bytes4(ret), TripwireVault.NotArmed.selector);
        assertEq(address(v).balance, 0);
    }

    /// At level 2 an unenrolled vault can never be enrolled, so it must never take funds.
    function test_unenrolledVaultAtLevel2CannotStrandFunds() public {
        TripwireVault v = _fresh();
        _breakSecp();
        bytes memory possession = _sig(pqKey, v.enrollDigest(keccak256(pqKey)));
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        vm.expectRevert(TripwireVault.OwnerKeyFrozen.selector);
        v.enroll{value: 1 ether}(pqKey, possession);
        (bool ok,) = address(v).call{value: 1 ether}("");
        assertFalse(ok);
        assertEq(address(v).balance, 0);
    }

    function test_enrollCanCarryTheFirstDeposit() public {
        TripwireVault v = _fresh();
        bytes memory possession = _sig(pqKey, v.enrollDigest(keccak256(pqKey)));
        vm.deal(owner, 3 ether);
        vm.prank(owner);
        v.enroll{value: 3 ether}(pqKey, possession);
        assertEq(address(v).balance, 3 ether);
        (bool ok,) = address(v).call{value: 1 ether}("");
        assertTrue(ok);
    }

    /// A signed authorisation has a bounded life: at most MAX_AUTH_LIFETIME from when it is used.
    function testFuzz_deadlineCannotBeFarAhead(uint256 extra) public {
        uint256 far = bound(extra, block.timestamp + vault.MAX_AUTH_LIFETIME() + 1, type(uint256).max);
        bytes memory sig = _sig(pqKey, vault.spendDigest(alice, 1 ether, 0, far));
        vm.expectRevert(TripwireVault.DeadlineTooFar.selector);
        vault.spendPQ(alice, 1 ether, far, pqKey, sig);
        uint256 edge = block.timestamp + vault.MAX_AUTH_LIFETIME();
        sig = _sig(pqKey, vault.spendDigest(alice, 1 ether, 0, edge));
        vault.spendPQ(alice, 1 ether, edge, pqKey, sig);
    }

    /// A signed but unsent authorisation can be voided with a post-quantum signature.
    function test_cancelVoidsAnOutstandingAuthorisation() public {
        bytes memory leaked = _sig(pqKey, vault.spendDigest(alice, 50 ether, 0, deadline));
        bytes memory cancel = _sig(pqKey, vault.cancelDigest(0, deadline));
        vm.prank(alice); // anyone may relay it
        vault.cancelPQ(deadline, pqKey, cancel);
        assertEq(vault.nonce(), 1);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.spendPQ(alice, 50 ether, deadline, pqKey, leaked);
        vm.expectRevert(TripwireVault.BadPqSignature.selector);
        vault.cancelPQ(deadline, pqKey, cancel);
        bytes memory wrong = _sig(otherPqKey, vault.cancelDigest(1, deadline));
        vm.expectRevert(TripwireVault.WrongPqKey.selector);
        vault.cancelPQ(deadline, otherPqKey, wrong);
    }

    // ---------------------------------------------------------- factory

    function test_factoryCreatesSandbox() public {
        TripwireFactory f = new TripwireFactory();
        vm.deal(alice, 2 ether);
        vm.prank(alice);
        (CanaryRegistry r, TripwireVault v) = f.createSandbox(vm.addr(canaryKey), 1 ether, 0.1 ether, 1 hours);
        assertEq(v.owner(), alice);
        assertEq(address(v.registry()), address(r));
        assertEq(address(v).balance, 0);
        assertTrue(r.drillRung());
        assertFalse(r.isCanonical());
        vm.prank(alice);
        TripwireVault v2 = f.createVault(registry, 1 ether, 0.1 ether, 1 hours);
        assertEq(address(v2.registry()), address(registry));
        assertEq(v2.owner(), alice);
    }

    // ------------------------------------------------- hostile registry

    function _vaultOn(address reg) internal returns (TripwireVault v) {
        v = new TripwireVault(ITripwire(reg), owner, CAP_NORMAL, CAP_DRILL, PERIOD);
        vm.deal(address(v), 5 ether); // forced in (as selfdestruct could); deposits are refused before enrollment
    }

    /// A registry that reverts, burns gas or answers out of range reads as level 2: the ordinary
    /// key is frozen and a post-quantum spend still goes through.
    function test_brokenRegistryFailsClosedAndPqPathStaysOpen() public {
        address[4] memory regs = [
            address(new RevertingRegistry()),
            address(new GasBurningRegistry()),
            address(new OutOfRangeRegistry()),
            makeAddr("noCodeRegistry")
        ];
        for (uint256 i; i < regs.length; ++i) {
            TripwireVault v = _vaultOn(regs[i]);
            assertEq(v.level(), 2);
            assertEq(v.currentCap(), 0);
            // armed before the registry went bad
            vm.store(address(v), bytes32(uint256(1)), keccak256(pqKey));
            assertEq(v.pqKeyHash(), keccak256(pqKey));
            vm.prank(owner);
            vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 1, 0));
            v.spend(alice, 1);
            uint256 before = alice.balance;
            bytes memory sig = _sig(pqKey, v.spendDigest(alice, 2 ether, 0, deadline));
            v.spendPQ{gas: 400_000}(alice, 2 ether, deadline, pqKey, sig);
            assertEq(alice.balance, before + 2 ether);
        }
    }

    function test_brokenRegistryRefusesEnrollment() public {
        TripwireVault v = _vaultOn(address(new RevertingRegistry()));
        bytes memory possession = _sig(pqKey, v.enrollDigest(keccak256(pqKey)));
        vm.prank(owner);
        vm.expectRevert(TripwireVault.OwnerKeyFrozen.selector);
        v.enroll(pqKey, possession);
    }
}
