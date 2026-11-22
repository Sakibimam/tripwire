// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {ITripwire} from "../ITripwire.sol";

/// @title CanaryPausedBridge
/// @notice A second, unrelated reader of the same registry, to show the canary is shared
/// infrastructure and not a private flag of the vault. It is a toy escrow: deposits always work,
/// releases signed by an ordinary key stop the moment secp256k1 is reported broken.
contract CanaryPausedBridge {
    ITripwire public immutable registry;
    address public immutable operator;
    mapping(address => uint256) public balanceOf;

    error Paused(uint8 level);
    error NotOperator();
    error Insufficient();
    error TransferFailed();

    constructor(ITripwire registry_, address operator_) {
        registry = registry_;
        operator = operator_;
    }

    modifier whileSecp256k1Holds() {
        uint8 l = registry.level();
        if (l >= 2) revert Paused(l);
        _;
    }

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function release(address depositor, address payable to, uint256 amount) external whileSecp256k1Holds {
        if (msg.sender != operator) revert NotOperator();
        if (balanceOf[depositor] < amount) revert Insufficient();
        balanceOf[depositor] -= amount;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Depositors can always take their own funds back, at any level.
    function withdraw(uint256 amount) external {
        if (balanceOf[msg.sender] < amount) revert Insufficient();
        balanceOf[msg.sender] -= amount;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
