// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {TripwireVault} from "../src/TripwireVault.sol";

contract BoundedLossTest is Base {
    function testFuzz_greedyOwnerRollingPeriodBound(uint32[32] memory delays) public {
        vm.deal(address(vault), 1000 * CAP_NORMAL);
        uint256[32] memory times;
        uint256[32] memory amounts;
        for (uint256 i; i < delays.length; ++i) {
            vm.warp(block.timestamp + bound(delays[i], 0, 2 * PERIOD));
            times[i] = block.timestamp;
            amounts[i] = vault.remainingAllowance();
            if (amounts[i] != 0) {
                vm.prank(owner);
                vault.spend(alice, amounts[i]);
            }
            uint256 rolling;
            for (uint256 j; j <= i; ++j) {
                if (times[i] - times[j] <= PERIOD) rolling += amounts[j];
            }
            assertLe(rolling, 2 * CAP_NORMAL);
            assertEq(registry.level(), 0);
        }
        _breakSecp();
        uint256 balance = alice.balance;
        for (uint256 i; i < delays.length; ++i) {
            vm.warp(block.timestamp + bound(delays[i], 0, 2 * PERIOD));
            assertEq(vault.currentCap(), 0);
            assertEq(vault.remainingAllowance(), 0);
            vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 1, 0));
            vm.prank(owner);
            vault.spend(alice, 1);
        }
        assertEq(alice.balance, balance);
    }

    function test_boundaryBurstReachesTwoCaps() public {
        vm.prank(owner);
        vault.spend(alice, 1);
        uint256 start = vault.windowStart();
        vm.warp(start + PERIOD - 1);
        vm.prank(owner);
        vault.spend(alice, CAP_NORMAL - 1);
        vm.warp(start + PERIOD);
        vm.prank(owner);
        vault.spend(alice, CAP_NORMAL);
        assertEq(alice.balance, 2 * CAP_NORMAL);
    }
}
