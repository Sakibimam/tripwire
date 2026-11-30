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
//   WATCH_STATE_FILE    a file that remembers the next block to read, so a scheduled run picks
//                       up where the last one stopped. It is only moved forward once every alert
//                       up to that block has been delivered.
//   ALERT_WEBHOOK_URL   if set, each alert is also POSTed there as JSON: {"text": ...} for Slack
//                       and most others, {"content": ...} for a Discord webhook
//   TELEGRAM_BOT_TOKEN  with TELEGRAM_CHAT_ID, the alerts of each pass are also sent as one Telegram
//   TELEGRAM_CHAT_ID    message from that bot to that chat. The person must have sent the bot
//                       /start first; Telegram does not let a bot write to anyone who has not.
//   WATCH_REQUIRE_DELIVERY=1  fail instead of only printing when no destination is configured
//   ALERT_GITHUB_REPO   if set (owner/name) with GITHUB_TOKEN, the alerts of each pass are also
//                       opened as one GitHub issue there, which GitHub emails to the repository's
//                       watchers
//   WATCH_GUARDIAN_KEY  if set, and this account is the treasury's guardian, the watcher calls
//                       freeze() on an urgent alert. The account needs an open EVM window.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createWalletClient, formatEther, http, parseAbi, type Hex, type Log } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { diana, pub } from "./lib";
import { failedEvmTxs, searchSender, toQor1, topHeight } from "./probe";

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
  "function owner() view returns (address)",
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

const NATIVE_RPC = process.env.QORE_RPC_URL?.trim() || "https://rpc-testnet.qore.host";
/** The explorer indexes a transaction by its native hash, not its EVM hash. */
async function receiptUrl(evmHash: Hex): Promise<string> {
  try {
    const q = encodeURIComponent(`"ethereum_tx.ethereumTxHash='${evmHash}'"`);
    const r = (await (await fetch(`${NATIVE_RPC}/tx_search?query=${q}`)).json()) as { result?: { txs?: { hash: string }[] } };
    const h = r.result?.txs?.[0]?.hash;
    if (h) return `${diana.blockExplorers.default.url}/tx/${h} (choose Testnet)`;
  } catch { /* fall back to the EVM hash */ }
  return `EVM transaction ${evmHash}`;
}

/** POST with three tries. Throws if the destination never accepts it, so the caller does not move on. */
async function post(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  let last = "";
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
      if (res.ok) return res;
      last = `answered ${res.status}`;
    } catch (e) { last = (e as Error).message; }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  throw new Error(`alert not delivered to ${new URL(url).host}: ${last}`);
}

/** One pass's alerts as Telegram messages, split so none exceeds Telegram's 4096-character limit. */
export function telegramMessages(lines: string[], limit = 3900): string[] {
  const out: string[] = [];
  let cur = "Tripwire watcher, QoreChain Diana (chain 9800)";
  for (const l of lines) {
    const line = l.length > limit - 100 ? `${l.slice(0, limit - 100)}…` : l;
    if (cur.length + line.length + 2 > limit) { out.push(cur); cur = "Tripwire watcher (continued)"; }
    cur += `\n\n${line}`;
  }
  out.push(cur);
  return out;
}

