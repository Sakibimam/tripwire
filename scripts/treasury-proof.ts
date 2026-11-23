/**
 * treasury-proof.ts - deploys TripwireTreasury to the Diana testnet and runs what it is for with
 * real transactions: per-asset caps for the ordinary key, post-quantum spends and contract
 * calls, freeze on demand, and shared approval between two ML-DSA-87 keys.
 *
 * Writes deployments/treasury.json, deployments/treasury-proof.json and docs/TREASURY_PROOF.md.
 * It does not touch the TripwireVault deployment or its proof (deployments/diana.json,
 * deployments/proof.json, docs/PROOF.md).
 *
 * The token and the staking contract are the test stand-ins from test/TripwireTreasury.t.sol,
 * deployed here only so the treasury has a token to hold and a contract to call.
 * Refusals are sent as real transactions with a fixed gas limit, so each has a failed receipt.
 * Needs a live EVM window with about 45 transactions (see scripts/window.ts).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { decodeErrorResult, encodeAbiParameters, encodeDeployData, encodeFunctionData, keccak256, parseAbi, parseEther, parseGwei, stringToBytes, toHex, type Hex } from "viem";
import { generatePqcKeypair } from "@qorechain/sdk";
import { pub, signDigest, wallet } from "./lib.js";

const AUTH = "(uint256 deadline, bytes[] pubkeys, bytes[] sigs)";
const abi = parseAbi([
  `constructor(address registry_, address owner_, uint128 capNormal_, uint128 capDrill_, uint256 period_, bool rehearsal_, bytes pqPubkey, bytes possessionSig) payable`,
  "function nonce() view returns (uint256)",
  "function level() view returns (uint8)",
  "function keyCount() view returns (uint256)",
  "function threshold() view returns (uint256)",
  "function frozen() view returns (bool)",
  "function enrollDigest(bytes32) view returns (bytes32)",
  "function spendDigest(address token, address to, uint256 amount, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function executeDigest(address target, uint256 value, bytes data, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function setCapDigest(address token, uint128 capNormal, uint128 capDrill, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function unfreezeDigest(uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function setGuardianDigest(address newGuardian, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function cancelDigest(uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function addKeyDigest(bytes32 newPqKeyHash, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function removeKeyDigest(bytes32 pqKeyHash, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function setThresholdDigest(uint256 threshold_, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function spend(address token, address to, uint256 amount)",
  `function spendPQ(address token, address to, uint256 amount, ${AUTH} auth)`,
  `function executePQ(address target, uint256 value, bytes data, ${AUTH} auth) returns (bytes)`,
  `function setCapPQ(address token, uint128 capNormal, uint128 capDrill, ${AUTH} auth)`,
  "function freeze()",
  `function unfreezePQ(${AUTH} auth)`,
  `function setGuardianPQ(address newGuardian, ${AUTH} auth)`,
  `function cancelPQ(${AUTH} auth)`,
  `function addKeyPQ(bytes newPqPubkey, bytes newKeyPossessionSig, ${AUTH} auth)`,
  `function removeKeyPQ(bytes32 pqKeyHash, ${AUTH} auth)`,
  `function setThresholdPQ(uint256 threshold_, ${AUTH} auth)`,
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function stake(uint256 amount) payable",
  "function balanceOf(address) view returns (uint256)",
  "function staked(address) view returns (uint256)",
  "error NotOwner()",
  "error NotOwnerOrGuardian()",
  "error OwnerKeyFrozen()",
  "error Expired()",
  "error DeadlineTooFar()",
  "error WrongPqKey()",
  "error TooFewSignatures()",
  "error KeysNotAscending()",
  "error KeyAlreadyEnrolled()",
  "error BadThreshold()",
  "error BadPqSignature()",
  "error OverCap(uint256 requested, uint256 remaining)",
  "error TransferFailed()",
  "error CallFailed(bytes returnData)",
  "error SelfCall()",
]);

const CHAIN = 9800n;
const NATIVE: Hex = "0x0000000000000000000000000000000000000000";
const NATIVE_RPC = "https://rpc-testnet.qore.host";
const FEE = parseGwei("150");
const dep = JSON.parse(readFileSync("deployments/diana.json", "utf8"));
const registry: Hex = dep.CanaryRegistry.address;
const w = wallet();
const me = w.account.address;
const sink: Hex = "0x000000000000000000000000000000000000dEaD";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 3600);

type PqKey = { publicKey: Uint8Array; secretKey: Uint8Array };
// The treasury's keys are kept outside the repository between runs.
function storedKey(name: string): PqKey {
  const f = `${homedir()}/.tripwire-secrets/treasury-pq-${name}.json`;
  if (existsSync(f)) {
    const j = JSON.parse(readFileSync(f, "utf8"));
    return { publicKey: Buffer.from(j.publicKey, "hex"), secretKey: Buffer.from(j.secretKey, "hex") };
  }
  const k = generatePqcKeypair();
  mkdirSync(`${homedir()}/.tripwire-secrets`, { recursive: true, mode: 0o700 });
  writeFileSync(f, JSON.stringify({ publicKey: Buffer.from(k.publicKey).toString("hex"), secretKey: Buffer.from(k.secretKey).toString("hex") }), { mode: 0o600 });
  return k;
}
const artifact = (path: string): Hex => JSON.parse(readFileSync(path, "utf8")).bytecode.object;

type Step = { what: string; expect: string; status: string; reason?: string; tx: Hex; nativeTx?: string };
const steps: Step[] = [];
const out: any = { chainId: 9800, network: "qorechain-diana", account: me, registry };
const save = () => writeFileSync("deployments/treasury-proof.json", JSON.stringify({ ...out, steps }, null, 2) + "\n");

async function deploy(name: string, data: Hex, value = 0n, gas = 3_000_000n): Promise<Hex> {
  const hash = await w.sendTransaction({ data, value, gas, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success" || !rc.contractAddress) throw new Error(`${name} deployment failed: ${hash}`);
  console.log(`deployed ${name} at ${rc.contractAddress} (${hash}, gas ${rc.gasUsed})`);
  out[name] = { address: rc.contractAddress, deployTx: hash };
  save();
  await sleep(2500);
  return rc.contractAddress;
}

async function send(what: string, expect: "success" | "refused", to: Hex, data: Hex, value = 0n) {
  let reason: string | undefined;
  let simulated: "success" | "refused" = "success";
  try {
    await pub.call({ account: me, to, data, value });
  } catch (e: any) {
    simulated = "refused";
    const raw = e?.walk?.((x: any) => x?.data)?.data;
    try {
      const d = decodeErrorResult({ abi, data: typeof raw === "string" ? raw : raw?.data });
      reason = d.errorName + (d.args?.length ? `(${d.args.join(", ")})` : "");
    } catch {
      reason = e?.shortMessage ?? String(e);
    }
  }
  // Nothing is sent when the dry run disagrees with what the step is meant to show.
  if (simulated !== expect) throw new Error(`"${what}": expected ${expect}, dry run says ${simulated}${reason ? " (" + reason + ")" : ""}`);
  const hash = await w.sendTransaction({ to, data, value, gas: 3_000_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const status = rc.status === "success" ? "success" : "refused";
  console.log(`${status === expect ? "ok  " : "BAD "} ${what}: ${status}${reason ? " (" + reason + ")" : ""} ${hash} gas ${rc.gasUsed}`);
  if (status !== expect) throw new Error(`expected ${expect}`);
  steps.push({ what, expect, status, reason, tx: hash });
  save();
  await sleep(2500);
  return rc;
}

const call = (functionName: any, args: any[] = []) => encodeFunctionData({ abi, functionName, args } as any);
const read = (address: Hex, functionName: any, args: any[] = []) => pub.readContract({ address, abi, functionName, args } as any) as Promise<any>;
const hashOf = (k: PqKey) => keccak256(toHex(k.publicKey));
/** An authorisation signed by `keys`, in the ascending key-hash order the treasury requires. */
function auth(keys: PqKey[], digest: Hex, dl: bigint, sort = true) {
  const ks = sort ? [...keys].sort((a, b) => (BigInt(hashOf(a)) < BigInt(hashOf(b)) ? -1 : 1)) : keys;
  return { deadline: dl, pubkeys: ks.map((k) => toHex(k.publicKey)), sigs: ks.map((k) => signDigest(k.secretKey, digest)) };
}

