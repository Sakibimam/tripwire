/**
 * window-scope.ts - an EVM authorisation window limited to the Tripwire treasury contracts, shown
 * with real transactions on Diana:
 *
 *   1. open a window whose allowed targets are the treasury and its factory only;
 *   2. a transaction to the treasury is accepted;
 *   3. a transaction from the same account to any other address is refused by the chain.
 *
 * Needs the deployer's PRIVATE_KEY and QORE_PQC_RECOVERY_CODE in the environment.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { formatEther, parseEther, parseGwei, type Hex } from "viem";
import { evmWindowStatus } from "@qorechain/evm";
import { REST, pub, unified, wallet } from "./lib.js";

const treasury = JSON.parse(readFileSync("deployments/treasury.json", "utf8")).TripwireTreasury.address as Hex;
const factory = JSON.parse(readFileSync("deployments/treasury-factory.json", "utf8")).TripwireTreasuryFactory.address as Hex;
const w = wallet();
const me = w.account.address;
const acc = await unified();
const FEE = parseGwei("250");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const windowNow = () => evmWindowStatus({ rest: REST, address: acc.cosmos });

async function attempt(label: string, to: Hex, value: bigint) {
  try {
    const hash = await w.sendTransaction({ to, value, gas: 100_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    console.log(`${label}: ${rc.status}, tx ${hash}, block ${rc.blockNumber}`);
    return { to, accepted: rc.status === "success", tx: hash, block: Number(rc.blockNumber) };
  } catch (e: any) {
    const reason = String(e?.details ?? e?.shortMessage ?? e).slice(0, 400);
    console.log(`${label}: refused before inclusion: ${reason}`);
    return { to, accepted: false, reason };
  }
}

console.log(`account ${me} (${acc.cosmos}), balance ${formatEther(await pub.getBalance({ address: me }))} QOR`);
const out = execFileSync("npx", ["tsx", "scripts/window.ts", "open"], {
  env: { ...process.env, QORE_WINDOW_TXS: "3", QORE_WINDOW_MAX_UQOR: "200000", QORE_WINDOW_BLOCKS: "300", QORE_WINDOW_TARGETS: `${treasury},${factory}` },
  encoding: "utf8",
});
console.log(out.trim());
const openTx = out.match(/opened: ([0-9A-Fa-f]+)/)?.[1];
await sleep(8000);
const opened = await windowNow();
console.log(`window on chain: live ${opened.live}, ${opened.remainingTxs} txs, targets ${opened.allowedTargets.join(", ")}`);

const before = await pub.getBalance({ address: treasury });
const inside = await attempt("to the treasury (allowed)", treasury, parseEther("0.001"));
const after = await pub.getBalance({ address: treasury });
console.log(`treasury balance ${formatEther(before)} -> ${formatEther(after)} QOR`);
await sleep(4000);
// Any address outside the list will do; the account's own address has no code and nothing to lose.
const outside = await attempt("to another address (not allowed)", me, 0n);
const left = await windowNow();
console.log(`window after: ${left.remainingTxs} txs left`);

writeFileSync("deployments/window-scope.json", JSON.stringify({
  chainId: 9800, account: me, native: acc.cosmos, openTx, allowedTargets: opened.allowedTargets,
  inside: { ...inside, treasuryBalanceBefore: before.toString(), treasuryBalanceAfter: after.toString() },
  outside, txsLeftAfter: Number(left.remainingTxs),
}, null, 2) + "\n");
