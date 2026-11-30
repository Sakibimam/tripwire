# Security review

Scope: `src/CanaryRegistry.sol`, `src/DrillCurve.sol`, `src/TripwireVault.sol`, `src/TripwireFactory.sol`,
`src/TripwireTreasury.sol`, `src/TripwireTreasuryFactory.sol`, `src/ITripwire.sol`,
`src/examples/CanaryPausedBridge.sol`.

The findings table below is from the review of the vault contracts. The treasury contracts
(`TripwireTreasury`, `TripwireTreasuryFactory`) were added afterwards and had their own attack
review, listed in the status table; its fixes are tested in `test/TreasuryAttack*.t.sol`. Both QCAI
stages cover the treasury contracts as well as the vault.

## Status

| Review | Date | Status |
|---|---|---|
| Manual review of every contract, with a test per finding | 2026-11-22 | done, table below |
| Independent attack review (fork tests against the live deployment) | 2026-11-22 | done, findings 3, 5, 8 and 9 below; no way found for a stranger to move funds or pass the post-quantum check |
| Independent attack review of the treasury contracts | 2026-11-23 | done, three rounds: the post-quantum key is bound at creation, the creation signature is bound to every setting, and the factory makes a production treasury only on its fixed canonical registry |
| QCAI audit, stage 1 (Ethereum / EVM-Solidity setting) | | **not run yet**: each run costs 150 QOR from a dashboard wallet |
| QCAI audit, stage 2 (same setting, final contracts) | | **not run yet** |

The QCAI reports will be saved, dated, under [`docs/audit/`](audit/) and their findings added to
the table below. Nothing here has been reviewed by a human auditor. Do not put real funds in it.

## Findings from the manual review

| # | Severity | Finding | Outcome | Test |
|---|---|---|---|---|
| 1 | High | `spendPQ` read `registry.level()` directly. A registry that reverted or burned gas would have blocked the post-quantum path, the one path that must never close. `createVault` accepts any registry address. | Fixed: `TripwireVault.level()` now calls the registry with a 50,000 gas allowance and treats a revert, a wrong-sized answer or a value above 2 as level 2. The ordinary key freezes; the post-quantum path stays open. Contracts redeployed. | `test_brokenRegistryFailsClosedAndPqPathStaysOpen`, `test_brokenRegistryRefusesEnrollment` |
| 2 | Medium | The cap is a fixed window, not a rolling one: the ordinary key can spend the cap at the end of one period and again at the start of the next. | Accepted and documented. The worst case in any span of one period is twice the cap. Choose the cap with that in mind. | `testFuzz_ownerNeverExceedsCapInAPeriod` |
| 3 | High | Before `enroll`, the vault had no post-quantum key but could already hold funds. Whoever held the owner's ordinary key then could enroll their own ML-DSA-87 key and take permanent control. | Fixed: constructors and the factory are not payable and `receive()` reverts with `NotArmed` until a key is enrolled; `enroll` is payable and carries the first deposit. No vault holds funds without a bound ML-DSA-87 key. Limit that remains: the owner key still chooses the ML-DSA-87 key of an empty vault. | `test_unenrolledVaultRefusesDeposits`, `test_enrollCarriesFirstDeposit` |
| 4 | Low | A pending `proveDrillBreak` transaction reveals the drill key, so someone else can copy it and be logged as `drillBreaker`. | Accepted: the proof is the secret itself and nothing is paid out. The secp256k1 proof is bound to the claimant and cannot be copied this way. | `test_secpProofIsBoundToClaimant` family in `CanaryRegistry.t.sol` |
| 5 | High | Anyone could raise the canonical registry to level 1 for free with the published drill key, cutting every reading vault's cap for good. | Fixed: the canonical registry is deployed with `drillRung = false` and `proveDrillBreak` reverts with `DrillRungOff`; `isCanonical()` requires it. Only sandbox registries have rung 1. | `test_canonicalRegistryRefusesDrillKey`; refused on chain in PROOF.md |
| 8 | Medium | Funds sent to an unenrolled vault at level 2 were stuck for good: `enroll` is refused there and every spend needs a key. | Fixed by finding 3: an unenrolled vault accepts no deposit at any level. Forced transfers (`selfdestruct`) to an unenrolled vault at level 2 remain unrecoverable; nobody can be tricked into one through the vault or factory. | `test_unenrolledVaultAtLevel2TakesNothing` |
| 9 | Medium | A signed post-quantum authorisation could not be cancelled and its deadline had no upper limit. | Fixed: a deadline more than 7 days ahead reverts with `DeadlineTooFar`, and `cancelPQ` voids the outstanding nonce with a post-quantum signature. Until then anyone may submit a signed authorisation; that is by design. | `test_deadlineTooFarRefused`, `test_cancelVoidsOutstandingAuthorisation` |
| 10 | Info | One ML-DSA-87 key was enrolled in several vaults during testing. | The proof script now makes one key per vault. Superseded testnet vaults from earlier deployments still exist and hold test QOR; they are not part of this release. | |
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

`forge test`: 122 tests in 9 suites, including fuzz tests and invariants.
Foundry cannot run the real precompile, so the unit tests use a stand-in; the real one is exercised
by `npx tsx scripts/check-precompile.ts` (prints PASS or FAIL against Diana) and by the 23 testnet transactions in [`PROOF.md`](PROOF.md); the treasury's are in [`TREASURY_PROOF.md`](TREASURY_PROOF.md).
