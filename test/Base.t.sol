// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {TripwireVault} from "../src/TripwireVault.sol";

/// Stand-in for the pqcVerify precompile on Foundry's local EVM, which has none.
/// A signature is "valid" when its first 32 bytes equal keccak256("ok", pubkey, message).
/// The real precompile cannot run in Foundry (a fork does not carry chain precompiles), so it is
/// exercised by scripts/check-precompile.ts and by the transactions in docs/PROOF.md.
contract MockPqcVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        pure
        returns (bool)
    {
        if (signature.length < 32) return false;
        return bytes32(signature[:32]) == keccak256(abi.encodePacked("ok", pubkey, message));
    }
}

contract GarbagePqcVerify {
    fallback() external {
        assembly {
            mstore(0, 2) // "truthy" but not exactly true
            return(0, 32)
        }
    }
}

abstract contract Base is Test {
    address constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    uint256 constant DRILL_KEY = 434542907273;
    uint256 constant CAP_NORMAL = 10 ether;
    uint256 constant CAP_DRILL = 1 ether;
    uint256 constant PERIOD = 1 days;

    CanaryRegistry registry;
    TripwireVault vault;
    uint256 canaryKey = 0xCA11A47;
    address owner = makeAddr("owner");
    address payable alice = payable(makeAddr("alice"));
    bytes pqKey;
    bytes otherPqKey;

    function setUp() public virtual {
        vm.etch(PQC_VERIFY, address(new MockPqcVerify()).code);
        pqKey = _key(1);
        otherPqKey = _key(2);
        registry = new CanaryRegistry(vm.addr(canaryKey), true);
        vault = new TripwireVault(registry, owner, CAP_NORMAL, CAP_DRILL, PERIOD);
        bytes32 h = keccak256(pqKey);
        bytes memory possession = _sig(pqKey, vault.enrollDigest(h));
        vm.deal(owner, 100 ether);
        vm.prank(owner);
        vault.enroll{value: 100 ether}(pqKey, possession);
        vm.warp(1_800_000_000);
    }

    function _key(uint8 seed) internal pure returns (bytes memory k) {
        k = new bytes(2592);
        k[0] = bytes1(seed);
    }

    function _sig(bytes memory key, bytes32 digest) internal pure returns (bytes memory s) {
        s = new bytes(4627);
        bytes32 tag = keccak256(abi.encodePacked("ok", key, abi.encodePacked(digest)));
        assembly {
            mstore(add(s, 32), tag)
        }
    }

    function _breakDrill() internal {
        registry.proveDrillBreak(DRILL_KEY);
    }

    function _breakSecp() internal {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(canaryKey, registry.breakProofDigest(address(this)));
        registry.proveSecp256k1Break(v, r, s);
    }
}
