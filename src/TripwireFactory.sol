// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {CanaryRegistry} from "./CanaryRegistry.sol";
import {TripwireVault} from "./TripwireVault.sol";
import {ITripwire} from "./ITripwire.sol";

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
