// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {CommonBase} from "forge-std/Base.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {CanaryRegistry} from "../src/CanaryRegistry.sol";
import {TripwireVault} from "../src/TripwireVault.sol";

/// Random sequences of everything an owner, an attacker and a canary breaker can do.
contract Handler is CommonBase, StdUtils {
    CanaryRegistry registry;
    TripwireVault vault;
    address owner;
    uint256 canaryKey;
    address payable sink = payable(address(0xBEEF));

    uint8 public maxLevelSeen;
    bool public levelWentDown;
    uint256 public ownerSpentThisWindow;
    uint256 public windowStart;
    bool public capBroken;
    uint256 public ownerSpentAfterLevel2;
    uint256 public strangerMoved;

    constructor(CanaryRegistry r, TripwireVault v, address o, uint256 k) {
        registry = r;
        vault = v;
        owner = o;
        canaryKey = k;
        windowStart = block.timestamp;
    }

    modifier track() {
        _;
        uint8 l = registry.level();
        if (l < maxLevelSeen) levelWentDown = true;
        if (l > maxLevelSeen) maxLevelSeen = l;
    }

    function ownerSpend(uint256 amount) external track {
        amount = bound(amount, 1, 15 ether);
        uint8 l = registry.level();
        uint256 cap = l == 0 ? vault.capNormal() : l == 1 ? vault.capDrill() : 0;
        if (block.timestamp >= windowStart + vault.period()) {
            windowStart = block.timestamp;
            ownerSpentThisWindow = 0;
        }
        vm.prank(owner);
        try vault.spend(sink, amount) {
            ownerSpentThisWindow += amount;
            // The cap that applied when the spend was accepted must cover the whole window so far,
            // unless the cap was tightened mid-window (then earlier, larger spends are history).
            if (ownerSpentThisWindow > vault.capNormal()) capBroken = true;
            if (amount > cap) capBroken = true;
            if (l == 2) ownerSpentAfterLevel2 += amount;
        } catch {}
    }

    function strangerSpend(address who, uint256 amount, bytes calldata key, bytes calldata sig) external track {
        if (who == owner) return;
        amount = bound(amount, 1, 15 ether);
        uint256 before = address(vault).balance;
        vm.startPrank(who);
        try vault.spend(sink, amount) {} catch {}
        try vault.spendPQ(sink, amount, block.timestamp + 1, key, sig) {} catch {}
        try vault.setOwnerPQ(who, block.timestamp + 1, key, sig) {} catch {}
        vm.stopPrank();
        strangerMoved += before - address(vault).balance;
    }

    function breakDrill(uint256 guess, bool right) external track {
        try registry.proveDrillBreak(right ? 434542907273 : guess) {} catch {}
    }

    function breakSecp(uint256 key, bool right) external track {
        key = right ? canaryKey : bound(key, 1, type(uint128).max);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, registry.breakProofDigest(address(this)));
        try registry.proveSecp256k1Break(v, r, s) {} catch {}
    }

    function warp(uint256 dt) external track {
        vm.warp(block.timestamp + bound(dt, 1, 2 days));
    }
}

contract InvariantsTest is Base {
    Handler handler;

    function setUp() public override {
        super.setUp();
        handler = new Handler(registry, vault, owner, canaryKey);
        targetContract(address(handler));
    }

    function invariant_levelNeverDecreases() public view {
        assertFalse(handler.levelWentDown());
        assertGe(registry.level(), handler.maxLevelSeen());
    }

    function invariant_ownerKeyStaysInsideCap() public view {
        assertFalse(handler.capBroken());
    }

    function invariant_ownerKeySpendsNothingAtLevel2() public view {
        assertEq(handler.ownerSpentAfterLevel2(), 0);
    }

    function invariant_strangersMoveNothing() public view {
        assertEq(handler.strangerMoved(), 0);
        assertEq(vault.owner(), owner);
        assertEq(vault.pqKeyHash(), keccak256(pqKey));
    }

    function invariant_capsOnlyTighten() public view {
        uint8 l = registry.level();
        assertLe(vault.currentCap(), l == 0 ? CAP_NORMAL : l == 1 ? CAP_DRILL : 0);
        assertLe(vault.remainingAllowance(), vault.currentCap());
    }
}
