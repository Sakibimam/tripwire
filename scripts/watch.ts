// Watches Tripwire vaults and their canary registry on Diana and raises an alert for every
// event that moves funds or changes control. Works for TripwireVault and TripwireTreasury.
//
//   npx tsx scripts/watch.ts <vault> [<vault> ...]
//
// Environment:
//   WATCH_FROM_BLOCK    first block to read (default: the current block; set it to replay history)
//   WATCH_ONCE=1        read up to the current block, then exit
//   WATCH_INTERVAL_MS   poll interval (default 5000)
//   WATCH_KNOWN_TO      comma-separated recipients the treasury expects; an everyday-key
//                       payment to anyone else is raised as urgent
//   ALERT_WEBHOOK_URL   if set, each alert is also POSTed there as JSON {"text": ...}
//                       (the shape Slack and Discord webhooks accept)
//   WATCH_GUARDIAN_KEY  if set, and this account is the treasury's guardian, the watcher calls
//                       freeze() on an urgent alert. The account needs an open EVM window.
import { createWalletClient, formatEther, http, parseAbi, type Hex, type Log } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { diana, pub } from "./lib";

const abi = parseAbi([
  // TripwireVault
  "event Spent(address indexed to, uint256 amount, uint8 level, bool postQuantum, uint256 nonce)",
  "event PqKeyRotated(bytes32 indexed oldPqKeyHash, bytes32 indexed newPqKeyHash, uint256 nonce)",
  // TripwireTreasury
  "event Spent(address indexed token, address indexed to, uint256 amount, uint8 level, bool postQuantum, uint256 nonce)",
  "event Executed(address indexed target, uint256 value, bytes32 dataHash, uint256 nonce)",
  "event CapSet(address indexed token, uint256 capNormal, uint256 capDrill, uint256 nonce)",
  "event Frozen(address indexed by)",
  "event Unfrozen(uint256 nonce)",
  "event GuardianChanged(address indexed oldGuardian, address indexed newGuardian, uint256 nonce)",
  "event PqKeyAdded(bytes32 indexed pqKeyHash, uint256 nonce)",
  "event PqKeyRemoved(bytes32 indexed pqKeyHash, uint256 nonce)",
  "event ThresholdChanged(uint256 threshold, uint256 nonce)",
  // both
  "event OwnerChanged(address indexed oldOwner, address indexed newOwner, uint256 nonce)",
  "event AuthorisationCancelled(uint256 nonce)",
  // CanaryRegistry
  "event RungBroken(uint8 indexed level, address indexed breaker, uint256 timestamp)",
]);
const readAbi = parseAbi([
  "function registry() view returns (address)",
  "function guardian() view returns (address)",
  "function frozen() view returns (bool)",
  "function freeze()",
]);

type Severity = "info" | "warning" | "urgent";
export type Alert = { severity: Severity; text: string; contract: Hex; tx: Hex; block: bigint };

const NATIVE = "0x0000000000000000000000000000000000000000";
const known = new Set(
  (process.env.WATCH_KNOWN_TO ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
);

/** Turn one decoded event into an alert. Exported so it can be tested without a chain. */
export function describe(name: string, a: Record<string, any>, isRegistry: boolean): { severity: Severity; text: string } {
  const asset = (t?: string) => (!t || t.toLowerCase() === NATIVE ? "QOR" : `token ${t}`);
  switch (name) {
    case "Spent": {
      const what = `${formatEther(a.amount)} ${asset(a.token)} to ${a.to}`;
      if (a.postQuantum) return { severity: "info", text: `Post-quantum key sent ${what}` };
      const stranger = known.size > 0 && !known.has(String(a.to).toLowerCase());
      return {
        severity: stranger ? "urgent" : "warning",
        text: `Everyday key sent ${what}${stranger ? " (recipient not on the expected list)" : ""}`,
      };
    }
    case "Executed":
      return { severity: "warning", text: `Post-quantum key called ${a.target} with ${formatEther(a.value)} QOR` };
    case "CapSet":
      return { severity: "warning", text: `Limit for ${asset(a.token)} set to ${formatEther(a.capNormal)} (drill ${formatEther(a.capDrill)})` };
    case "Frozen":
      return { severity: "warning", text: `Everyday key frozen by ${a.by}` };
    case "Unfrozen":
      return { severity: "warning", text: "Freeze lifted by the post-quantum key" };
    case "OwnerChanged":
      return { severity: "warning", text: `Owner changed from ${a.oldOwner} to ${a.newOwner}` };
    case "GuardianChanged":
      return { severity: "warning", text: `Guardian changed from ${a.oldGuardian} to ${a.newGuardian}` };
    case "PqKeyRotated":
      return { severity: "warning", text: `Post-quantum key replaced (${a.newPqKeyHash})` };
    case "PqKeyAdded":
      return { severity: "warning", text: `Post-quantum key added (${a.pqKeyHash})` };
    case "PqKeyRemoved":
      return { severity: "warning", text: `Post-quantum key removed (${a.pqKeyHash})` };
    case "ThresholdChanged":
      return { severity: "warning", text: `Post-quantum signatures required is now ${a.threshold}` };
    case "AuthorisationCancelled":
      return { severity: "info", text: "An outstanding post-quantum authorisation was cancelled" };
    case "RungBroken":
      return isRegistry
        ? { severity: "urgent", text: `Canary level raised to ${a.level} by ${a.breaker}: everyday-key limits have tightened` }
        : { severity: "info", text: "RungBroken from a non-registry contract" };
    default:
      return { severity: "info", text: name };
  }
}

async function send(alert: Alert) {
  const line = `[${alert.severity.toUpperCase()}] ${alert.text} | ${alert.contract} | block ${alert.block} | ${diana.blockExplorers.default.url}/tx/${alert.tx}`;
  console.log(line);
  const url = process.env.ALERT_WEBHOOK_URL?.trim();
  if (!url) return;
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: line }) });
    if (!res.ok) console.error(`webhook answered ${res.status}`);
  } catch (e) {
    console.error(`webhook failed: ${(e as Error).message}`);
  }
}

