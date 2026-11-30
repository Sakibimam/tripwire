# Rob this treasury

## What it is

This is an owner-funded capture-the-flag demo on QoreChain Diana (chain ID 9800), using faucet
QOR with no market or bridge. The published secp256k1 key is intentionally compromised. It is the
everyday owner key for the demo treasury, not a key to any other account or production funds.

The page at `#rob` signs real EVM transactions with that published key and always sends a successful
spend to `0x000000000000000000000000000000000000dEaD`. The contract accepts ordinary spends only
within its 0.1 QOR per 86,400-second period limit. Changing the owner or cap requires a separate
ML-DSA-87 authorization checked through QoreChain's `pqcVerify`; a direct transfer from the demo
account is outside its target-scoped EVM window. A visitor can also freeze the treasury; only a
post-quantum authorization can unfreeze it, which the maintenance workflow submits.

The page constrains its own spend destination, but the published key is public and can be used with
other tools. The treasury contract—not the web page—is the security boundary under test. The window
allows calls only to this treasury, and the cap limits ordinary-key spending. This is a testnet
demonstration, not theft detection or a production custody setup.

Live page: https://tripwire-rosy.vercel.app/#rob

## Setup and recorded proofs

The committed deployment record is [`deployments/drain-demo.json`](../deployments/drain-demo.json).
It contains the public demo key, addresses, setup transaction hashes, the classical-only native
send safety result, window settings and proof outcomes.

| Setup step | Outcome | Transaction hash |
|---|---|---|---|
| Deployer funds demo account with 0.5 QOR | Accepted | Native `C1B40E20C494B555DBC99C59A8626D56AD226A10BB737AC6E4AB338C10C2D589` |
| Register demo account's PQ key | Accepted | Native `475CC8A600CFFAEA49622A3FCE964D1F32E5B797B7059D830134B161DCF8866A` |
| Classical-only 0.01 QOR native send to deployer | Refused before inclusion (code 20: hybrid PQC signature required) | No transaction hash |
| Deployer funds demo account for factory creation (2.7 QOR) | Accepted | Native `8FF5F3A904839B0A993EECC1103745769F29AA7C1682625AC579BDBE037C5E41` |
| Demo account opens factory-only window | Accepted | Native `9B253683FB87D2667ECE97DCFAD2B47C0DD52E8D0742241FCEAC14C8C646D257` |
| Create production treasury and deposit 2 QOR | Accepted; owner is demo account | EVM `0xd22f43eebd6a6372b8196a30a50a148ad7ad4a742bf80eb540b962b0bb2e1923`; native `9FDC9D78929DA682771D0FE2FA7A9403C648E08DB79FBCCD4B90DE2D1CC5E4A5` |
| Demo account opens treasury-only window for guardian setup | Accepted | Native `CABC0356B3AF0F43C628E1AF7AC9D7A7FD370D1108CDB75A22714197EE95E4FE` |
| Set deployer as guardian with treasury PQ key | Accepted | EVM `0xc597149d0d84b864e7f47e7c1520bbe69483ac7e9a1defbc4645ec0a98e6a39c`; native `FDB221EC2D3B84DD2531598F2AC77CE075970E8AC97F1397BCB11CBBC51EF7D0` |
| Deployer funds demo account with 9.5 QOR | Accepted | Native `E2D6C63C115129DE39F38A25E512084BF2115E3F8E1AC4F80C43516332FB3940` |
| Open final treasury-only window | Accepted; 17,280 blocks, 200 txs, 300,000 uqor | Native `21AC444556475521D6CF4743F9C266A519396F59DB1F401C73242B2C8AF2CBDB` |
| Unused one-transaction factory window opened on deployer during the first setup attempt | Accepted; no factory transaction followed | Native `E82D8736885F2D63D4FBA68F446D2FA9847FE5CDFE0496C73E9E3B3220E96A3B` |

