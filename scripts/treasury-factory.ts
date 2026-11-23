/**
 * Deploys TripwireTreasuryFactory for the canonical registry and records, on Diana, what it
 * accepts and refuses: a production treasury only on the canonical registry, a rehearsal only
 * on a registry the factory made.
 *
 *   npx tsx scripts/treasury-factory.ts          writes deployments/treasury-factory.json
 *
 * The first factory (deployments/treasury-rehearsal.json) had no registry check; its record
 * stays as it is.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { decodeErrorResult, decodeEventLog, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, parseEther, parseGwei, stringToBytes, toHex, type Hex } from "viem";
import { pub, signDigest, wallet } from "./lib.js";

const abi = parseAbi([
  "function createTreasury(address registry, uint128 capNormal, uint128 capDrill, uint256 period, bool rehearsal, bytes pqPubkey, bytes possessionSig) payable returns (address)",
  "function createRehearsalRegistry(address rehearsalCanary) returns (address)",
  "function canonicalRegistry() view returns (address)",
  "function isRehearsalRegistry(address) view returns (bool)",
  "function registry() view returns (address)",
  "function rehearsal() view returns (bool)",
  "function owner() view returns (address)",
  "event TreasuryCreated(address indexed owner, address indexed treasury, address indexed registry, bool rehearsal)",
  "event RehearsalRegistryCreated(address indexed creator, address indexed registry)",
  "error WrongRegistry()", "error NotCanonical()", "error BadPqSignature()",
]);
const FEE = parseGwei("150");
const w = wallet(), me = w.account.address;
const canonical = JSON.parse(readFileSync("deployments/diana.json", "utf8")).CanaryRegistry.address as Hex;
const k = JSON.parse(readFileSync(`${homedir()}/.tripwire-secrets/treasury-pq-rehearsal.json`, "utf8"));
const secretKey = Buffer.from(k.secretKey, "hex"), pk = toHex(Buffer.from(k.publicKey, "hex"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const E = parseEther;

type Step = { what: string; expect: string; status: string; reason?: string; tx: Hex; nativeTx?: string };
const steps: Step[] = [];
const out: any = { chainId: 9800, network: "qorechain-diana", account: me, canonicalRegistry: canonical };
const save = () => writeFileSync("deployments/treasury-factory.json", JSON.stringify({ ...out, steps }, null, 2) + "\n");

async function nativeHash(evmHash: string) {
  const q = encodeURIComponent(`"ethereum_tx.ethereumTxHash='${evmHash}'"`);
  const r = (await (await fetch(`https://rpc-testnet.qore.host/tx_search?query=${q}`)).json()) as { result?: { txs?: { hash: string }[] } };
  const h = r.result?.txs?.[0]?.hash;
  if (!h) throw new Error(`no native transaction found for ${evmHash}`);
  return h;
}
async function send(what: string, expect: "success" | "refused", to: Hex, data: Hex, value = 0n) {
  let reason: string | undefined, simulated = "success";
  try { await pub.call({ account: me, to, data, value }); }
  catch (e: any) {
    simulated = "refused";
    const raw = e?.walk?.((x: any) => x?.data)?.data;
    try { reason = decodeErrorResult({ abi, data: typeof raw === "string" ? raw : raw?.data }).errorName; }
    catch { reason = e?.shortMessage ?? String(e); }
  }
  if (simulated !== expect) throw new Error(`"${what}": expected ${expect}, dry run says ${simulated} (${reason})`);
  const hash = await w.sendTransaction({ to, data, value, gas: 4_000_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const status = rc.status === "success" ? "success" : "refused";
  console.log(`${status === expect ? "ok  " : "BAD "} ${what}: ${status}${reason ? ` (${reason})` : ""} ${hash}`);
  if (status !== expect) throw new Error(`expected ${expect}`);
  steps.push({ what, expect, status, reason, tx: hash });
  save(); await sleep(2500);
  return rc;
}
const created = (rc: any, name: string, field: string): Hex => {
  for (const l of rc.logs) {
    try { const ev = decodeEventLog({ abi, data: l.data, topics: l.topics }); if (ev.eventName === name) return (ev.args as any)[field]; }
    catch { /* another event */ }
  }
  throw new Error(`no ${name} event`);
};
const u = { type: "uint256" } as const, a = { type: "address" } as const, b = { type: "bytes32" } as const;
const create = (registry: Hex, rehearsal: boolean) => encodeFunctionData({ abi, functionName: "createTreasury", args: [registry, E("0.5"), E("0.05"), 86400n, rehearsal, pk,
  signDigest(secretKey, keccak256(encodeAbiParameters([b, u, a, a, u, u, u, { type: "bool" }, b], [
    keccak256(stringToBytes("TripwireTreasuryCreate(uint256 chainId,address registry,address owner,uint256 capNormal,uint256 capDrill,uint256 period,bool rehearsal,bytes32 pqKeyHash)")),
    9800n, registry, me, E("0.5"), E("0.05"), 86400n, rehearsal, keccak256(pk)])))] });

const bytecode: Hex = JSON.parse(readFileSync("out/TripwireTreasuryFactory.sol/TripwireTreasuryFactory.json", "utf8")).bytecode.object;
const deployTx = await w.sendTransaction({ data: (bytecode + encodeAbiParameters([a], [canonical]).slice(2)) as Hex, gas: 5_500_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n });
const drc = await pub.waitForTransactionReceipt({ hash: deployTx, timeout: 120_000 });
if (drc.status !== "success" || !drc.contractAddress) throw new Error("factory deployment failed");
const factory = drc.contractAddress;
out.TripwireTreasuryFactory = { address: factory, deployTx, deployBlock: Number(drc.blockNumber) };
save(); await sleep(2500);
console.log("factory", factory, "canonical:", await pub.readContract({ address: factory, abi, functionName: "canonicalRegistry" }));

const T = created(await send("A production treasury is created on the canonical registry, with a 0.2 QOR deposit", "success", factory, create(canonical, false), E("0.2")), "TreasuryCreated", "treasury");
out.ProductionTreasury = { address: T };
const R = created(await send("The factory creates a rehearsal registry", "success", factory, encodeFunctionData({ abi, functionName: "createRehearsalRegistry", args: [me] })), "RehearsalRegistryCreated", "registry");
out.RehearsalRegistry = { address: R };
await send("A production treasury on that rehearsal registry is refused", "refused", factory, create(R, false));
await send("A rehearsal treasury on the canonical registry is refused", "refused", factory, create(canonical, true));
const old = JSON.parse(readFileSync("deployments/treasury-rehearsal.json", "utf8")).registry as Hex | undefined;
if (old) await send("A rehearsal treasury on a registry this factory did not make is refused", "refused", factory, create(old, true));
const RT = created(await send("A rehearsal treasury on the factory's own rehearsal registry is created", "success", factory, create(R, true)), "TreasuryCreated", "treasury");
out.RehearsalTreasury = { address: RT };

for (const s of steps) s.nativeTx = await nativeHash(s.tx);
out.TripwireTreasuryFactory.nativeTx = await nativeHash(deployTx);
out.generatedAt = new Date().toISOString();
save();
console.log(`done: ${steps.length} steps`);