async function freezeIfGuardian(vault: Hex) {
  const key = process.env.WATCH_GUARDIAN_KEY?.trim();
  if (!key) return;
  const account = privateKeyToAccount(key as Hex);
  try {
    const [guardian, frozen] = await Promise.all([
      pub.readContract({ address: vault, abi: readAbi, functionName: "guardian" }),
      pub.readContract({ address: vault, abi: readAbi, functionName: "frozen" }),
    ]);
    if (frozen || guardian.toLowerCase() !== account.address.toLowerCase()) return;
    const hash = await createWalletClient({ account, chain: diana, transport: http() }).writeContract({
      address: vault, abi: readAbi, functionName: "freeze",
    });
    console.log(`[ACTION] freeze() sent for ${vault}: ${hash}`);
  } catch (e) {
    // TripwireVault has no guardian; a closed EVM window also lands here.
    console.error(`[ACTION] could not freeze ${vault}: ${(e as Error).message.split("\n")[0]}`);
  }
}

async function main() {
  const vaults = process.argv.slice(2).map((v) => v.toLowerCase() as Hex);
  if (vaults.length === 0) throw new Error("usage: npx tsx scripts/watch.ts <vault> [<vault> ...]");

  const registryOf = new Map<Hex, Hex>();
  for (const v of vaults) {
    const r = await pub.readContract({ address: v, abi: readAbi, functionName: "registry" });
    registryOf.set(v, r.toLowerCase() as Hex);
  }
  const registries = new Set(registryOf.values());
  const addresses = [...vaults, ...registries];

  let next = process.env.WATCH_FROM_BLOCK ? BigInt(process.env.WATCH_FROM_BLOCK) : await pub.getBlockNumber();
  const once = process.env.WATCH_ONCE === "1";
  const interval = Number(process.env.WATCH_INTERVAL_MS ?? 5000);
  const CHUNK = 2000n;
  console.log(`Watching ${vaults.length} vault(s) and ${registries.size} registry(ies) from block ${next}`);

  for (;;) {
    const head = await pub.getBlockNumber();
    while (next <= head) {
      const to = next + CHUNK - 1n > head ? head : next + CHUNK - 1n;
      const logs = await pub.getContractEvents({ address: addresses, abi, fromBlock: next, toBlock: to, strict: true });
      for (const log of logs as (Log & { eventName: string; args: Record<string, any> })[]) {
        const contract = log.address.toLowerCase() as Hex;
        const isRegistry = registries.has(contract);
        const d = describe(log.eventName, log.args, isRegistry);
        await send({ ...d, contract, tx: log.transactionHash!, block: log.blockNumber! });
        if (d.severity !== "urgent") continue;
        for (const v of vaults) if (v === contract || registryOf.get(v) === contract) await freezeIfGuardian(v);
      }
      next = to + 1n;
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, interval));
  }
}

if (process.argv[1]?.endsWith("watch.ts")) main().catch((e) => { console.error(e); process.exit(1); });
