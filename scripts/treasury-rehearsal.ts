/**
 * treasury-rehearsal.ts - part B of the treasury proof on the Diana testnet: what part A cannot
 * show on a treasury that follows the canonical registry.
 *
 *   - the factory creating a rehearsal registry and a treasury;
 *   - a guardian account, driven by scripts/watch.ts, freezing the ordinary key after a payment
 *     to an address that is not on the watcher's list;
 *   - the alarm levels 0 -> 1 -> 2 tightening and then stopping the ordinary key;
 *   - a production treasury pointed at the same registry ignoring the drill rung.
 *
 * Writes deployments/treasury-rehearsal.json and regenerates docs/TREASURY_PROOF.md.
 * Needs a live EVM window with about 25 transactions for the deployer (see scripts/window.ts).
 * The guardian is a second account; the script funds it, registers its post-quantum key and
 * opens its window.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { createWalletClient, decodeErrorResult, decodeEventLog, encodeAbiParameters, encodeFunctionData, http, keccak256, parseAbi, parseEther, parseGwei, stringToBytes, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
import { generatePqcKeypair, generatePqcRecoveryCode } from "@qorechain/sdk";
import { diana, pub, signDigest, wallet } from "./lib.js";
import { writeTreasuryDoc } from "./treasury-proofdoc.js";

const AUTH = "(uint256 deadline, bytes[] pubkeys, bytes[] sigs)";
const abi = parseAbi([
  `function createTreasury(address registry, uint128 capNormal, uint128 capDrill, uint256 period, bool rehearsal, bytes pqPubkey, bytes possessionSig) payable returns (address)`,
  "function createRehearsalRegistry(address rehearsalCanary) returns (address)",
  "event TreasuryCreated(address indexed owner, address indexed treasury, address indexed registry, bool rehearsal)",
  "event RehearsalRegistryCreated(address indexed creator, address indexed registry)",
  "function nonce() view returns (uint256)",
  "function level() view returns (uint8)",
  "function frozen() view returns (bool)",
  "function spendDigest(address token, address to, uint256 amount, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function unfreezeDigest(uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function setGuardianDigest(address newGuardian, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function spend(address token, address to, uint256 amount)",
  `function spendPQ(address token, address to, uint256 amount, ${AUTH} auth)`,
  "function freeze()",
  `function unfreezePQ(${AUTH} auth)`,
  `function setGuardianPQ(address newGuardian, ${AUTH} auth)`,
  "function proveDrillBreak(uint256 privateKey)",
  "function breakProofDigest(address claimant) view returns (bytes32)",
  "function proveSecp256k1Break(uint8 v, bytes32 r, bytes32 s)",
  "error NotOwner()",
  "error NotOwnerOrGuardian()",
  "error OwnerKeyFrozen()",
  "error WrongPqKey()",
  "error TooFewSignatures()",
  "error BadPqSignature()",
  "error OverCap(uint256 requested, uint256 remaining)",
  "error InvalidProof()",
  "error AlreadyBroken()",
  "error DrillRungOff()",
]);

const CHAIN = 9800n;
const NATIVE: Hex = "0x0000000000000000000000000000000000000000";
const NATIVE_RPC = "https://rpc-testnet.qore.host";
const DRILL_KEY = 434542907273n; // found by tools/gen_drill_curve.py --break in about a second
const FEE = parseGwei("150");
const secrets = `${homedir()}/.tripwire-secrets`;
const w = wallet();
const me = w.account.address;
const sink: Hex = "0x000000000000000000000000000000000000dEaD";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 3600);
const E = (n: string) => parseEther(n);

// The guardian account: an ordinary key plus the recovery code its QoreChain post-quantum key
// is derived from, kept outside the repository.
function guardianEnv(): { PRIVATE_KEY: Hex; QORE_PQC_RECOVERY_CODE: string } {
  const f = `${secrets}/guardian.json`;
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  const g = { PRIVATE_KEY: generatePrivateKey(), QORE_PQC_RECOVERY_CODE: generatePqcRecoveryCode() };
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  writeFileSync(f, JSON.stringify(g), { mode: 0o600 });
  return g;
}
const gEnv = guardianEnv();
const guardianAccount = privateKeyToAccount(gEnv.PRIVATE_KEY);
const guardian = guardianAccount.address;
const gw = createWalletClient({ account: guardianAccount, chain: diana, transport: http() });
const guardianWindow = (cmd: string, extra: Record<string, string> = {}) =>
  console.log(execFileSync("npx", ["tsx", "scripts/window.ts", cmd], { env: { ...process.env, ...gEnv, ...extra }, encoding: "utf8" }).trim());

type Step = { what: string; expect: string; status: string; reason?: string; tx: Hex; nativeTx?: string };
const steps: Step[] = [];
const out: any = { chainId: 9800, network: "qorechain-diana", account: me, guardian };
const save = () => writeFileSync("deployments/treasury-rehearsal.json", JSON.stringify({ ...out, steps }, null, 2) + "\n");

async function send(what: string, expect: "success" | "refused", to: Hex, data: Hex, value = 0n, from = w) {
  let reason: string | undefined;
  let simulated: "success" | "refused" = "success";
  try {
    await pub.call({ account: from.account.address, to, data, value });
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
  const hash = await from.sendTransaction({ to, data, value, gas: 3_000_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const status = rc.status === "success" ? "success" : "refused";
  console.log(`${status === expect ? "ok  " : "BAD "} ${what}: ${status}${reason ? " (" + reason + ")" : ""} ${hash}`);
  if (status !== expect) throw new Error(`expected ${expect}`);
  steps.push({ what, expect, status, reason, tx: hash });
  save();
  await sleep(2500);
  return rc;
}
const call = (functionName: any, args: any[] = []) => encodeFunctionData({ abi, functionName, args } as any);
const read = (address: Hex, functionName: any, args: any[] = []) => pub.readContract({ address, abi, functionName, args } as any) as Promise<any>;
const created = (rc: any, name: string, field: string): Hex => {
  for (const l of rc.logs) {
    try {
      const ev = decodeEventLog({ abi, data: l.data, topics: l.topics });
      if (ev.eventName === name) return (ev.args as any)[field];
    } catch { /* another event */ }
  }
  throw new Error(`no ${name} event`);
};

