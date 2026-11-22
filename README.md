# Tripwire

A post-quantum treasury vault on QoreChain. It watches two public keys that nobody holds. When
someone proves on chain that they broke one, the vault's ordinary (secp256k1) key can spend less,
then nothing, and only an ML-DSA-87 signature checked by QoreChain's native `pqcVerify` precompile
still moves funds.

Entry for [Build Before Q-Day](https://build.qorechain.io), Post-Quantum dApp track.

| Alarm level | What was proven on chain | Ordinary key may spend | ML-DSA-87 key may spend |
|---|---|---|---|
| 0, normal | nothing | up to the cap per period | anything |
| 1, drill broken (sandbox registries only) | the private key of a 40-bit drill curve | up to a smaller cap | anything |
| 2, secp256k1 broken | a signature from the secp256k1 key nobody holds | nothing | anything |

Levels only go up. There is no admin, no oracle and no upgrade path.

- A vault is created empty and refuses deposits until its ML-DSA-87 key is enrolled; the first
  deposit can ride with `enroll`. No vault holds funds without a post-quantum key bound to it.
- A post-quantum authorisation is valid for at most 7 days and can be cancelled with a
  post-quantum signature (`cancelPQ`).
- The canonical registry has no drill rung: the drill key is public, so it must never change a
  real vault's cap. Only sandbox registries from the factory have rung 1.

## What it does not do

- It does not detect an attacker who breaks secp256k1 and stays silent. It reacts to a break that
  somebody demonstrates on this registry, and that is all it can do.
- It is not a guarantee of early warning. A real attacker may go for funded keys before the canary.
- Below the cap, the ordinary key is trusted. The cap is the most a forged ordinary key can take
  per period before the alarm (up to twice the cap across a period boundary).
- Rung 1 is a drill, and only in sandboxes. A 40-bit curve falls to a laptop in a second and says
  nothing about quantum computers; it exists so the whole alarm path can be rehearsed for real.
- A signed post-quantum authorisation can be submitted by anyone until it expires or is cancelled.
- It has had no human audit. Testnet only.

## Contracts

| Contract | Role |
|---|---|
| [`CanaryRegistry`](src/CanaryRegistry.sol) | The two canary keys and the public `level()`. Both keys are derived from published phrases, and `verifyDerivation()` recomputes that on chain. |
| [`TripwireVault`](src/TripwireVault.sol) | The treasury: capped ordinary-key spending, uncapped spending and all changes of control by ML-DSA-87 signature. |
| [`TripwireFactory`](src/TripwireFactory.sol) | Creates vaults, and sandboxes (a private registry whose rung-2 key the creator holds) so anyone can rehearse every level. |
| [`CanaryPausedBridge`](src/examples/CanaryPausedBridge.sol) | A second, unrelated contract reading the same registry: it pauses operator releases at level 2 and always lets depositors withdraw. |

## Live on the Diana testnet (chain 9800)

| Contract | Address |
|---|---|
| CanaryRegistry | [`0xB447BC409490Abc64cbAC98821848640DBb334Fa`](https://explore.qore.network/address/0xB447BC409490Abc64cbAC98821848640DBb334Fa) |
| TripwireFactory | [`0xa7BBF73C25f02374978B1F2299CD52A6d69E7770`](https://explore.qore.network/address/0xa7BBF73C25f02374978B1F2299CD52A6d69E7770) |
| TripwireVault | [`0x336877C1eF790478E4FA30a1a2bAE4233d06bC6d`](https://explore.qore.network/address/0x336877C1eF790478E4FA30a1a2bAE4233d06bC6d) |
| CanaryPausedBridge | [`0x7a95a9c3c14675D9026FB6705abfD5e4E1fFcAf1`](https://explore.qore.network/address/0x7a95a9c3c14675D9026FB6705abfD5e4E1fFcAf1) |

**[docs/PROOF.md](docs/PROOF.md)** lists 23 real transactions, 11 accepted and 12 refused, each with
an explorer link: a deposit before enrollment refused, the public drill key refused by the canonical
registry, a post-quantum spend above the cap, a replay, an attacker's key and a forged signature each
refused, a cancelled authorisation refused, the drill break tightening a sandbox's cap, and at level 2 the ordinary key refused
while the post-quantum spend goes through. Deploy transactions are in
[`deployments/diana.json`](deployments/diana.json).

**[docs/WALLET_RUN.md](docs/WALLET_RUN.md)** lists the same ladder walked by hand in the web app with
the QoreX wallet: seven transactions, the level-1 over-cap spend refused.

| Network fact | Value |
|---|---|
| EVM RPC | `https://evm-testnet.qore.host` |
| Explorer | `https://explore.qore.network` |
| Faucet | `https://dashboard.qorechain.io/faucet` |
| `pqcVerify` precompile | `0x0000000000000000000000000000000000000a01` |
| ML-DSA-87 sizes | public key 2,592 bytes, signature 4,627 bytes |

## Run it

Needs [Foundry](https://getfoundry.sh), Node 20+ and pnpm.

```sh
git clone --recurse-submodules https://github.com/Sakibimam/tripwire && cd tripwire
forge test                       # 62 tests: unit, fuzz, invariants

cd web && npm install && npm run dev    # the web app, reading the live contracts
```

The web app works without a wallet: it shows the live vault, asks the deployed contracts whether
a spend or a forged post-quantum signature would be accepted, and breaks the drill curve in your
browser. With a wallet on Diana it creates your own sandbox and walks every level with real
transactions.

### Deploy your own

On QoreChain every EVM transaction needs the sender to have a registered ML-DSA-87 key and a live
*EVM window* (a scoped, time-limited authorisation opened with a hybrid signature). The window
authorises the sender; it is not what protects the vault. The vault's own `pqcVerify` check is.

```sh
pnpm install
export PRIVATE_KEY=0x...  QORE_PQC_RECOVERY_CODE=...   # or QORE_MNEMONIC; never commit these
npx tsx scripts/window.ts register                      # once per account
QORE_WINDOW_TXS=40 QORE_WINDOW_BLOCKS=2400 QORE_WINDOW_MAX_UQOR=40000000 npx tsx scripts/window.ts open
forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast --slow
# put the four addresses in deployments/diana.json, then:
npx tsx scripts/proof.ts                                # reruns the whole proof and rewrites docs/PROOF.md
```

`npx tsx scripts/check-precompile.ts` asks the live `pqcVerify` precompile to accept one valid ML-DSA-87
signature and refuse five bad ones, and prints PASS or FAIL (the Foundry tests use a stand-in for it).
`python3 tools/gen_drill_curve.py` re-derives the drill curve and its key from the phrase.

## Security

[docs/AUDIT.md](docs/AUDIT.md) has the review, the findings and the test for each. The two-stage
QCAI audit has not been run yet (each run costs 150 QOR on the dashboard); its reports will go in
`docs/audit/`.

Threat model in short: the attacker can forge any secp256k1 signature, including the owner's, and
can read every pending transaction. They cannot forge ML-DSA-87. Tripwire bounds what that
attacker takes before a public break (the cap), takes the ordinary key out of the loop after one
(level 2), and keeps changes of owner and key behind ML-DSA-87 at all times.

## Prior work

The canary idea is not ours. Tripwire builds on:

- [Building quantum canaries and trip-wires with smart contracts](https://blog.randomoracle.io/2026/06/15/building-quantum-canaries-and-trip-wires-with-smart-contracts/), the Random Oracle article the name nods to.
- [Qanary](https://github.com/RaYYeR220/qanary) and [QuantumCanary](https://github.com/identity-md-launches/launch-1213-src-quantumcanary-sol), earlier on-chain canary contracts.
- [QCAP](https://delvingbitcoin.org/t/qcap-a-bitcoin-native-quantum-canary-alert/2498), a Bitcoin-native canary proposal.
- QoreChain's [workshop vault](https://github.com/qorechain/build-before-qday/tree/main/workshop-2), whose `pqcVerify` and EVM-window patterns `scripts/window.ts` follows.

What is new here: a treasury that acts on the canary by itself with a graded response, a
post-quantum path that stays open at every level, a drill rung that makes the alarm testable, and
a second contract reading the same registry.

## License and AI use

[Apache-2.0](LICENSE). Built with AI assistance; see [AI_USAGE.md](AI_USAGE.md).