// ---------------------------------------------------------------- deploy
const key1 = storedKey("1"), key2 = storedKey("2");
const CAP_NORMAL = parseEther("1"), CAP_DRILL = parseEther("0.1"), PERIOD = 86400n;

const token = await deploy("TestToken", artifact("out/TripwireTreasury.t.sol/Token.json"));
const staking = await deploy("TestStaking", encodeDeployData({ abi: parseAbi(["constructor(address t)"]), bytecode: artifact("out/TripwireTreasury.t.sol/Staking.json"), args: [token] }));

const u = { type: "uint256" } as const, a = { type: "address" } as const, b = { type: "bytes32" } as const;
const createDigest = keccak256(encodeAbiParameters([b, u, a, a, u, u, u, { type: "bool" }, b], [
  keccak256(stringToBytes("TripwireTreasuryCreate(uint256 chainId,address registry,address owner,uint256 capNormal,uint256 capDrill,uint256 period,bool rehearsal,bytes32 pqKeyHash)")),
  CHAIN, registry, me, CAP_NORMAL, CAP_DRILL, PERIOD, false, hashOf(key1),
]));
const T = await deploy("TripwireTreasury", encodeDeployData({
  abi, bytecode: artifact("out/TripwireTreasury.sol/TripwireTreasury.json"),
  args: [registry, me, CAP_NORMAL, CAP_DRILL, PERIOD, false, toHex(key1.publicKey), signDigest(key1.secretKey, createDigest)],
}), parseEther("5"), 4_500_000n);
console.log("keys enrolled:", await read(T, "keyCount"), "threshold:", await read(T, "threshold"), "level:", await read(T, "level"));

