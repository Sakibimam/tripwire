/**
 * proof.ts - runs the whole Tripwire story on the Diana testnet with real transactions and
 * writes every hash to deployments/proof.json and docs/PROOF.md.
 *
 * Part A, the canonical vault (rung 2 guarded by the key nobody holds, level stays 0):
 *   enroll the ML-DSA-87 key, spend inside the cap, get refused above it, spend above it with a
 *   post-quantum signature, and watch an attacker's key and a replay get refused.
 * Part B, a sandbox (its own registry, rung-2 canary key held by this script):
 *   walk the ladder 0 -> 1 -> 2 and show the cap tighten and the ordinary key freeze.
 *
 * Refusals are sent as real transactions with a fixed gas limit, so each has a failed receipt.
 * Needs a live EVM window with about 25 transactions (see scripts/window.ts).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { decodeEventLog, encodeFunctionData, keccak256, parseAbi, parseEther, toHex, decodeErrorResult, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
import { generatePqcKeypair } from "@qorechain/sdk";
import { digests, pub, signDigest, unified, wallet } from "./lib.js";

export const abi = parseAbi([
  "function level() view returns (uint8)",
  "function nonce() view returns (uint256)",
  "function pqKeyHash() view returns (bytes32)",
  "function verifyDerivation() view returns (bool)",
  "function breakProofDigest(address) view returns (bytes32)",
  "function enroll(bytes pqPubkey, bytes possessionSig)",
  "function spend(address to, uint256 amount)",
  "function spendPQ(address to, uint256 amount, uint256 deadline, bytes pqPubkey, bytes pqSig)",
  "function proveDrillBreak(uint256 privateKey)",
  "function proveSecp256k1Break(uint8 v, bytes32 r, bytes32 s)",
  "function createSandbox(address sandboxCanary, uint256 capNormal, uint256 capDrill, uint256 period) payable returns (address, address)",
  "function deposit() payable",
  "function release(address depositor, address to, uint256 amount)",
  "event VaultCreated(address indexed owner, address indexed vault, address indexed registry, bool sandbox)",
  "error NotOwner()",
  "error NotArmed()",
  "error OwnerKeyFrozen()",
  "error WrongPqKey()",
  "error BadPqSignature()",
  "error Expired()",
  "error OverCap(uint256 requested, uint256 remaining)",
  "error Paused(uint8 level)",
  "error InvalidProof()",
  "error AlreadyBroken()",
]);

const dep = JSON.parse(readFileSync("deployments/diana.json", "utf8"));
const w = wallet();
const me = w.account.address;
const acc = await unified();
const pqPub = toHex(acc.pqc.publicKey);
const pqHash = keccak256(pqPub);
const CHAIN = 9800n;
const DRILL_KEY = 434542907273n; // found by tools/gen_drill_curve.py --break in about a second
type Step = { part: string; what: string; expect: string; status: string; reason?: string; tx: Hex };
// Steps are saved as they land, so an interrupted run resumes after Part A instead of repeating it.
const steps: Step[] = existsSync("deployments/proof.json")
  ? (JSON.parse(readFileSync("deployments/proof.json", "utf8")).steps as Step[]).filter((s) => s.part === "A")
  : [];
const partADone = steps.length > 0;

async function send(part: string, what: string, expect: "success" | "refused", to: Hex, data: Hex, value = 0n, gas = 1_500_000n) {
  let reason: string | undefined;
  try {
    await pub.call({ account: me, to, data, value });
  } catch (e: any) {
    const raw = e?.walk?.((x: any) => x?.data)?.data;
    try {
      const d = decodeErrorResult({ abi, data: typeof raw === "string" ? raw : raw?.data });
      reason = d.errorName + (d.args?.length ? `(${d.args.join(", ")})` : "");
    } catch {
      reason = e?.shortMessage ?? String(e);
    }
  }
  const hash = await w.sendTransaction({ to, data, value, gas });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const status = rc.status === "success" ? "success" : "refused";
  if (status === expect) steps.push({ part, what, expect, status, reason, tx: hash });
  console.log(`${status === expect ? "ok  " : "BAD "} [${part}] ${what}: ${status}${reason ? " (" + reason + ")" : ""} ${hash}`);
  writeFileSync("deployments/proof.json", JSON.stringify({ steps }, null, 2) + "\n");
  if (status !== expect) throw new Error(`expected ${expect}`);
  await new Promise((r) => setTimeout(r, 2500));
  return rc;
}
const call = (functionName: any, args: any[] = []) => encodeFunctionData({ abi, functionName, args } as any);
const read = (address: Hex, functionName: any, args: any[] = []) => pub.readContract({ address, abi, functionName, args } as any) as Promise<any>;
const sink: Hex = "0x000000000000000000000000000000000000dEaD";
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 3600);

async function pqSpend(part: string, vault: Hex, amount: bigint, label: string) {
  const dl = deadline();
  const n = await read(vault, "nonce");
  const sig = signDigest(acc.pqc.secretKey, digests.spend(CHAIN, vault, n, dl, sink, amount));
  await send(part, label, "success", vault, call("spendPQ", [sink, amount, dl, pqPub, sig]));
  return { dl, sig };
}

// ------------------------------------------------------------------ Part A
const vault: Hex = dep.TripwireVault.address;
const registry: Hex = dep.CanaryRegistry.address;
console.log("canary keys derived from their public phrases:", await read(registry, "verifyDerivation"));

if (!partADone) {
if ((await read(vault, "pqKeyHash")) === "0x" + "0".repeat(64)) {
  await send("A", "Owner enrolls the vault's ML-DSA-87 key (proof of possession checked by pqcVerify)", "success", vault,
    call("enroll", [pqPub, signDigest(acc.pqc.secretKey, digests.enroll(CHAIN, vault, pqHash))]));
}
await send("A", "Owner's ordinary key spends 0.4 QOR, inside the 1 QOR cap", "success", vault, call("spend", [sink, parseEther("0.4")]));
await send("A", "Owner's ordinary key tries 0.7 QOR more, above what is left of the cap", "refused", vault, call("spend", [sink, parseEther("0.7")]));
const used = await pqSpend("A", vault, parseEther("2"), "2 QOR, twice the cap, released with an ML-DSA-87 signature (pqcVerify)");
await send("A", "Replay of that same post-quantum signature", "refused", vault, call("spendPQ", [sink, parseEther("2"), used.dl, pqPub, used.sig]));
{
  // An attacker who controls the owner's secp256k1 key but not the ML-DSA-87 key.
  const attacker = generatePqcKeypair();
  const dl = deadline();
  const n = await read(vault, "nonce");
  const d = digests.spend(CHAIN, vault, n, dl, me, parseEther("2"));
  await send("A", "Attacker signs a 2 QOR spend with their own ML-DSA-87 key", "refused", vault,
    call("spendPQ", [me, parseEther("2"), dl, toHex(attacker.publicKey), signDigest(attacker.secretKey, d)]));
  await send("A", "Attacker presents the enrolled public key with a signature they made themselves", "refused", vault,
    call("spendPQ", [me, parseEther("2"), dl, pqPub, signDigest(attacker.secretKey, d)]));
}

}

// ------------------------------------------------------------------ Part B
const canaryKey = generatePrivateKey(); // sandbox only: here somebody does hold the rung-2 key
const rc = await send("B", "Create a sandbox: private registry + vault (cap 1 QOR, 0.1 QOR after the drill)", "success", dep.TripwireFactory.address,
  call("createSandbox", [privateKeyToAccount(canaryKey).address, parseEther("1"), parseEther("0.1"), 86400n]), parseEther("3"), 4_000_000n);
const created = rc.logs.map((l) => { try { return decodeEventLog({ abi, data: l.data, topics: l.topics }); } catch { return null; } }).find((e) => e?.eventName === "VaultCreated")!;
const sVault = (created.args as any).vault as Hex, sReg = (created.args as any).registry as Hex;
console.log("sandbox vault", sVault, "registry", sReg);

await send("B", "Enroll the ML-DSA-87 key in the sandbox vault", "success", sVault,
  call("enroll", [pqPub, signDigest(acc.pqc.secretKey, digests.enroll(CHAIN, sVault, pqHash))]));
await send("B", "Level 0: ordinary key spends 0.05 QOR", "success", sVault, call("spend", [sink, parseEther("0.05")]));
await send("B", "A wrong guess at the drill key", "refused", sReg, call("proveDrillBreak", [DRILL_KEY + 1n]));
await send("B", "The drill curve is broken: its private key is revealed (level 0 -> 1)", "success", sReg, call("proveDrillBreak", [DRILL_KEY]));
await send("B", "Level 1: ordinary key tries 0.5 QOR, fine an hour ago, now above the tightened cap", "refused", sVault, call("spend", [sink, parseEther("0.5")]));
await send("B", "Level 1: ordinary key spends 0.05 QOR, inside the tightened cap", "success", sVault, call("spend", [sink, parseEther("0.05")]));
{
  const forged = await sign({ hash: await read(sReg, "breakProofDigest", [me]), privateKey: generatePrivateKey() });
  await send("B", "A signature from some other secp256k1 key does not trip rung 2", "refused", sReg,
    call("proveSecp256k1Break", [Number(forged.v), forged.r, forged.s]));
  const real = await sign({ hash: await read(sReg, "breakProofDigest", [me]), privateKey: canaryKey });
  await send("B", "The secp256k1 canary key signs: secp256k1 is publicly broken (level 1 -> 2)", "success", sReg,
    call("proveSecp256k1Break", [Number(real.v), real.r, real.s]));
}
await send("B", "Level 2: ordinary key tries to spend 0.001 QOR", "refused", sVault, call("spend", [sink, parseEther("0.001")]));
await pqSpend("B", sVault, parseEther("1.5"), "Level 2: 1.5 QOR released with an ML-DSA-87 signature (pqcVerify)");

const out = { generatedAt: new Date().toISOString(), account: me, canonical: { vault, registry }, sandbox: { vault: sVault, registry: sReg }, steps };
writeFileSync("deployments/proof.json", JSON.stringify(out, null, 2) + "\n");
const ex = (h: string) => `[\`${h.slice(0, 10)}…\`](${dep.explorer}/tx/${h})`;
const table = (p: string) => steps.filter((s) => s.part === p).map((s, i) => `| ${i + 1} | ${s.what} | ${s.status === "success" ? "accepted" : "**refused**" + (s.reason ? ` \`${s.reason}\`` : "")} | ${ex(s.tx)} |`).join("\n");
writeFileSync("docs/PROOF.md", `# On-chain proof (Diana testnet, chain 9800)

Generated by \`scripts/proof.ts\` on ${out.generatedAt}. Every row is a real transaction; refused rows are
failed receipts (status 0), sent with a fixed gas limit so the refusal itself is on chain.
Check any of them yourself: \`cast receipt <hash> --rpc-url https://evm-testnet.qore.host\`.

## A. The treasury vault

Vault \`${vault}\`, registry \`${registry}\` (rung 2 is the key nobody holds, so the level stays 0).

| # | What happens | Result | Transaction |
|---|---|---|---|
${table("A")}

## B. The ladder, in a sandbox

Sandbox vault \`${sVault}\`, sandbox registry \`${sReg}\`. In a sandbox the rung-2 canary key is one
the creator holds, so the last rung can be rehearsed. Rung 1 (the drill curve) is the real thing.

| # | What happens | Result | Transaction |
|---|---|---|---|
${table("B")}
`);
console.log("wrote deployments/proof.json and docs/PROOF.md");
