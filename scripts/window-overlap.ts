/**
 * window-overlap.ts - what QoreChain's EVM authorisation window does and does not cover, read
 * from the live chain with real transactions:
 *
 *   A. With no usable window, is an EVM transaction from the account refused?
 *   B. With a window whose value limit is far below the amount, can the owner still make a
 *      vault pay that amount out? (Does the window cap what a contract pays, or only what the
 *      sending account pays?)
 *
 * Creates a fresh vault from the factory; the recorded deployments are not touched.
 * Needs the deployer's PRIVATE_KEY and QORE_PQC_RECOVERY_CODE in the environment.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { decodeEventLog, encodeFunctionData, keccak256, parseAbi, parseEther, parseGwei, toHex, formatEther, type Hex } from "viem";
import { generatePqcKeypair } from "@qorechain/sdk";
import { evmWindowStatus } from "@qorechain/evm";
import { REST, digests, pub, signDigest, unified, wallet } from "./lib.js";

const abi = parseAbi([
  "function createVault(address registry, uint256 capNormal, uint256 capDrill, uint256 period) returns (address)",
  "function enroll(bytes pqPubkey, bytes possessionSig) payable",
  "function spend(address to, uint256 amount)",
  "event VaultCreated(address indexed owner, address indexed vault, address indexed registry, bool sandbox)",
]);
const dep = JSON.parse(readFileSync("deployments/diana.json", "utf8"));
const w = wallet();
const me = w.account.address;
const acc = await unified();
const FEE = parseGwei("250");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function windowLine() {
  const s = await evmWindowStatus({ rest: REST, address: acc.cosmos });
  return s.found ? `${s.live ? "live" : "not usable"}: ${s.remainingTxs} txs, ${s.remainingValue} uqor, ${s.remainingBlocks} blocks left` : "none";
}
function openWindow(txs: number, maxUqor: bigint) {
  const out = execFileSync("npx", ["tsx", "scripts/window.ts", "open"], {
    env: { ...process.env, QORE_WINDOW_TXS: String(txs), QORE_WINDOW_MAX_UQOR: String(maxUqor), QORE_WINDOW_BLOCKS: "300" },
    encoding: "utf8",
  });
  console.log(out.trim());
}
async function send(to: Hex, data: Hex | undefined, value: bigint, gas: bigint) {
  const hash = await w.sendTransaction({ to, data, value, gas, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  console.log(`  tx ${hash}: ${rc.status}, gas used ${rc.gasUsed}`);
  return rc;
}
async function tryWithoutWindow(label: string) {
  console.log(`\n[A] ${label}. window: ${await windowLine()}`);
  try {
    const rc = await send(me, undefined, 0n, 21_000n);
    console.log(`  RESULT: the chain ACCEPTED a transaction with no usable window (${rc.status})`);
  } catch (e: any) {
    console.log(`  RESULT: refused before inclusion: ${(e?.details ?? e?.shortMessage ?? String(e)).slice(0, 300)}`);
  }
}

console.log(`account ${me}, balance ${formatEther(await pub.getBalance({ address: me }))} QOR`);
const before = await evmWindowStatus({ rest: REST, address: acc.cosmos });
if (!before.found || !before.live) await tryWithoutWindow("no window open");

// Setup: a fresh vault with a 5 QOR/day cap holding 3 QOR, in a window sized for exactly these two transactions.
console.log("\n[setup] window for two transactions");
openWindow(2, 3_800_000n);
await sleep(8000);
const created = await send(dep.TripwireFactory.address, encodeFunctionData({ abi, functionName: "createVault", args: [dep.CanaryRegistry.address, parseEther("5"), parseEther("0"), 86400n] }), 0n, 1_500_000n);
let vault: Hex | undefined;
for (const log of created.logs) {
  try { vault = (decodeEventLog({ abi, data: log.data, topics: log.topics }).args as any).vault; } catch { /* other events */ }
}
if (!vault) throw new Error("no VaultCreated event");
console.log(`  vault ${vault}`);
const key = generatePqcKeypair();
const pk = toHex(key.publicKey);
const possession = signDigest(key.secretKey, digests.enroll(9800n, vault, keccak256(pk)));
await sleep(3000);
await send(vault, encodeFunctionData({ abi, functionName: "enroll", args: [pk, possession] }), parseEther("3"), 1_500_000n);
await sleep(8000);

await tryWithoutWindow("window used up");

// B: a window worth 0.06 QOR in total, one transaction; the owner asks the vault for 2 QOR.
console.log("\n[B] window limited to 60000 uqor (0.06 QOR) in total, one transaction");
openWindow(1, 60_000n);
await sleep(8000);
console.log(`  window: ${await windowLine()}`);
const vBefore = await pub.getBalance({ address: vault });
try {
  const rc = await send(vault, encodeFunctionData({ abi, functionName: "spend", args: [me, parseEther("2")] }), 0n, 200_000n);
  const vAfter = await pub.getBalance({ address: vault });
  console.log(`  vault balance ${formatEther(vBefore)} -> ${formatEther(vAfter)} QOR`);
  console.log(`  RESULT: ${rc.status === "success" && vBefore - vAfter === parseEther("2") ? "the vault paid out 2 QOR under a 0.06 QOR window: the window does NOT cap contract payouts" : "the payout did not go through: " + rc.status}`);
} catch (e: any) {
  console.log(`  RESULT: refused before inclusion: ${(e?.details ?? e?.shortMessage ?? String(e)).slice(0, 300)}`);
}
console.log(`  window after: ${await windowLine()}`);