| Proof attempt | Outcome | EVM hash, block and native transaction |
|---|---|---|
| Spend 0.05 QOR to the burn address | Accepted | EVM `0xc74e13484bbdd0c77bf211bd965a4640d4f4b41773b99c2c68e1087f8fe250c5`, block 11001711; native `6E4D9A19B808B5327771B2F60620B582CD6813E5D6642CE06B914A0A22C1A3B2` |
| Spend 1 QOR | Reverted on chain: `OverCap(1000000000000000000, 50000000000000000)` | EVM `0x484c8ae86e1598bbb5a4385ba1543bbe42d8112412d99fc68beb2ae946d85b59`, block 11001715; native `A4AB427F426B330432ECC51C93BDF8B4070903112F777F0EC08BD09C8CBC9BDC` |
| Set owner with empty authorization | Reverted on chain: `TooFewSignatures` | EVM `0xb78c8f1e5dd985668cfaa090678ed567d7419358f1b39ea68d1922b6f13766c1`, block 11001719; native `B34B5E22F81C4471A1EB49205CAAB76538FBA7724A9C1A5E7FF1FD51DB3E68F2` |
| Direct 0.01 QOR transfer from demo account to deployer | Refused before inclusion: EVM window target was not allowed | No transaction hash |

The deployment JSON also retains an initial failed dry-run result (`BadPqSignature`): the factory
makes its caller the owner, so the first attempt had the deployer call it while the signed digest
named the demo account. No factory EVM transaction was sent by that attempt. The corrected setup
creates from the demo account after the deployer sends it 2.7 QOR; it then deposits 2 QOR from those
funds. The three deployer-to-demo transfers total 12.7 QOR, before transaction fees.

The deployment record stores EVM hashes, blocks and decoded reasons where available. Native hashes
are included when the chain indexer returns them. The explorer indexes native transactions; choose
**Testnet** in the explorer.

## Browser check and maintenance recovery

The built page was exercised headlessly against Diana. Its direct-transfer attempt showed the node
message `Missing or invalid parameters.` and had no transaction hash; the setup proof above records
the explicit target-scoped refusal for the same kind of transfer.

| Page or maintenance action | Outcome | Transaction |
|---|---|---|
| Take 0.05 QOR to the burn address | Accepted in block 11001824 | EVM `0x79958fbd11fdb53fcc05aeffde66701254e1bcf1de0c1567701a354669497177` |
| Take everything (1.9 QOR) | Reverted on chain: `OverCap: 1.9 QOR requested, 0 QOR remaining`, block 11001826 | EVM `0xfe42b472e0dc5fea1a4d597e4155b60148e1a4f31cba35698f16641d04df2c72` |
| Send 0.01 QOR from the demo account to the burn address | Refused before inclusion; no transaction hash | None |
| Freeze the treasury | Accepted in block 11001828 | EVM `0xd54fed6501427ce9044e0bfb430bb5ae8b3a0f5a295ffbe21163bd5b3f8f26d2` |
| Run `maintain` after freeze | PQ-authorized unfreeze accepted in block 11001844 | EVM `0xfa12684810021fffbf4d185e49f81bd4865928274c17f3b521ca004828e44070`; native `7CD9DCCBE4CB38AE7105BB27FD9BC56F1BB0692683E8A3364E0B99858E10DD59` |

Both accepted 0.05 QOR spends sent a total of 0.1 QOR to the burn address. The treasury then held
1.9 QOR with no remaining allowance in the current period. These figures exclude gas. After the
unfreeze, maintenance reported balance 1.9 QOR, spent today 0.1 QOR, frozen no, level 0, and
0.1 QOR cap / 0 QOR remaining; it reused the existing window with 17,139 blocks left.

## Visitor abilities and limits

- **Take X QOR** spends the chosen amount to the fixed burn address. It defaults to 0.05 QOR.
- **Take everything** requests the treasury's full current balance; it should exceed the remaining
  allowance and revert with `OverCap`.
- **Make myself the owner** and **Raise the limit** submit empty ML-DSA-87 authorization and should
  revert.
- **Send this account's own QOR elsewhere** attempts a plain account transfer to the burn address;
  it is refused before inclusion because the EVM window is scoped to the treasury.
- **Freeze it** succeeds for the everyday owner key. A frozen treasury cannot spend even within
  the cap. Only the post-quantum key can lift the freeze. Maintenance is scheduled three times an
  hour (GitHub runs schedules late or skips them under load) and unfreezes on its next run if the
  scoped window has enough value. If the attempt budget is
  exhausted, maintenance waits until the one-hour window-reopen cooldown allows a fresh window. A
  determined griefer can keep it frozen for most of an hour at a time.

