// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {TripwireVault} from "../src/TripwireVault.sol";
import {TripwireFactory} from "../src/TripwireFactory.sol";
import {CanaryPausedBridge} from "../src/examples/CanaryPausedBridge.sol";

/// Deploys the canonical registry (rung 2 guarded by the key nobody holds, no drill rung), the factory, a
/// treasury vault owned by the deployer and the example second reader.
///   forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast --slow
contract Deploy is Script {
    function run() external {
        uint256 key = vm.envUint("PRIVATE_KEY");
        address owner = vm.addr(key);
        vm.startBroadcast(key);
        CanaryRegistry registry = new CanaryRegistry(0x3Fa5f833F7BD6001ad4191915Fc13ceeC551c16c, false);
        TripwireFactory factory = new TripwireFactory();
        // Empty on purpose: the vault takes its first deposit with `enroll` (see scripts/proof.ts).
        TripwireVault vault = new TripwireVault(
            registry,
            owner,
            vm.envOr("CAP_NORMAL_WEI", uint256(1 ether)),
            vm.envOr("CAP_DRILL_WEI", uint256(0.1 ether)),
            vm.envOr("PERIOD_SECONDS", uint256(1 days))
        );
        CanaryPausedBridge bridge = new CanaryPausedBridge(registry, owner);
        vm.stopBroadcast();
        console.log("CanaryRegistry    ", address(registry));
        console.log("TripwireFactory   ", address(factory));
        console.log("TripwireVault     ", address(vault));
        console.log("CanaryPausedBridge", address(bridge));
    }
}