type PqKey = { publicKey: Uint8Array; secretKey: Uint8Array };
function storedKey(name: string): PqKey {
  const f = `${secrets}/treasury-pq-${name}.json`;
  if (existsSync(f)) {
    const j = JSON.parse(readFileSync(f, "utf8"));
    return { publicKey: Buffer.from(j.publicKey, "hex"), secretKey: Buffer.from(j.secretKey, "hex") };
  }
  const k = generatePqcKeypair();
  writeFileSync(f, JSON.stringify({ publicKey: Buffer.from(k.publicKey).toString("hex"), secretKey: Buffer.from(k.secretKey).toString("hex") }), { mode: 0o600 });
  return k;
}
const key = storedKey("rehearsal");
const pk = toHex(key.publicKey);
const auth = (digest: Hex, dl: bigint) => ({ deadline: dl, pubkeys: [pk], sigs: [signDigest(key.secretKey, digest)] });
const noAuth = () => ({ deadline: deadline(), pubkeys: [], sigs: [] });
const u = { type: "uint256" } as const, a = { type: "address" } as const, b = { type: "bytes32" } as const;
const createSig = (registry: Hex, capNormal: bigint, capDrill: bigint, rehearsal: boolean) => signDigest(key.secretKey, keccak256(encodeAbiParameters([b, u, a, a, u, u, u, { type: "bool" }, b], [
  keccak256(stringToBytes("TripwireTreasuryCreate(uint256 chainId,address registry,address owner,uint256 capNormal,uint256 capDrill,uint256 period,bool rehearsal,bytes32 pqKeyHash)")),
  CHAIN, registry, me, capNormal, capDrill, 86400n, rehearsal, keccak256(pk),
])));

