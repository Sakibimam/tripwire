// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {ITripwire} from "../src/ITripwire.sol";
import {TripwireTreasury} from "../src/TripwireTreasury.sol";
import {TripwireTreasuryFactory} from "../src/TripwireTreasuryFactory.sol";

contract TripwireTreasuryFactoryTest is Base {
    TripwireTreasuryFactory factory;
    address stranger = makeAddr("stranger");

    function setUp() public override {
        super.setUp();
        factory = new TripwireTreasuryFactory();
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
        bytes memory sig = _sigFor(registry, owner, 1 ether, 0, false);
        vm.deal(owner, 3 ether);
        vm.prank(owner);
        TripwireTreasury t = factory.createTreasury{value: 3 ether}(registry, 1 ether, 0, PERIOD, false, pqKey, sig);
        assertEq(t.owner(), owner);
        assertEq(address(t).balance, 3 ether);
        assertEq(address(factory).balance, 0);
        assertTrue(t.isPqKey(keccak256(pqKey)));
        assertFalse(t.rehearsal());
        assertEq(address(t.registry()), address(registry));
    }

    function test_someoneElseCannotUseTheOwnersSignature() public {
        bytes memory sig = _sigFor(registry, owner, 1 ether, 0, false);
        vm.prank(stranger);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        factory.createTreasury(registry, 1 ether, 0, PERIOD, false, pqKey, sig);
    }

    function test_settingsTheKeyDidNotSignAreRefused() public {
        bytes memory sig = _sigFor(registry, owner, 1 ether, 0, false);
        vm.startPrank(owner);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        factory.createTreasury(registry, 100 ether, 0, PERIOD, false, pqKey, sig);
        vm.expectRevert(TripwireTreasury.BadPqSignature.selector);
        factory.createTreasury(registry, 1 ether, 0, PERIOD, true, pqKey, sig);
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

    function test_productionTreasuryIgnoresADrillRung() public {
        CanaryRegistry r = factory.createRehearsalRegistry(vm.addr(canaryKey));
        bytes memory sig = _sigFor(r, owner, 1 ether, 0.1 ether, false);
        vm.prank(owner);
        TripwireTreasury t = factory.createTreasury(r, 1 ether, 0.1 ether, PERIOD, false, pqKey, sig);
        r.proveDrillBreak(DRILL_KEY);
        assertEq(t.level(), 0);
        assertEq(t.currentCap(address(0)), 1 ether);
    }
}