const E = (n: string) => parseEther(n);
const nonce = () => read(T, "nonce") as Promise<bigint>;

// ------------------------------------------------- caps, tokens, PQ spend
await send("Mint 1,000 test tokens to the treasury (setup)", "success", token, call("mint", [T, E("1000")]));
await send("Ordinary key spends 0.4 QOR, inside the 1 QOR daily cap", "success", T, call("spend", [NATIVE, sink, E("0.4")]));
await send("Ordinary key tries 0.7 QOR more, above what is left of the cap", "refused", T, call("spend", [NATIVE, sink, E("0.7")]));
await send("Ordinary key tries to spend 1 test token; no cap has been set for that token", "refused", T, call("spend", [token, sink, E("1")]));
{
  const dl = deadline(), n = await nonce();
  const d = await read(T, "setCapDigest", [token, E("50"), E("5"), n, dl]);
  await send("An ML-DSA-87 signature sets a cap of 50 test tokens a day for the ordinary key", "success", T, call("setCapPQ", [token, E("50"), E("5"), auth([key1], d, dl)]));
}
await send("Ordinary key spends 20 test tokens, inside the new cap", "success", T, call("spend", [token, sink, E("20")]));
await send("Ordinary key tries 40 test tokens more, above what is left of the token cap", "refused", T, call("spend", [token, sink, E("40")]));
{
  const dl = deadline(), n = await nonce();
  const d = await read(T, "spendDigest", [token, sink, E("200"), n, dl]);
  const au = auth([key1], d, dl);
  await send("200 test tokens, four times the cap, released with an ML-DSA-87 signature (pqcVerify)", "success", T, call("spendPQ", [token, sink, E("200"), au]));
  await send("Replay of that same post-quantum signature", "refused", T, call("spendPQ", [token, sink, E("200"), au]));
}
{
  const attacker = generatePqcKeypair();
  const dl = deadline(), n = await nonce();
  const d = await read(T, "spendDigest", [token, me, E("500"), n, dl]);
  await send("Attacker signs a 500 token spend with their own ML-DSA-87 key", "refused", T, call("spendPQ", [token, me, E("500"), auth([attacker], d, dl)]));
}
{
  const far = BigInt(Math.floor(Date.now() / 1000) + 365 * 86400), n = await nonce();
  const d = await read(T, "spendDigest", [NATIVE, sink, E("1"), n, far]);
  await send("A valid ML-DSA-87 authorisation dated a year ahead (the limit is 7 days)", "refused", T, call("spendPQ", [NATIVE, sink, E("1"), auth([key1], d, far)]));
  const dl = deadline();
  const leaked = auth([key1], await read(T, "spendDigest", [NATIVE, me, E("1"), n, dl]), dl);
  await send("An outstanding authorisation is cancelled with an ML-DSA-87 signature", "success", T, call("cancelPQ", [auth([key1], await read(T, "cancelDigest", [n, dl]), dl)]));
  await send("The cancelled 1 QOR authorisation is presented anyway", "refused", T, call("spendPQ", [NATIVE, me, E("1"), leaked]));
}