The first window (recorded above) allowed 200 transactions and 300,000 uqor; 13 visitor attempts
used it up on 2026-11-30, so the record now asks maintenance for 1,000 transactions and 5,000,000
uqor (5 QOR) per window, about 300 page attempts. The window is limited to 17,280 blocks (about seven
hours) and that value budget of value plus maximum gas charges. The demo account pays only the gas
actually used, about 0.0075 QOR per refused attempt. At 150,000 gas and 110 gwei, one zero-value attempt costs
about 0.0165 QOR of that budget; the 0.05 QOR spend also counts its transferred value. As a result,
the value budget—not the nominal 200-transaction limit—usually caps the number of attempts. When
the window expires or its usable budget is spent, the page says maintenance can reopen an exhausted
window after the hourly cooldown. Missing or expired windows, or ones with fewer than 2,000 blocks
remaining, are reopened unconditionally. Otherwise, maintenance reopens an exhausted window when
its transaction counter reaches zero or its remaining value falls below the cost of one page
transaction (16,500 uQOR). Reopening due to exhaustion is deferred while more than 14,820 blocks
remain (2,460 blocks, about an hour, since the last opening). If frozen, maintenance also waits for
enough value to cover the 800,000-gas unfreeze transaction (88,000 uQOR). This limits replenishment
to at most one window budget (now 5 QOR) per hour; window value includes transaction values and maximum
gas charges.

This bounds ordinary-key loss; it does not detect a compromise. The test uses faucet QOR only.

## Maintenance

The GitHub Actions workflow [`.github/workflows/drain-demo.yml`](../.github/workflows/drain-demo.yml)
is scheduled at minutes 7, 27 and 47 of each hour and runs on manual dispatch. GitHub runs
schedules late or skips them under load, so a run can trail the schedule by hours; the larger
window budget is what keeps the demo usable between runs. It needs these repository secrets:

- `DEMO_PQC_RECOVERY_CODE`: the demo account's native ML-DSA-87 recovery code.
- `DEMO_TREASURY_PQ_KEY`: JSON with `publicKey` and `secretKey` hex fields for the treasury's
  ML-DSA-87 key.

The local setup secrets file at `~/.tripwire-secrets/drain-demo.json` has mode 0600 and contains
these values plus the intentionally public EVM private key. Never commit this secrets file. The
deployment JSON intentionally publishes only the everyday EVM key and its public addresses.

`maintain` reads the public EVM key from the deployment record and the two secrets from its
environment. It opens a treasury-only EVM window when the current one is missing, expired, under
2,000 blocks from expiry, or exhausted (zero transactions or less than one page transaction's gas
budget remaining). Exhaustion-triggered reopens are limited to once per hour by waiting until at
least 2,460 blocks have passed since the current window opened. A frozen treasury is unfreezed with
the enrolled PQ key once the window can cover that transaction. It prints one status line, warns
when the demo account's EVM balance is below 2 QOR, and never prints key material. Missing GitHub
secrets make the workflow skip with a notice.

## Re-running setup

Use a Diana-funded deployer configured with `PRIVATE_KEY` and `QORE_PQC_RECOVERY_CODE` in
`~/.tripwire-secrets/deployer.env`:

```sh
set -a
. ~/.tripwire-secrets/deployer.env
set +a
npx tsx scripts/drain-demo.ts setup
```

Setup creates or reuses `~/.tripwire-secrets/drain-demo.json`, sends 0.5 QOR before checking that a
classical-only native send is refused, and stops immediately if the check is accepted. Only after
that safety check does it fund and create the production treasury from the demo account, deposit
2 QOR, send 9.5 QOR for gas, open the scoped EVM window and run the proofs. Setup records progress
in the deployment JSON so it can resume after an interrupted step. Review all recorded results
before changing or re-running a completed deployment.

For a local maintenance run, export the two values from the protected secrets file without printing
them, then run:

```sh
npx tsx scripts/drain-demo.ts maintain
```