// ------------------------------------------------------- factory, guardian
const prior = existsSync("deployments/treasury-rehearsal.json") ? JSON.parse(readFileSync("deployments/treasury-rehearsal.json", "utf8")) : undefined;
if (prior?.TripwireTreasuryFactory) {
  // An earlier run already deployed the factory; it is reused rather than deployed again.
  out.TripwireTreasuryFactory = prior.TripwireTreasuryFactory;
} else {
  const bytecode: Hex = JSON.parse(readFileSync("out/TripwireTreasuryFactory.sol/TripwireTreasuryFactory.json", "utf8")).bytecode.object;
  const hash = await w.sendTransaction({ data: bytecode, gas: 4_500_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success" || !rc.contractAddress) throw new Error(`factory deployment failed: ${hash}`);
  console.log(`deployed TripwireTreasuryFactory at ${rc.contractAddress} (${hash})`);
  out.TripwireTreasuryFactory = { address: rc.contractAddress, deployTx: hash };
  save();
  await sleep(2500);
}
const factory: Hex = out.TripwireTreasuryFactory.address;

if ((await pub.getBalance({ address: guardian })) < E("1")) {
  await send("Fund the guardian account with 4 QOR so it can register its key and pay fees (setup)", "success", guardian, "0x", E("4"));
  await sleep(6000);
  guardianWindow("register");
  await sleep(8000);
}
guardianWindow("open", { QORE_WINDOW_TXS: "4", QORE_WINDOW_BLOCKS: "3000" });
await sleep(8000);

// Rehearsal only: here somebody does hold the rung-2 key. Kept on disk so an interrupted run
// does not lose it.
const canaryKey = generatePrivateKey();
writeFileSync(`${secrets}/rehearsal-canary-${Date.now()}.key`, canaryKey, { mode: 0o600 });
const registry = created(await send("The factory creates a rehearsal registry, with a drill rung and a rung-2 key held by this script", "success", factory,
  call("createRehearsalRegistry", [privateKeyToAccount(canaryKey).address])), "RehearsalRegistryCreated", "registry");
const T = created(await send("The factory creates a rehearsal treasury with its ML-DSA-87 key bound and 2.5 QOR (cap 1 QOR a day, 0.1 QOR after the drill)", "success", factory,
  call("createTreasury", [registry, E("1"), E("0.1"), 86400n, true, pk, createSig(registry, E("1"), E("0.1"), true)]), E("2.5")), "TreasuryCreated", "treasury");
out.registry = registry; out.treasury = T; save();
console.log("registry", registry, "treasury", T);
const nonce = () => read(T, "nonce") as Promise<bigint>;

// ------------------------------------------------------------ guardian
{
  const dl = deadline(), n = await nonce();
  await send("An ML-DSA-87 signature names the guardian account", "success", T, call("setGuardianPQ", [guardian, auth(await read(T, "setGuardianDigest", [guardian, n, dl]), dl)]));
}
await send("The ordinary key pays 0.03 QOR to an address on the watcher's list", "success", T, call("spend", [NATIVE, sink, E("0.03")]));
await send("The guardian tries to spend 0.03 QOR from the treasury", "refused", T, call("spend", [NATIVE, guardian, E("0.03")]), 0n, gw);
{
  // The watcher runs as the guardian. It knows one expected recipient; anything else is urgent.
  const from = await pub.getBlockNumber();
  const watcher = spawn("npx", ["tsx", "scripts/watch.ts", T], {
    env: { ...process.env, WATCH_GUARDIAN_KEY: gEnv.PRIVATE_KEY, WATCH_KNOWN_TO: sink, WATCH_FROM_BLOCK: String(from + 1n), WATCH_INTERVAL_MS: "3000" },
    detached: true, // its own process group, so stopping it stops the whole watcher
  });
  const stop = () => { try { process.kill(-watcher.pid!, "SIGTERM"); } catch { /* already gone */ } };
  let log = "";
  watcher.stdout.on("data", (d) => { log += d; process.stdout.write(`  watcher: ${d}`); });
  watcher.stderr.on("data", (d) => { log += d; process.stdout.write(`  watcher: ${d}`); });
  await sleep(5000);
  const unlisted = privateKeyToAccount(generatePrivateKey()).address;
  await send("The ordinary key pays 0.03 QOR to an address that is not on the watcher's list", "success", T, call("spend", [NATIVE, unlisted, E("0.03")]));
  let freezeTx: Hex | undefined;
  for (let i = 0; i < 60 && !freezeTx; i++) {
    await sleep(3000);
    freezeTx = log.match(/freeze\(\) sent for 0x[0-9a-fA-F]{40}: (0x[0-9a-fA-F]{64})/)?.[1] as Hex | undefined;
  }
  stop();
  if (!freezeTx) throw new Error(`the watcher did not freeze the treasury:\n${log}`);
  const rc = await pub.waitForTransactionReceipt({ hash: freezeTx, timeout: 120_000 });
  if (rc.status !== "success" || rc.from.toLowerCase() !== guardian.toLowerCase() || !(await read(T, "frozen"))) throw new Error(`freeze ${freezeTx} did not take effect`);
  console.log(`ok   watcher froze the treasury as guardian: ${freezeTx}`);
  steps.push({ what: "The watcher (scripts/watch.ts), running as the guardian, raises an urgent alert for that payment and freezes the ordinary key itself", expect: "success", status: "success", tx: freezeTx });
  save();
}
await send("Frozen by the guardian: the ordinary key tries to spend 0.01 QOR", "refused", T, call("spend", [NATIVE, sink, E("0.01")]));
await send("The guardian tries to lift the freeze it set", "refused", T, call("unfreezePQ", [noAuth()]), 0n, gw);
{
  const dl = deadline(), n = await nonce();
  await send("An ML-DSA-87 signature lifts the freeze", "success", T, call("unfreezePQ", [auth(await read(T, "unfreezeDigest", [n, dl]), dl)]));
}

// --------------------------------------------------------- alarm levels
await send("The drill curve is broken: anyone reveals its private key to the rehearsal registry (level 0 -> 1)", "success", registry, call("proveDrillBreak", [DRILL_KEY]));
console.log("rehearsal treasury level:", await read(T, "level"));
await send("Level 1: the ordinary key tries 0.5 QOR, fine before the drill, now above the tightened cap", "refused", T, call("spend", [NATIVE, sink, E("0.5")]));
await send("Level 1: the ordinary key spends 0.03 QOR, inside the tightened cap", "success", T, call("spend", [NATIVE, sink, E("0.03")]));
const P = created(await send("A production treasury (rehearsal off) is created on the same registry, after its drill rung was tripped: cap 0.3 QOR, 0.03 QOR after a drill", "success", factory,
  call("createTreasury", [registry, E("0.3"), E("0.03"), 86400n, false, pk, createSig(registry, E("0.3"), E("0.03"), false)]), E("0.5")), "TreasuryCreated", "treasury");
out.productionTreasury = P; save();
console.log("production treasury", P, "level:", await read(P, "level"));
await send("The production treasury ignores the drill rung: its ordinary key spends 0.2 QOR, far above the drill cap", "success", P, call("spend", [NATIVE, sink, E("0.2")]));
{
  const real = await sign({ hash: await read(registry, "breakProofDigest", [me]), privateKey: canaryKey });
  await send("The rung-2 canary key signs: secp256k1 is publicly broken (level -> 2)", "success", registry, call("proveSecp256k1Break", [Number(real.v), real.r, real.s]));
}
await send("Level 2: the rehearsal treasury's ordinary key tries to spend 0.001 QOR", "refused", T, call("spend", [NATIVE, sink, E("0.001")]));
await send("Level 2: the production treasury's ordinary key tries to spend 0.001 QOR", "refused", P, call("spend", [NATIVE, sink, E("0.001")]));
{
  const dl = deadline(), n = await nonce();
  await send("Level 2: 1 QOR still leaves the rehearsal treasury with an ML-DSA-87 signature (pqcVerify)", "success", T,
    call("spendPQ", [NATIVE, sink, E("1"), auth(await read(T, "spendDigest", [NATIVE, sink, E("1"), n, dl]), dl)]));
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
out.TripwireTreasuryFactory.nativeTx = await nativeHash(out.TripwireTreasuryFactory.deployTx);
out.generatedAt = new Date().toISOString();
save();
await writeTreasuryDoc();
console.log(`done: ${steps.length} steps`);
