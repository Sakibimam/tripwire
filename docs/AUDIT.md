# Security review

Scope: `src/CanaryRegistry.sol`, `src/DrillCurve.sol`, `src/TripwireVault.sol`, `src/TripwireFactory.sol`,
`src/examples/CanaryPausedBridge.sol`.

## Status

| Review | Date | Status |
|---|---|---|
| Manual review of every contract, with a test per finding | 2026-11-22 | done, table below |
| QCAI audit, stage 1 (Ethereum / EVM-Solidity setting) | | **not run yet**: the dashboard needs a signed-in account |
| QCAI audit, stage 2 (same setting, final contracts) | | **not run yet** |

The QCAI reports will be saved, dated, under [`docs/audit/`](audit/) and their findings added to
the table below. Nothing here has been reviewed by a human auditor. Do not put real funds in it.

## Findings from the manual review

| # | Severity | Finding | Outcome | Test |
|---|---|---|---|---|
| 1 | High | `spendPQ` read `registry.level()` directly. A registry that reverted or burned gas would have blocked the post-quantum path, the one path that must never close. `createVault` accepts any registry address. | Fixed: `TripwireVault.level()` now calls the registry with a 50,000 gas allowance and treats a revert, a wrong-sized answer or a value above 2 as level 2. The ordinary key freezes; the post-quantum path stays open. Contracts redeployed. | `test_brokenRegistryFailsClosedAndPqPathStaysOpen`, `test_brokenRegistryRefusesEnrollment` |
| 2 | Medium | The cap is a fixed window, not a rolling one: the ordinary key can spend the cap at the end of one period and again at the start of the next. | Accepted and documented. The worst case in any span of one period is twice the cap. Choose the cap with that in mind. | `testFuzz_ownerNeverExceedsCapInAPeriod` |
| 3 | Medium | Before `enroll`, the vault has no post-quantum key. Whoever holds the owner's ordinary key at that moment chooses it. | Accepted and documented: nothing can be spent before enrollment, and enrollment is refused at level 2, so a forged owner key cannot enroll after the alarm. Enroll before funding. A vault that was never enrolled when level 2 is reached is locked for good. | `test_nothingSpendableBeforeEnrollment`, `test_enrollNeedsOwnerAndProofOfPossession` |
| 4 | Low | A pending `proveDrillBreak` transaction reveals the drill key, so someone else can copy it and be logged as `drillBreaker`. | Accepted: the proof is the secret itself and nothing is paid out. The secp256k1 proof is bound to the claimant and cannot be copied this way. | `test_secpProofIsBoundToClaimant` family in `CanaryRegistry.t.sol` |
| 5 | Low | Anyone can trip level 1 at any time, which lowers every reading vault's cap to `capDrill`. | By design: rung 1 is a drill, and it only ever tightens. Set `capDrill` to an amount you can operate with. | `invariant_capsOnlyTighten` |
| 6 | Info | Post-quantum signatures are public once submitted. | Each is bound to chain id, vault address, nonce, deadline and the exact action, and the nonce is advanced before any transfer. | replay, cross-vault, cross-chain and tamper tests in `TripwireVault.t.sol` |
| 7 | Info | `pqcVerify` is a chain precompile and could be absent or misbehave on another chain. | The vault fails closed on a missing precompile, a revert, or any answer that is not exactly `true`. | `test_failsClosedOnNonBooleanAnswer` and neighbours |

Checked and found sound: reentrancy (guard on both spend paths, state written before the transfer),
transfer failures (revert), access control (only `owner` for `spend` and `enroll`; ownership and key
changes only by post-quantum signature), signature malleability on the secp256k1 proof (high-`s`
and bad `v` refused), replay of a secp256k1 proof on another chain or registry, monotonic levels.

## Post-quantum design

QCAI shows "Not scored" for quantum readiness on Solidity, because on the EVM the ML-DSA-87 check
is done by the chain. Here is what the contracts rely on:

- The vault stores `keccak256` of one ML-DSA-87 public key (2,592 bytes). Enrollment requires a
  signature from that key over a digest bound to the chain and the vault (proof of possession).
- Every post-quantum action passes the full public key and a 4,627-byte signature to the
  `pqcVerify` precompile at `0x…0a01`. The vault checks both lengths first.
- The signed digest is `keccak256(typehash, chainId, vault, nonce, deadline, action fields)`.
- The EVM window that QoreChain requires for every EVM transaction authorises the *sender* with a
  hybrid signature. It is not what protects the vault: the contract-level `pqcVerify` check is.
- Residual classical dependence: the ordinary key below the cap (by design, bounded by the cap),
  and `keccak256`, which Grover's algorithm weakens to about 128-bit preimage security.

## Tests

`forge test`: 56 tests in 3 suites, including fuzz tests and 5 invariants (64 runs, 4,096 calls).
Foundry cannot run the real precompile, so the unit tests use a stand-in; the real one is exercised
by `scripts/spike-pqcverify.ts` and by the 18 testnet transactions in [`PROOF.md`](PROOF.md).
