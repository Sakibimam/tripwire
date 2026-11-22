// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {DrillCurve} from "./DrillCurve.sol";
import {ITripwire} from "./ITripwire.sol";

/// @title CanaryRegistry
/// @notice Two public keys nobody holds the private key for. Whoever proves they can use one
/// trips the matching rung, permanently, for every contract that reads `level()`.
///
/// Rung 1 (drill): a key on a 40-bit curve. Anyone can break it in seconds, for free, so it
/// exists only in rehearsal registries (`drillRung == true`), where the alarm path can be
/// exercised end to end. The canonical registry is built without it: there, `level()` can only
/// ever move on a signature from the secp256k1 canary key.
/// Rung 2 (secp256k1): a key on the curve that secures EVM accounts. A valid signature from it
/// means secp256k1 keys can be forged in public.
///
/// Limits, stated plainly: this detects a break that somebody chooses to demonstrate here. It
/// cannot detect an attacker who breaks secp256k1 and stays silent, and it is not a guarantee
/// of early warning. There is no owner, no admin and no way to reset a rung.
contract CanaryRegistry is ITripwire {
    uint8 public constant LEVEL_NORMAL = 0;
    uint8 public constant LEVEL_DRILL_BROKEN = 1;
    uint8 public constant LEVEL_SECP256K1_BROKEN = 2;

    string public constant DRILL_PHRASE = "Tripwire canary key v1: drill-40. Nobody chose this key.";
    string public constant SECP256K1_PHRASE = "Tripwire canary key v1: secp256k1. Nobody chose this key.";
    uint256 public constant PHRASE_COUNTER = 1;

    /// @notice Drill canary public key: the first point whose x is keccak256(DRILL_PHRASE, counter) mod p.
    uint256 public constant DRILL_QX = 381223915680;
    uint256 public constant DRILL_QY = 6260917406;

    /// @notice secp256k1 canary public key, derived the same way from SECP256K1_PHRASE.
    uint256 public constant SECP256K1_QX = 0xcbf080a78a4c75f67767807541f5e39cf8042ff8f9d084aaf8c709de2d663625;
    uint256 public constant SECP256K1_QY = 0x94c7f390d728625aad42d412ce1d4dcaf2c94676e00c8874d315be46f9e12292;
    address public constant SECP256K1_NOBODY = 0x3Fa5f833F7BD6001ad4191915Fc13ceeC551c16c;

    uint256 private constant SECP256K1_P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F;
    uint256 private constant SECP256K1_HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// @notice The address whose signature trips rung 2. SECP256K1_NOBODY in the real registry;
    /// a sandbox registry may use a key its creator holds so the last rung can be rehearsed.
    address public immutable secp256k1Canary;
    /// @notice Whether rung 1 exists here. False in the canonical registry: a rung anyone can
    /// trip for free must never change a real vault's cap.
    bool public immutable drillRung;

    uint64 public drillBrokenAt;
    uint64 public secp256k1BrokenAt;
    address public drillBreaker;
    address public secp256k1Breaker;

    event RungBroken(uint8 indexed level, address indexed breaker, uint256 timestamp);

    error AlreadyBroken();
    error InvalidProof();
    error ZeroCanary();
    error DrillRungOff();

    constructor(address secp256k1Canary_, bool drillRung_) {
        if (secp256k1Canary_ == address(0)) revert ZeroCanary();
        secp256k1Canary = secp256k1Canary_;
        drillRung = drillRung_;
    }

    /// @inheritdoc ITripwire
    function level() public view returns (uint8) {
        if (secp256k1BrokenAt != 0) return LEVEL_SECP256K1_BROKEN;
        if (drillBrokenAt != 0) return LEVEL_DRILL_BROKEN;
        return LEVEL_NORMAL;
    }

    /// @notice True when rung 2 is guarded by the key nobody holds and there is no drill rung:
    /// the only thing that can move this registry is a public break of secp256k1.
    function isCanonical() external view returns (bool) {
        return secp256k1Canary == SECP256K1_NOBODY && !drillRung;
    }

    /// @notice Trip rung 1 by revealing the drill key's discrete log: privateKey * G == Q.
    /// @dev The proof is the secret itself, so a pending proof can be copied by someone else.
    /// That only changes who is logged as `drillBreaker`; nothing is paid out.
    function proveDrillBreak(uint256 privateKey) external {
        if (!drillRung) revert DrillRungOff();
        if (drillBrokenAt != 0) revert AlreadyBroken();
        if (privateKey == 0 || privateKey >= DrillCurve.N) revert InvalidProof();
        (uint256 x, uint256 y) = DrillCurve.mulBase(privateKey);
        if (x != DRILL_QX || y != DRILL_QY) revert InvalidProof();
        drillBrokenAt = uint64(block.timestamp);
        drillBreaker = msg.sender;
        emit RungBroken(LEVEL_DRILL_BROKEN, msg.sender, block.timestamp);
    }

    /// @notice The digest a claimant must sign with the canary key. Bound to this chain, this
    /// registry and the claimant, so a proof cannot be replayed elsewhere or re-attributed.
    function breakProofDigest(address claimant) public view returns (bytes32) {
        return keccak256(abi.encode("Tripwire secp256k1 break proof", block.chainid, address(this), claimant));
    }

    /// @notice Trip rung 2 with a signature from the secp256k1 canary key over breakProofDigest(msg.sender).
    function proveSecp256k1Break(uint8 v, bytes32 r, bytes32 s) external {
        if (secp256k1BrokenAt != 0) revert AlreadyBroken();
        if (uint256(s) > SECP256K1_HALF_N || (v != 27 && v != 28)) revert InvalidProof();
        address signer = ecrecover(breakProofDigest(msg.sender), v, r, s);
        if (signer == address(0) || signer != secp256k1Canary) revert InvalidProof();
        secp256k1BrokenAt = uint64(block.timestamp);
        secp256k1Breaker = msg.sender;
        emit RungBroken(LEVEL_SECP256K1_BROKEN, msg.sender, block.timestamp);
    }

    /// @notice Recomputes, on chain, that both canary keys come from their public phrases:
    /// x = keccak256(phrase, counter) mod p, the point is on the curve, y is even, and the
    /// secp256k1 point hashes to SECP256K1_NOBODY. Anyone can call this to check nobody picked the keys.
    function verifyDerivation() external pure returns (bool) {
        if (uint256(keccak256(abi.encodePacked(DRILL_PHRASE, PHRASE_COUNTER))) % DrillCurve.P != DRILL_QX) {
            return false;
        }
        if (!DrillCurve.isOnCurve(DRILL_QX, DRILL_QY) || DRILL_QY & 1 != 0) return false;

        if (uint256(keccak256(abi.encodePacked(SECP256K1_PHRASE, PHRASE_COUNTER))) % SECP256K1_P != SECP256K1_QX) {
            return false;
        }
        uint256 rhs =
            addmod(mulmod(mulmod(SECP256K1_QX, SECP256K1_QX, SECP256K1_P), SECP256K1_QX, SECP256K1_P), 7, SECP256K1_P);
        if (mulmod(SECP256K1_QY, SECP256K1_QY, SECP256K1_P) != rhs || SECP256K1_QY & 1 != 0) return false;
        return address(uint160(uint256(keccak256(abi.encodePacked(SECP256K1_QX, SECP256K1_QY))))) == SECP256K1_NOBODY;
    }
}
