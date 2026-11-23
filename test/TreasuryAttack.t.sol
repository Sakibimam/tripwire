// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {Token} from "./TripwireTreasury.t.sol";
import {ITripwire} from "../src/ITripwire.sol";
import {TripwireTreasury} from "../src/TripwireTreasury.sol";

contract TreasuryAttackTest is Base {
    address constant NATIVE = address(0);
    TripwireTreasury t;
    Token token;
    uint256 deadline;

    function setUp() public override {
        super.setUp();
        // A production treasury (not a rehearsal), deliberately pointed at a registry that has
        // the drill rung.
        t = _create(owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false, pqKey);
        vm.deal(address(t), 100 ether);
        token = new Token();
        token.mint(address(t), 1000e18);
        deadline = block.timestamp + 1 hours;
    }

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

    function _authWith(bytes memory key, bytes32 digest) internal view returns (TripwireTreasury.PqAuth memory a) {
        a.deadline = deadline;
        a.pubkeys = new bytes[](1);
        a.sigs = new bytes[](1);
        a.pubkeys[0] = key;
        a.sigs[0] = _sig(key, digest);
    }

    function _setCap(address asset, uint128 normal, uint128 drill) internal {
        t.setCapPQ(asset, normal, drill, _authWith(pqKey, t.setCapDigest(asset, normal, drill, t.nonce(), deadline)));
    }

    /// Reviewer finding 2. The post-quantum key is now bound at creation, so the owner-key
    /// holder has no enrollment step to race: their own ML-DSA key is simply not enrolled.
    function test_preEnrollTokensCannotBeTakenByOwnerKeyHolder() public {
        TripwireTreasury fresh = _create(owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false, pqKey);
        uint256 amount = 100e18;
        token.mint(address(fresh), amount);
        address attacker = makeAddr("preEnrollTokenAttacker");

        (bool enrolled,) = address(fresh)
            .call(
                abi.encodeWithSignature(
                    "enroll(bytes,bytes)", otherPqKey, _sig(otherPqKey, fresh.enrollDigest(keccak256(otherPqKey)))
                )
            );
        assertFalse(enrolled, "there must be no enrollment step after creation");

        TripwireTreasury.PqAuth memory spendAuth =
            _authWith(otherPqKey, fresh.spendDigest(address(token), attacker, amount, fresh.nonce(), deadline));
        vm.prank(attacker);
        vm.expectRevert(TripwireTreasury.WrongPqKey.selector);
        fresh.spendPQ(address(token), attacker, amount, spendAuth);

        TripwireTreasury.PqAuth memory ownerAuth =
            _authWith(otherPqKey, fresh.setOwnerDigest(attacker, fresh.nonce(), deadline));
        vm.prank(attacker);
        vm.expectRevert(TripwireTreasury.WrongPqKey.selector);
        fresh.setOwnerPQ(attacker, ownerAuth);

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(TripwireTreasury.OverCap.selector, amount, 0));
        fresh.spend(address(token), attacker, amount);

        assertEq(token.balanceOf(address(fresh)), amount, "tokens sent before enrollment must remain in the treasury");
    }

    /// Reviewer finding 3. Same assertion as the reviewer's; the treasury can no longer exist
    /// without a key, so the post-quantum path works at level 2.
    function test_preEnrollTokensRecoverableAfterLevel2() public {
        TripwireTreasury fresh = _create(owner, uint128(CAP_NORMAL), uint128(CAP_DRILL), false, pqKey);
        uint256 amount = 100e18;
        token.mint(address(fresh), amount);
        TripwireTreasury.PqAuth memory spendAuth =
            _authWith(pqKey, fresh.spendDigest(address(token), owner, amount, fresh.nonce(), deadline));

        _breakSecp();
        assertEq(fresh.level(), 2);

        fresh.spendPQ(address(token), owner, amount, spendAuth);

        assertEq(token.balanceOf(owner), amount, "pre-enrollment tokens must be recoverable after level 2");
    }

    function test_drillTripByAnyoneMustNotCutCaps() public {
        _setCap(address(token), 50e18, 5e18);
        uint256 nativeCapBefore = t.currentCap(NATIVE);
        uint256 tokenCapBefore = t.currentCap(address(token));

        address stranger = makeAddr("drillCapAttacker");
        vm.prank(stranger);
        registry.proveDrillBreak(DRILL_KEY);

        assertEq(t.currentCap(NATIVE), nativeCapBefore, "public drill trips must not cut native caps");
        assertEq(t.currentCap(address(token)), tokenCapBefore, "public drill trips must not cut token caps");
    }
}
