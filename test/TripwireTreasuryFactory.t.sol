// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {ITripwire} from "../src/ITripwire.sol";
import {TripwireTreasury} from "../src/TripwireTreasury.sol";
import {TripwireTreasuryFactory} from "../src/TripwireTreasuryFactory.sol";

/// A stranger's registry that claims to be canonical and lets its deployer set the level.
contract LyingRegistry is ITripwire {
    uint8 public level;

    function isCanonical() external pure returns (bool) {
        return true;
    }

    function setLevel(uint8 l) external {
        level = l;
    }
}

contract TripwireTreasuryFactoryTest is Base {
    TripwireTreasuryFactory factory;
    address stranger = makeAddr("stranger");
    CanaryRegistry canonical;

    function setUp() public override {
        super.setUp();
        canonical = new CanaryRegistry(registry.SECP256K1_NOBODY(), false);
        factory = new TripwireTreasuryFactory(canonical);
    }

    function _sigFor(ITripwire registry_, address owner_, uint128 capNormal, uint128 capDrill, bool rehearsal)
        internal
        view
        returns (bytes memory)
    {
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
                keccak256(pqKey)
            )
        );
        return _sig(pqKey, digest);
    }

    function test_callerOwnsTheTreasuryAndTheDepositArrives() public {
        bytes memory sig = _sigFor(canonical, owner, 1 ether, 0, false);
        vm.deal(owner, 3 ether);
        vm.prank(owner);
        TripwireTreasury t = factory.createTreasury{value: 3 ether}(canonical, 1 ether, 0, PERIOD, false, pqKey, sig);
        assertEq(t.owner(), owner);
        assertEq(address(t).balance, 3 ether);
        assertEq(address(factory).balance, 0);
        assertTrue(t.isPqKey(keccak256(pqKey)));
        assertFalse(t.rehearsal());
        assertEq(address(t.registry()), address(canonical));
    }

    function test_someoneElseCannotUseTheOwnersSignature() public {
        bytes memory sig = _sigFor(canonical, owner, 1 ether, 0, false);
        vm.prank(stranger);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        factory.createTreasury(canonical, 1 ether, 0, PERIOD, false, pqKey, sig);
    }

    function test_settingsTheKeyDidNotSignAreRefused() public {
        bytes memory sig = _sigFor(canonical, owner, 1 ether, 0, false);
        vm.startPrank(owner);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        factory.createTreasury(canonical, 100 ether, 0, PERIOD, false, pqKey, sig);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        factory.createTreasury(canonical, 1 ether, 0, 2 * PERIOD, false, pqKey, sig);
        vm.stopPrank();
    }

    function test_rehearsalTreasuryFollowsItsDrillRung() public {
        CanaryRegistry r = factory.createRehearsalRegistry(vm.addr(canaryKey));
        assertTrue(r.drillRung());
        bytes memory sig = _sigFor(r, owner, 1 ether, 0.1 ether, true);
        vm.prank(owner);
        TripwireTreasury t = factory.createTreasury(r, 1 ether, 0.1 ether, PERIOD, true, pqKey, sig);
        assertEq(t.currentCap(address(0)), 1 ether);
        r.proveDrillBreak(DRILL_KEY);
        assertEq(t.level(), 1);
        assertEq(t.currentCap(address(0)), 0.1 ether);
    }

    function test_productionTreasuryOnlyOnTheCanonicalRegistry() public {
        CanaryRegistry r = factory.createRehearsalRegistry(vm.addr(canaryKey));
        bytes memory sig = _sigFor(r, owner, 1 ether, 0.1 ether, false);
        vm.startPrank(owner);
        vm.expectRevert(TripwireTreasuryFactory.WrongRegistry.selector);
        factory.createTreasury(r, 1 ether, 0.1 ether, PERIOD, false, pqKey, sig);
        // A registry the factory did not make, whatever it says about itself.
        sig = _sigFor(registry, owner, 1 ether, 0.1 ether, false);
        vm.expectRevert(TripwireTreasuryFactory.WrongRegistry.selector);
        factory.createTreasury(registry, 1 ether, 0.1 ether, PERIOD, false, pqKey, sig);
        vm.stopPrank();
    }

    function test_aRegistryThatLiesAboutItselfIsRefused() public {
        LyingRegistry liar = new LyingRegistry();
        assertTrue(liar.isCanonical());
        bytes memory sig = _sigFor(liar, owner, 1 ether, 0, false);
        vm.startPrank(owner);
        vm.expectRevert(TripwireTreasuryFactory.WrongRegistry.selector);
        factory.createTreasury(liar, 1 ether, 0, PERIOD, false, pqKey, sig);
        sig = _sigFor(liar, owner, 1 ether, 0, true);
        vm.expectRevert(TripwireTreasuryFactory.WrongRegistry.selector);
        factory.createTreasury(liar, 1 ether, 0, PERIOD, true, pqKey, sig);
        vm.stopPrank();
    }

    function test_rehearsalOnlyOnARegistryTheFactoryMade() public {
        bytes memory sig = _sigFor(canonical, owner, 1 ether, 0.1 ether, true);
        vm.startPrank(owner);
        vm.expectRevert(TripwireTreasuryFactory.WrongRegistry.selector);
        factory.createTreasury(canonical, 1 ether, 0.1 ether, PERIOD, true, pqKey, sig);
        sig = _sigFor(registry, owner, 1 ether, 0.1 ether, true);
        vm.expectRevert(TripwireTreasuryFactory.WrongRegistry.selector);
        factory.createTreasury(registry, 1 ether, 0.1 ether, PERIOD, true, pqKey, sig);
        vm.stopPrank();
    }

    function test_factoryRefusesANonCanonicalRegistryAtDeployment() public {
        vm.expectRevert(TripwireTreasuryFactory.NotCanonical.selector);
        new TripwireTreasuryFactory(registry);
    }
}
