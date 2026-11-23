// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {ITripwire} from "../src/ITripwire.sol";
import {TripwireTreasury} from "../src/TripwireTreasury.sol";
import {TripwireTreasuryFactory} from "../src/TripwireTreasuryFactory.sol";

contract TreasuryAttack3Test is Base {
    address constant NATIVE = address(0);
    TripwireTreasuryFactory factory;

    function setUp() public override {
        super.setUp();
        factory = new TripwireTreasuryFactory(new CanaryRegistry(registry.SECP256K1_NOBODY(), false));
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

    function test_factoryRefusesProductionTreasuryOnRehearsalRegistry() public {
        uint256 strangerCanaryKey = 0xD00D;
        address stranger = vm.addr(strangerCanaryKey);
        CanaryRegistry rehearsalRegistry;

        vm.prank(stranger);
        rehearsalRegistry = factory.createRehearsalRegistry(stranger);

        bytes memory possessionSig = _sigFor(rehearsalRegistry, owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false);
        bool created;
        vm.prank(owner);
        try factory.createTreasury(
            rehearsalRegistry, uint128(CAP_NORMAL), uint128(CAP_DRILL), PERIOD, false, pqKey, possessionSig
        ) returns (
            TripwireTreasury
        ) {
            created = true;
        } catch {
            created = false;
        }

        assertFalse(created, "factory must not create a production treasury on a rehearsal registry");
    }

    /// @dev The reviewer's test created a production treasury on a stranger's rehearsal registry
    /// through the factory, had the stranger trip level 2, and asserted the owner could still
    /// spend. The factory now refuses that creation, so the steps after it cannot run; what is
    /// asserted instead is the refusal, and that the same owner on the canonical registry is
    /// not affected by the stranger's registry reaching level 2.
    function test_rehearsalRegistryCreatorFreezesProductionTreasury() public {
        uint256 strangerCanaryKey = 0xD00D;
        address stranger = vm.addr(strangerCanaryKey);
        CanaryRegistry rehearsalRegistry;

        vm.prank(stranger);
        rehearsalRegistry = factory.createRehearsalRegistry(stranger);

        bytes memory possessionSig = _sigFor(rehearsalRegistry, owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false);
        vm.deal(owner, 2 ether);
        vm.prank(owner);
        vm.expectRevert(TripwireTreasuryFactory.WrongRegistry.selector);
        factory.createTreasury{value: 1 ether}(
            rehearsalRegistry, uint128(CAP_NORMAL), uint128(CAP_DRILL), PERIOD, false, pqKey, possessionSig
        );

        ITripwire canonical = factory.canonicalRegistry();
        possessionSig = _sigFor(canonical, owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false);
        vm.prank(owner);
        TripwireTreasury treasury = factory.createTreasury{value: 1 ether}(
            canonical, uint128(CAP_NORMAL), uint128(CAP_DRILL), PERIOD, false, pqKey, possessionSig
        );

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(strangerCanaryKey, rehearsalRegistry.breakProofDigest(stranger));
        vm.prank(stranger);
        rehearsalRegistry.proveSecp256k1Break(v, r, s);

        vm.prank(owner);
        (bool spent,) = address(treasury).call(abi.encodeCall(TripwireTreasury.spend, (NATIVE, owner, 1)));
        assertTrue(spent, "a stranger must not be able to stop the owner's everyday key");
    }
}