// ---------------------------------------------------------- contract calls
{
  const approve = call("approve", [staking, E("100")]);
  let dl = deadline(), n = await nonce();
  await send("The ordinary key alone tries to make the treasury call the token contract", "refused", T,
    call("executePQ", [token, 0n, approve, { deadline: dl, pubkeys: [], sigs: [] }]));
  await send("Post-quantum-approved call: the treasury approves the staking contract for 100 test tokens", "success", T,
    call("executePQ", [token, 0n, approve, auth([key1], await read(T, "executeDigest", [token, 0n, approve, n, dl]), dl)]));
  const stake = call("stake", [E("100")]), stakeMore = call("stake", [E("101")]);
  dl = deadline(); n = await nonce();
  const au = auth([key1], await read(T, "executeDigest", [staking, E("1"), stake, n, dl]), dl);
  await send("The signature for staking 100 tokens is presented with the call data changed to 101", "refused", T, call("executePQ", [staking, E("1"), stakeMore, au]));
  await send("Post-quantum-approved call: the treasury stakes 100 test tokens and 1 QOR in the staking contract", "success", T, call("executePQ", [staking, E("1"), stake, au]));
  console.log("staked by the treasury:", await read(staking, "staked", [T]));
  dl = deadline(); n = await nonce();
  const self = call("freeze");
  await send("A validly signed call aimed at the treasury itself", "refused", T,
    call("executePQ", [T, 0n, self, auth([key1], await read(T, "executeDigest", [T, 0n, self, n, dl]), dl)]));
}

// ------------------------------------------------------------------ freeze
await send("The owner suspects the ordinary key is stolen and freezes it", "success", T, call("freeze"));
await send("Frozen: the ordinary key tries to spend 0.01 QOR", "refused", T, call("spend", [NATIVE, sink, E("0.01")]));
{
  let dl = deadline(), n = await nonce();
  await send("Frozen: 0.5 QOR still moves with an ML-DSA-87 signature", "success", T,
    call("spendPQ", [NATIVE, sink, E("0.5"), auth([key1], await read(T, "spendDigest", [NATIVE, sink, E("0.5"), n, dl]), dl)]));
  await send("The ordinary key alone tries to lift the freeze", "refused", T, call("unfreezePQ", [{ deadline: dl, pubkeys: [], sigs: [] }]));
  dl = deadline(); n = await nonce();
  await send("An ML-DSA-87 signature lifts the freeze", "success", T, call("unfreezePQ", [auth([key1], await read(T, "unfreezeDigest", [n, dl]), dl)]));
}
await send("Unfrozen: the ordinary key spends 0.01 QOR", "success", T, call("spend", [NATIVE, sink, E("0.01")]));

// --------------------------------------------------------- shared approval
{
  const h1 = hashOf(key1), h2 = hashOf(key2);
  let dl = deadline(), n = await nonce();
  await send("A second ML-DSA-87 key is added, approved by the first and proving its own possession", "success", T,
    call("addKeyPQ", [toHex(key2.publicKey), signDigest(key2.secretKey, await read(T, "enrollDigest", [h2])), auth([key1], await read(T, "addKeyDigest", [h2, n, dl]), dl)]));
  dl = deadline(); n = await nonce();
  await send("The threshold is raised to 2 of 2 keys", "success", T, call("setThresholdPQ", [2n, auth([key1], await read(T, "setThresholdDigest", [2n, n, dl]), dl)]));
  dl = deadline(); n = await nonce();
  const d = await read(T, "spendDigest", [NATIVE, sink, E("0.5"), n, dl]);
  await send("2 of 2: one key signs a 0.5 QOR spend alone", "refused", T, call("spendPQ", [NATIVE, sink, E("0.5"), auth([key1], d, dl)]));
  await send("2 of 2: the same key is presented twice", "refused", T, call("spendPQ", [NATIVE, sink, E("0.5"), auth([key1, key1], d, dl, false)]));
  await send("2 of 2: both keys sign and 0.5 QOR is released (two pqcVerify checks)", "success", T, call("spendPQ", [NATIVE, sink, E("0.5"), auth([key1, key2], d, dl)]));
  dl = deadline(); n = await nonce();
  await send("Both keys lower the threshold to 1, making the second key a backup", "success", T, call("setThresholdPQ", [1n, auth([key1, key2], await read(T, "setThresholdDigest", [1n, n, dl]), dl)]));
  dl = deadline(); n = await nonce();
  await send("Recovery: the first key is treated as lost and the backup key removes it", "success", T, call("removeKeyPQ", [h1, auth([key2], await read(T, "removeKeyDigest", [h1, n, dl]), dl)]));
  dl = deadline(); n = await nonce();
  await send("The removed key tries to spend 0.5 QOR", "refused", T, call("spendPQ", [NATIVE, me, E("0.5"), auth([key1], await read(T, "spendDigest", [NATIVE, me, E("0.5"), n, dl]), dl)]));
  dl = deadline(); n = await nonce();
  await send("The only remaining key cannot be removed", "refused", T, call("removeKeyPQ", [h2, auth([key2], await read(T, "removeKeyDigest", [h2, n, dl]), dl)]));
}

