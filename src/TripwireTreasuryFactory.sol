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
/// A treasury is either production or a rehearsal, and the factory fixes the registry for each.
/// A production treasury can only use `canonicalRegistry`, which moves on nothing but a public
/// break of secp256k1. A rehearsal can only use a registry this factory made, whose alarm key
/// its creator holds. So a `TreasuryCreated` event from this factory with `rehearsal = false`
/// always means the canonical registry, and nobody holding a rehearsal registry's alarm key can
/// stop the everyday key of a production treasury.
///
/// A rehearsal registry's address must be known before the key signs, so it is created first
/// with `createRehearsalRegistry`, then passed to `createTreasury` with `rehearsal = true`.
contract TripwireTreasuryFactory {
    ITripwire public immutable canonicalRegistry;
    /// @notice Registries made by `createRehearsalRegistry`.
    mapping(address registry => bool) public isRehearsalRegistry;

    event TreasuryCreated(address indexed owner, address indexed treasury, address indexed registry, bool rehearsal);
    event RehearsalRegistryCreated(address indexed creator, address indexed registry);

    error NotCanonical();
    error WrongRegistry();

    constructor(CanaryRegistry canonicalRegistry_) {
        if (!canonicalRegistry_.isCanonical()) revert NotCanonical();
        canonicalRegistry = canonicalRegistry_;
    }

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
        if (rehearsal ? !isRehearsalRegistry[address(registry)] : registry != canonicalRegistry) {
            revert WrongRegistry();
        }
        treasury = new TripwireTreasury{value: msg.value}(
            registry, msg.sender, capNormal, capDrill, period, rehearsal, pqPubkey, possessionSig
        );
        emit TreasuryCreated(msg.sender, address(treasury), address(registry), rehearsal);
    }

    /// @notice Create a registry with a drill rung whose rung-2 canary is a key the caller
    /// chooses, for rehearsing the alarm levels. `createTreasury` accepts it only for a rehearsal.
    function createRehearsalRegistry(address rehearsalCanary) external returns (CanaryRegistry registry) {
        registry = new CanaryRegistry(rehearsalCanary, true);
        isRehearsalRegistry[address(registry)] = true;
        emit RehearsalRegistryCreated(msg.sender, address(registry));
    }
}