/** Deliver one pass's alerts everywhere configured. Throws if any destination refused them. */
async function deliver(alerts: Alert[]) {
  if (alerts.length === 0) return;
  const lines: string[] = [];
  for (const a of alerts) lines.push(`[${a.severity.toUpperCase()}] ${a.text} | ${a.contract} | block ${a.block} | ${await receiptUrl(a.tx)}`);
  for (const line of lines) console.log(line);
  const url = process.env.ALERT_WEBHOOK_URL?.trim();
  if (url) {
    const key = /discord(app)?\.com$/.test(new URL(url).hostname) ? "content" : "text";
    for (const line of lines) await post(url, { [key]: line });
  }
  const bot = process.env.TELEGRAM_BOT_TOKEN?.trim(), chat = process.env.TELEGRAM_CHAT_ID?.trim();
  if (bot && chat) {
    // post() names only the host when it fails, so the token in the URL never reaches the log.
    for (const text of telegramMessages(lines)) await post(`${process.env.TELEGRAM_API_URL?.trim() || "https://api.telegram.org"}/bot${bot}/sendMessage`, { chat_id: chat, text, disable_web_page_preview: true });
    console.log("[DELIVERED] Telegram");
  }
  const repo = process.env.ALERT_GITHUB_REPO?.trim(), token = process.env.GITHUB_TOKEN?.trim();
  if (process.env.WATCH_REQUIRE_DELIVERY === "1" && !url && !(bot && chat) && !(repo && token)) throw new Error("alert not delivered: no destination is configured");
  if (repo && token) {
    const worst = alerts.some((a) => a.severity === "urgent") ? "urgent" : alerts.some((a) => a.severity === "warning") ? "warning" : "info";
    const title = `Tripwire ${worst}: ${alerts[0].text}${alerts.length > 1 ? ` (+${alerts.length - 1} more)` : ""}`.slice(0, 240);
    const body = `The Tripwire watcher read ${alerts.length === 1 ? "this event" : "these events"} on QoreChain Diana (chain 9800):\n\n${lines.map((l) => `- ${l}`).join("\n")}\n\nIf you did not expect this, freeze the treasury's everyday key from the web app, then replace the owner or guardian with the post-quantum keys.`;
    const res = await post(`https://api.github.com/repos/${repo}/issues`, { title, body },
      { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "tripwire-watcher" });
    console.log(`[DELIVERED] GitHub issue ${((await res.json()) as { html_url?: string }).html_url}`);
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

  // Probe alarm: the everyday (owner) key of each watched treasury, looked up in the native index.
  const owners = new Map<Hex, string>();
  for (const v of vaults) {
    try { owners.set(v, toQor1(await pub.readContract({ address: v, abi: readAbi, functionName: "owner" }))); } catch { /* not a treasury or vault with an owner */ }
  }
  const stateFile = process.env.WATCH_STATE_FILE?.trim();
  const state = stateFile && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) as { next?: string; probe?: Record<string, number> } : {};
  const saved = state.next;
  const probeFrom: Record<string, number> = { ...(state.probe ?? {}) };
  for (const [v, q] of owners) {
    if (probeFrom[v] !== undefined || process.env.WATCH_FROM_BLOCK) continue;
    try { probeFrom[v] = topHeight(await searchSender(NATIVE_RPC, q)); } catch { probeFrom[v] = 0; }
  }
  let next = process.env.WATCH_FROM_BLOCK ? BigInt(process.env.WATCH_FROM_BLOCK) : saved ? BigInt(saved) : await pub.getBlockNumber();
  const once = process.env.WATCH_ONCE === "1";
  const interval = Number(process.env.WATCH_INTERVAL_MS ?? 5000);
  const CHUNK = 2000n;
  console.log(`Watching ${vaults.length} vault(s) and ${registries.size} registry(ies) from block ${next}${saved && !process.env.WATCH_FROM_BLOCK ? " (resumed)" : ""}`);

  for (;;) {
    try {
      const head = await pub.getBlockNumber();
      while (next <= head) {
        const to = next + CHUNK - 1n > head ? head : next + CHUNK - 1n;
        const logs = await pub.getContractEvents({ address: addresses, abi, fromBlock: next, toBlock: to, strict: true });
        const alerts: Alert[] = [];
        const urgent = new Set<Hex>();
        for (const log of logs as (Log & { eventName: string; args: Record<string, any> })[]) {
          const contract = log.address.toLowerCase() as Hex;
          const d = describe(log.eventName, log.args, registries.has(contract));
          alerts.push({ ...d, contract, tx: log.transactionHash!, block: log.blockNumber! });
          if (d.severity === "urgent") for (const v of vaults) if (v === contract || registryOf.get(v) === contract) urgent.add(v);
        }
        // Freeze first: it is the part that limits a loss. Then deliver; the position only moves
        // once delivery succeeded, so an alert that could not be sent is sent again next time.
        const probed: Record<string, number> = {};
        for (const [v, q] of owners) {
          let page;
          try { page = await searchSender(NATIVE_RPC, q); } catch (e) { console.error(`[PROBE] ${(e as Error).message}`); continue; }
          for (const p of failedEvmTxs(page, probeFrom[v] ?? 0)) {
            probed[v] = Math.max(probed[v] ?? 0, p.height);
            const tx = await pub.getTransaction({ hash: p.evmHash }).catch(() => undefined);
            if (tx?.to?.toLowerCase() !== v) continue;
            alerts.push({ severity: "urgent", contract: v, tx: p.evmHash, block: BigInt(p.height),
              text: "The everyday key sent a transaction this treasury refused. Someone may be testing a stolen key" });
            urgent.add(v);
          }
        }
        for (const v of urgent) await freezeIfGuardian(v);
        await deliver(alerts);
        Object.assign(probeFrom, probed);
        next = to + 1n;
        if (stateFile) writeFileSync(stateFile, JSON.stringify({ next: next.toString(), probe: probeFrom }) + "\n");
      }
    } catch (e) {
      if (once) throw e;
      console.error(`[RETRY] ${(e as Error).message.split("\n")[0]}`);
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, interval));
  }
}

if (process.argv[1]?.endsWith("watch.ts")) main().catch((e) => { console.error(e); process.exit(1); });
