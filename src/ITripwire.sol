// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @notice What any contract needs in order to react to Tripwire: one view call.
interface ITripwire {
    /// @return 0 = no break proven, 1 = drill curve broken (rehearsal registries only), 2 = secp256k1 broken. Never decreases.
    function level() external view returns (uint8);
}
