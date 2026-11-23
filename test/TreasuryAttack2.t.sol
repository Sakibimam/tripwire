// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {ITripwire} from "../src/ITripwire.sol";
import {TripwireTreasury} from "../src/TripwireTreasury.sol";

contract AlwaysNormalRegistry {
    function level() external pure returns (uint8) {
        return 0;
    }
}

contract TreasuryAttack2Test is Base {
    address constant NATIVE = address(0);

    function _creationSig(
        ITripwire registry_,
        address owner_,
        uint128 capNormal,
        uint128 capDrill,
        bool rehearsal,
        bytes memory key
    ) internal view returns (bytes memory) {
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
                keccak256(key)
            )
        );
        return _sig(key, digest);
    }

    function _create(address owner_, uint128 capNormal, uint128 capDrill, bool rehearsal, bytes memory key)
        internal
        returns (TripwireTreasury)
    {
        return new TripwireTreasury(
            registry,
            owner_,
            capNormal,
            capDrill,
            PERIOD,
            rehearsal,
            key,
            _creationSig(registry, owner_, capNormal, capDrill, rehearsal, key)
        );
    }

    function test_creationSignatureCannotBeReplayedWithOtherParameters() public {
        _create(owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false, pqKey);
        bytes memory sameSig = _creationSig(registry, owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false, pqKey);
        address stranger = makeAddr("creationReplayAttacker");
        AlwaysNormalRegistry fakeRegistry;
        bool created;

        vm.startPrank(stranger);
        fakeRegistry = new AlwaysNormalRegistry();
        try new TripwireTreasury(
            ITripwire(address(fakeRegistry)), owner, type(uint128).max, type(uint128).max, PERIOD, true, pqKey, sameSig
        ) returns (
            TripwireTreasury
        ) {
            created = true;
        } catch {
            created = false;
        }
        vm.stopPrank();

        assertFalse(created, "creation signature must not be replayable with other registry/caps/rehearsal");
    }

    function test_replayedDecoyLetsOwnerKeyHolderDrainWithoutLimit() public {
        _create(owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false, pqKey);
        bytes memory sameSig = _creationSig(registry, owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false, pqKey);
        address stranger = makeAddr("decoyReplayAttacker");
        address attacker = makeAddr("ordinaryKeyHolder");
        AlwaysNormalRegistry fakeRegistry;
        // The decoy can no longer be created from the genuine signature, so there is nothing
        // for the ordinary key to drain. If it ever were created, the spend below must fail.
        bool spent;

        vm.startPrank(stranger);
        fakeRegistry = new AlwaysNormalRegistry();
        try new TripwireTreasury(
            ITripwire(address(fakeRegistry)), owner, type(uint128).max, type(uint128).max, PERIOD, true, pqKey, sameSig
        ) returns (
            TripwireTreasury decoy
        ) {
            vm.stopPrank();
            vm.deal(address(decoy), 50 ether);
            _breakSecp();
            vm.prank(owner);
            (spent,) = address(decoy).call(abi.encodeCall(TripwireTreasury.spend, (NATIVE, attacker, 50 ether)));
        } catch {
            vm.stopPrank();
        }
        assertFalse(spent, "decoy treasury must not let the ordinary key spend above the owner's chosen cap");
    }
}
