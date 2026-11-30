# Tripwire

**A team treasury on QoreChain that a stolen key can't empty.**

Your everyday wallet key pays bills up to a daily limit. Anything bigger, and every change of
control, needs a second, quantum-safe key (ML-DSA-87), which the contract checks on chain with
QoreChain's `pqcVerify` precompile. If the everyday key is stolen, the thief gets the limit, not the
treasury.

- **Live site:** https://tripwire-rosy.vercel.app
- **Rob this treasury:** https://tripwire-rosy.vercel.app/#rob — a real testnet treasury whose
  everyday key is published. Try to drain it; the page counts every attempt the contract refuses.
- Entry for [Build Before Q-Day](https://build.qorechain.io), Post-Quantum dApp track. Testnet only.

## How it works

| | In plain words | Under the hood |
|---|---|---|
| 1. Everyday key | Pays bills, up to a limit per coin per day (or any period you pick). | secp256k1 owner key; a cap per asset per period; `spend()` reverts with `OverCap` above it. |
| 2. Quantum-safe key | Needed for anything bigger: large payments, new limits, a new owner, new keys, calls to other apps. | ML-DSA-87 (FIPS 204) signatures verified by the `pqcVerify` precompile (`0x…0a01`); M of N keys, threshold up to 16 signers. |
| 3. Freeze button | The owner or a named guardian stops the everyday key at once; only the quantum-safe key lifts it. | `freeze()` / `unfreezePQ()`; `scripts/watch.ts` alerts on Telegram and can freeze as the guardian. |
| The tripwire | If anyone proves on chain that today's wallet keys are broken, every Tripwire treasury's everyday key stops by itself. | `CanaryRegistry` watches a secp256k1 key nobody holds; a valid signature from it moves `level()` to 2 and the everyday cap to zero. Levels only go up; no admin, no oracle, no upgrade. |

## Worst case, in numbers

| If this happens | The most you lose |
|---|---|
| The everyday key is stolen and nobody notices | 2 × the daily limit in the first day, then 1 limit a day, until you move the rest with the quantum-safe key. Over n periods, at most (n+1) limits. [Test](test/BoundedLoss.t.sol). |
| You notice and press freeze | Nothing more. `freeze()` needs no quantum-safe key. |
| The thief tries to change the owner, a limit or the keys | Nothing. Each needs ML-DSA-87 signatures (`TooFewSignatures` without them). |
| A public proof that secp256k1 is broken lands on chain | Nothing from the everyday key: its limit is zero. |
| You lose every quantum-safe key | Everything above the limit can never move again. Keep a second key (1 of 2) as a backup. There is no admin and no recovery path, on purpose. |

A balance smaller than the limit can be lost entirely. **Tripwire does not detect a quiet theft;
it bounds it.**

## Rob this treasury

The demo treasury `0xDA38F467Ac9d452E10E09536f819d56c9acc1abd` holds faucet QOR with a 0.1 QOR per
day limit. Its everyday (owner) key is published on the page and in
[`deployments/drain-demo.json`](deployments/drain-demo.json). Every spend from the page goes to the
burn address. The contract, not the page, is what is under test: the key's EVM window admits only
this treasury, the cap limits the everyday key, and owner or limit changes need ML-DSA-87. The page
counts the key's reverted transactions from QoreChain's public `tx_search` index. Recorded refusals:
`OverCap` (EVM `0x484c8ae8…5b59`, block 11001715) and `TooFewSignatures` (EVM `0xb78c8f1e…66c1`,
block 11001719). Setup, proofs and maintenance: [docs/ROB_DEMO.md](docs/ROB_DEMO.md).

## QoreChain features used

| Feature | Where |
|---|---|
| `pqcVerify` precompile (ML-DSA-87 inside the contract) | `src/TripwireTreasury.sol`, `src/TripwireVault.sol`; checked live by `scripts/check-precompile.ts` |
| PQC key registration with proof of possession | `scripts/window.ts register` |
| Hybrid ML-DSA-87 native transactions | `scripts/window.ts`, `scripts/drain-demo.ts` (`@qorechain/sdk`) |
| EVM windows, scoped to listed contracts | `QORE_WINDOW_TARGETS` in `scripts/window.ts`; record in [`deployments/window-scope.json`](deployments/window-scope.json) |
| QoreX wallet (EIP-6963, `window.qorex.evm`) | `web/src/main.ts`, `web/src/treasury-own.ts`; walks in [docs/TREASURY_APP_RUN.md](docs/TREASURY_APP_RUN.md) |
| `@qorechain/sdk`, `@qorechain/evm`, `@qorechain/pqc` | `package.json`, `web/package.json` |

## The two receipts that matter

Both are real level-2 transactions in the proof sandbox. **Explorer note: click Testnet at the
top; the explorer opens on Mainnet.** EVM hashes below are for RPC / `cast receipt`; explorer
links use the corresponding native transaction hash.

- **B10: refused, receipt status 0.** Ordinary key tries 0.001 QOR at level 2;
  `OverCap(1000000000000000, 0)`.
  [Explorer · select Testnet](https://explore.qore.network/tx/3E738317617608A452C8BB6E38F0EAAF9363454B7F51FB5EF61ED513F000A16C).
  EVM hash: `0xdaee06f4e59934b45875973da924dfd2556a3c9f00fd88a96a21f88be09adf95`.
- **B11: accepted, status 1.** 1.5 QOR released at level 2 with ML-DSA-87 (`pqcVerify`).
  [Explorer · select Testnet](https://explore.qore.network/tx/862AB59D3C6974877427CC2871936956A804DBE64445A742FD716E8A98C30C07).
  EVM hash: `0x14cf6d1cac51d27e1976acb23b19aca633cd97e340243b569c70d16782c9ec8f`.

```sh
cast receipt 0xdaee06f4e59934b45875973da924dfd2556a3c9f00fd88a96a21f88be09adf95 --rpc-url https://evm-testnet.qore.host
cast receipt 0x14cf6d1cac51d27e1976acb23b19aca633cd97e340243b569c70d16782c9ec8f --rpc-url https://evm-testnet.qore.host
```

## What is new next to Qanary

| | Tripwire | [Qanary](https://github.com/RaYYeR220/qanary#readme) |
|---|---|---|
| Chain and verifier | QoreChain's native `pqcVerify` precompile; ML-DSA-87, the strongest ML-DSA level | Arbitrum One and ApeChain; ML-DSA-44/65 and Falcon-512 with Stylus or Solidity verifier contracts |
| Lowest rung | A 40-bit drill curve your browser breaks in about a second; sandbox registries only | secp160r1 (160-bit) |
| Scope | One vault for native QOR with one owner key; smaller on purpose | Broader: ERC-7579 account modules, Safe owner module, per-asset caps, passkeys |

What is new here is the chain's own verifier at ML-DSA-87, and an alarm anyone can rehearse end
to end with real transactions in a sandbox where they hold the rung-2 key. Qanary did the
canary-vault idea first.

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
- Below the cap, the ordinary key is trusted. For the live 1 QOR/day vault, a quiet forged key
  can take at most 2 QOR in any 24 hours, then 1 QOR per day; at level 2 it can take 0.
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

## The treasury

`TripwireVault` holds native QOR for one owner. `TripwireTreasury` is a second contract for a
team's funds, with the same rule (an everyday key bounded by a limit, ML-DSA-87 for everything
else) and what a treasury needs on top:

- native QOR and ERC-20 tokens, with a separate everyday-key limit for each asset;
- calls to other contracts (approve, stake, swap), only with a post-quantum signature;
- limits, owner and guardian changed with a post-quantum signature;
- a freeze the owner or a named guardian can set at once, lifted only by the post-quantum keys;
- M of N post-quantum keys, and a second key as a backup;
- the first key bound at creation, with its signature covering every setting.

`TripwireTreasuryFactory` creates treasuries and rehearsal registries. It accepts a production
treasury only on the canonical registry and a rehearsal only on a registry it made itself, by
comparing addresses; its constructor checks the registry's `isCanonical()` once at deployment. `scripts/watch.ts` reads
a treasury's events, delivers alerts to Telegram, a webhook or GitHub issues, and can freeze as the
guardian. It also runs a **probe alarm**: a refused transaction emits no event, so a thief testing a
stolen everyday key is invisible to an event watcher. The watcher reads the everyday key's
transactions from QoreChain's `tx_search` index (`scripts/probe.ts`) and raises every one the
treasury refused as urgent, which also triggers the guardian freeze. Run against the Rob demo on
30 Nov it reported each refused attempt with its receipt. It is a script, not a hosted service: it runs on a machine someone keeps up, or every
30 minutes as a GitHub Action (`.github/workflows/watch.yml`, alerts only).

| | Diana address |
|---|---|
| TripwireTreasury | `0x8526b5e38e2118a62bbaeb49043c4357f7845c4a` |
| TripwireTreasuryFactory | `0xadd0cbe91e1b1f866fa8e476ec53da9325b657c0` |

[docs/TREASURY_PROOF.md](docs/TREASURY_PROOF.md) records 58 transactions: 33 on the treasury above, 19 on a
rehearsal treasury showing a watcher-driven guardian freeze and the alarm levels (made with a
first factory, `0xc0e3aa7730f4c92b567aae382c78d6ab772cb065`, that had no registry check and is
superseded: do not use it or trust its `TreasuryCreated` events), and 6
showing what the current factory accepts and refuses. Not covered: no recovery if every post-quantum key is lost, the period is fixed at
creation, and the token and staking contracts in the record are test stand-ins. The treasury had
an independent attack review during development and no formal audit.

The web app creates a treasury and operates it: QOR and tokens with a limit each, more post-quantum
keys with a threshold, replacing a lost key, replacing the owner from any account, and calls to
other contracts approved by the post-quantum keys.
[docs/TREASURY_APP_RUN.md](docs/TREASURY_APP_RUN.md) lists 16 transactions sent from the page and 6 refusals it
stopped before sending, with a stand-in wallet, a stand-in token and a stand-in staking contract.
The same file records two walks of the page with the real QoreX extension, 28 accepted transactions in all,
as an independent tester reported them.
The page signs only with keys loaded into one browser.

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
forge test                       # 126 tests in 9 suites: unit, fuzz, invariants, attack replays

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

**A window limited to the treasury contracts.** A deploy creates contracts, so its window cannot be
narrowed to a target. Everything after it can: `QORE_WINDOW_TARGETS=0x…,0x…` opens a window that
admits only transactions sent to those addresses. Run on Diana by `scripts/window-scope.ts`
(record: [`deployments/window-scope.json`](deployments/window-scope.json)):

| Step | Result |
|---|---|
| Window opened for 3 transactions, targets `TripwireTreasury` and `TripwireTreasuryFactory` only | native tx `843F0C79B12586D0E8D0CE64E041A41DBC6B9283577AFD914D9558C11C7CD6CF` |
| 0.001 QOR sent to the treasury `0x8526…5c4a` | accepted: `0x46896f2f4c8eef972564cba35d8fad2efdd305e58e0c5a4a99794e7511315ee2`, block 11000793, status 1 |
| A transaction from the same account to an address not on the list | refused before inclusion: "the window does not list 0x326d…aE50 as an allowed recipient" |

The limit is on where the sending account's transactions may go. It does not limit what the treasury
then pays out or which contracts the treasury itself calls; the treasury's limits and `pqcVerify`
checks do that.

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

See [What is new next to Qanary](#what-is-new-next-to-qanary) above for the specific differences;
the canary-vault idea and graded response are prior work, not Tripwire's invention.

## License and AI use

[Apache-2.0](LICENSE). Built with AI assistance; see [AI_USAGE.md](AI_USAGE.md).
