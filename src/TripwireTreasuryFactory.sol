// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {CanaryRegistry} from "./CanaryRegistry.sol";
import {TripwireTreasury} from "./TripwireTreasury.sol";
import {ITripwire} from "./ITripwire.sol";

/// @title TripwireTreasuryFactory
/// @notice Creates treasuries so that anyone can find them by event. It holds nothing and has
/// no authority over what it creates: the caller becomes the owner, and the treasury itself
/// checks the first ML-DSA-87 key's signature over every setting (TripwireTreasury.createDigest),
/// so this factory cannot create a treasury with settings the key did not sign.
///
/// A rehearsal needs its own registry with a drill rung. Its address must be known before the
/// key signs, so it is created first with `createRehearsalRegistry`, then passed to
/// `createTreasury` with `rehearsal = true`.
contract TripwireTreasuryFactory {
    event TreasuryCreated(address indexed owner, address indexed treasury, address indexed registry, bool rehearsal);
    event RehearsalRegistryCreated(address indexed creator, address indexed registry);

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
        treasury = new TripwireTreasury{value: msg.value}(
            registry, msg.sender, capNormal, capDrill, period, rehearsal, pqPubkey, possessionSig
        );
        emit TreasuryCreated(msg.sender, address(treasury), address(registry), rehearsal);
    }

    /// @notice Create a registry with a drill rung whose rung-2 canary is a key the caller
    /// chooses, for rehearsing the alarm levels. Never point a production treasury at one.
    function createRehearsalRegistry(address rehearsalCanary) external returns (CanaryRegistry registry) {
        registry = new CanaryRegistry(rehearsalCanary, true);
        emit RehearsalRegistryCreated(msg.sender, address(registry));
    }
}
