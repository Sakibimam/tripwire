// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {DrillCurve} from "../src/DrillCurve.sol";
import {CanaryPausedBridge} from "../src/examples/CanaryPausedBridge.sol";

contract CanaryRegistryTest is Base {
    uint256 constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;
    uint256 constant SECP_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    event RungBroken(uint8 indexed level, address indexed breaker, uint256 timestamp);

    function test_startsNormal() public view {
        assertEq(registry.level(), 0);
        assertFalse(registry.isCanonical());
    }

    function test_canonicalRegistryUsesTheKeyNobodyHolds() public {
        CanaryRegistry real = new CanaryRegistry(registry.SECP256K1_NOBODY(), false);
        assertTrue(real.isCanonical());
        assertFalse(new CanaryRegistry(registry.SECP256K1_NOBODY(), true).isCanonical());
        assertTrue(real.verifyDerivation());
    }

    /// The drill key is public. Where the drill rung is off (the canonical registry), revealing
    /// it changes nothing, for anyone, ever.
    function test_drillKeyCannotMoveARegistryWithoutADrillRung() public {
        CanaryRegistry real = new CanaryRegistry(registry.SECP256K1_NOBODY(), false);
        vm.expectRevert(CanaryRegistry.DrillRungOff.selector);
        real.proveDrillBreak(DRILL_KEY);
        assertEq(real.level(), 0);
        assertEq(real.drillBrokenAt(), 0);
    }

    function test_constructorRejectsZeroCanary() public {
        vm.expectRevert(CanaryRegistry.ZeroCanary.selector);
        new CanaryRegistry(address(0), false);
    }

    function test_curveConstantsAreConsistent() public pure {
        assertTrue(DrillCurve.isOnCurve(DrillCurve.GX, DrillCurve.GY));
        (uint256 x, uint256 y) = DrillCurve.mulBase(1);
        assertEq(x, DrillCurve.GX);
        assertEq(y, DrillCurve.GY);
        // (N-1)*G = -G, so the group order really is N.
        (x, y) = DrillCurve.mulBase(DrillCurve.N - 1);
        assertEq(x, DrillCurve.GX);
        assertEq(y, DrillCurve.P - DrillCurve.GY);
    }

    function test_drillBreakTripsLevel1() public {
        vm.expectEmit();
        emit RungBroken(1, address(this), block.timestamp);
        _breakDrill();
        assertEq(registry.level(), 1);
        assertEq(registry.drillBreaker(), address(this));
        assertEq(registry.drillBrokenAt(), block.timestamp);
    }

    function test_drillBreakOnlyOnce() public {
        _breakDrill();
        vm.expectRevert(CanaryRegistry.AlreadyBroken.selector);
        registry.proveDrillBreak(DRILL_KEY);
    }

    function test_drillRejectsOutOfRangeKeys() public {
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveDrillBreak(0);
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveDrillBreak(DrillCurve.N);
        // The same scalar plus the group order must not sneak through.
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveDrillBreak(DRILL_KEY + DrillCurve.N);
    }

    function testFuzz_drillRejectsWrongKey(uint256 k) public {
        vm.assume(k != DRILL_KEY);
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveDrillBreak(k);
        assertEq(registry.level(), 0);
    }

    function testFuzz_mulBaseStaysOnCurve(uint256 k) public pure {
        k = bound(k, 1, DrillCurve.N - 1);
        (uint256 x, uint256 y) = DrillCurve.mulBase(k);
        assertTrue(DrillCurve.isOnCurve(x, y));
    }

    function test_secpBreakTripsLevel2() public {
        _breakSecp();
        assertEq(registry.level(), 2);
        assertEq(registry.secp256k1Breaker(), address(this));
    }

    function test_secpBreakWithoutDrillStillLevel2ThenDrillDoesNotLowerIt() public {
        _breakSecp();
        _breakDrill();
        assertEq(registry.level(), 2);
    }

    function test_secpBreakOnlyOnce() public {
        _breakSecp();
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(canaryKey, registry.breakProofDigest(address(this)));
        vm.expectRevert(CanaryRegistry.AlreadyBroken.selector);
        registry.proveSecp256k1Break(v, r, s);
    }

    function testFuzz_secpRejectsOtherSigners(uint256 key) public {
        key = bound(key, 1, SECP_N - 1);
        vm.assume(key != canaryKey);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, registry.breakProofDigest(address(this)));
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveSecp256k1Break(v, r, s);
    }

    function test_secpProofIsBoundToClaimant() public {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(canaryKey, registry.breakProofDigest(address(this)));
        vm.prank(alice);
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveSecp256k1Break(v, r, s);
    }

    function test_secpProofIsBoundToRegistryAndChain() public {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(canaryKey, registry.breakProofDigest(address(this)));
        CanaryRegistry other = new CanaryRegistry(vm.addr(canaryKey), true);
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        other.proveSecp256k1Break(v, r, s);
        vm.chainId(1);
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveSecp256k1Break(v, r, s);
    }

    function test_secpRejectsMalleatedAndMalformedSignatures() public {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(canaryKey, registry.breakProofDigest(address(this)));
        bytes32 highS = bytes32(SECP_N - uint256(s));
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveSecp256k1Break(v == 27 ? 28 : 27, r, highS);
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveSecp256k1Break(0, r, s);
        vm.expectRevert(CanaryRegistry.InvalidProof.selector);
        registry.proveSecp256k1Break(v, bytes32(0), bytes32(0));
    }

    function test_secondReaderPausesOnLevel2Only() public {
        CanaryPausedBridge bridge = new CanaryPausedBridge(registry, owner);
        vm.deal(alice, 3 ether);
        vm.prank(alice);
        bridge.deposit{value: 3 ether}();

        vm.prank(owner);
        bridge.release(alice, alice, 1 ether);
        _breakDrill();
        vm.prank(owner);
        bridge.release(alice, alice, 1 ether);
        _breakSecp();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(CanaryPausedBridge.Paused.selector, 2));
        bridge.release(alice, alice, 1 ether);
        // Depositors keep their own exit.
        vm.prank(alice);
        bridge.withdraw(1 ether);
        assertEq(alice.balance, 3 ether);
    }
}