// ------------------------------------------------------------------ record
async function nativeHash(evmHash: string): Promise<string> {
  const q = encodeURIComponent(`"ethereum_tx.ethereumTxHash='${evmHash}'"`);
  const r = (await (await fetch(`${NATIVE_RPC}/tx_search?query=${q}`)).json()) as { result?: { txs?: { hash: string }[] } };
  const h = r.result?.txs?.[0]?.hash;
  if (!h) throw new Error(`no native transaction found for ${evmHash}`);
  return h;
}
for (const s of steps) s.nativeTx = await nativeHash(s.tx);
for (const k of ["TestToken", "TestStaking", "TripwireTreasury"]) out[k].nativeTx = await nativeHash(out[k].deployTx);
out.generatedAt = new Date().toISOString();
save();
writeFileSync("deployments/treasury.json", JSON.stringify({ ...out, explorer: dep.explorer }, null, 2) + "\n");
const rows = steps.map((s, i) =>
  `| ${i + 1} | ${s.what} | ${s.status === "success" ? "accepted" : "**refused**" + (s.reason ? ` \`${s.reason}\`` : "")} | [open](${dep.explorer}/tx/${s.nativeTx}) | \`${s.tx}\` |`).join("\n");
writeFileSync("docs/TREASURY_PROOF.md", `# On-chain proof: TripwireTreasury (Diana testnet, chain 9800)

Generated by \`scripts/treasury-proof.ts\` on ${out.generatedAt}. Every row is a real transaction; refused
rows are failed receipts (status 0), sent with a fixed gas limit so the refusal itself is on chain.
The proof of the original TripwireVault is separate and unchanged: [PROOF.md](PROOF.md).

| Contract | Address | Deployment |
|---|---|---|
| TripwireTreasury | \`${out.TripwireTreasury.address}\` | [open](${dep.explorer}/tx/${out.TripwireTreasury.nativeTx}) |
| CanaryRegistry (canonical, no drill rung) | \`${registry}\` | see [PROOF.md](PROOF.md) |
| Test token (stand-in, anyone can mint) | \`${out.TestToken.address}\` | [open](${dep.explorer}/tx/${out.TestToken.nativeTx}) |
| Test staking contract (stand-in) | \`${out.TestStaking.address}\` | [open](${dep.explorer}/tx/${out.TestStaking.nativeTx}) |

The treasury was created with its first ML-DSA-87 key already bound, 5 QOR, and a cap of 1 QOR a
day for the ordinary key. The token and staking contracts are the test stand-ins from
\`test/TripwireTreasury.t.sol\`, deployed only so the treasury has a token to hold and a contract to call.

**Opening a link:** the explorer starts on Mainnet. Click **Testnet** at the top once, then the
links open. The explorer lists a transaction under its native hash, so the link and the EVM hash
differ; they are the same transaction. Without the explorer:
\`cast receipt <EVM transaction hash> --rpc-url https://evm-testnet.qore.host\` (status 1 is accepted, 0 is refused).

| # | What happens | Result | Explorer | EVM transaction hash |
|---|---|---|---|---|
${rows}

Not shown here: a guardian account freezing the treasury, and the alarm levels (see PROOF.md part B
for those on the original vault).
`);
console.log(`done: ${steps.length} steps`);
