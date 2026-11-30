import {
  createWalletClient, encodeFunctionData, formatEther, http, parseAbi, parseEther, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import deploymentFile from "../../deployments/drain-demo.json";
import { diana, nativeHash, pub, txUrl } from "./chain";
import { h, link, sectionHeading, type Child } from "./dom";
import {
  classifyTransaction, decodeFailure, explainRefusal, isBudgetRefusal, tallyAttempts,
  type AttemptTally, type TransactionOutcome, type TxSearchPage,
} from "./rob-model";

type DemoDeployment = {
  chainId: number;
  demoAccount: { address: Hex; qor1: string; privateKey: Hex };
  treasury: Hex;
  cap: string;
  period: number;
  guardian: Hex;
};

const deployment = deploymentFile as unknown as DemoDeployment;
export const robTreasury = deployment.treasury;
const treasuryAbi = parseAbi([
  "function caps(address token) view returns (uint128 normal, uint128 drill)",
  "function remainingAllowance(address token) view returns (uint256)",
  "function frozen() view returns (bool)",
  "function level() view returns (uint8)",
  "function spend(address token, address to, uint256 amount)",
  "function setOwnerPQ(address newOwner, (uint256 deadline, bytes[] pubkeys, bytes[] sigs) auth)",
  "function setCapPQ(address token, uint128 capNormal, uint128 capDrill, (uint256 deadline, bytes[] pubkeys, bytes[] sigs) auth)",
  "function freeze()",
]);
const NATIVE: Hex = "0x0000000000000000000000000000000000000000";
const DEAD: Hex = "0x000000000000000000000000000000000000dEaD";
const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
// The fee follows the chain: the base fee plus a quarter, never below the 110 gwei the
// maintenance job budgets each attempt at. A fixed fee would fail once the base fee passed it.
const FEE_FLOOR = 110_000_000_000n;
const GAS = 150_000n;
async function currentFee() {
  try { const base = (await pub.getBlock()).baseFeePerGas ?? 0n; const fee = base + base / 4n; return fee > FEE_FLOOR ? fee : FEE_FLOOR; }
  catch { return FEE_FLOOR; }
}
const gasBudgetUqor = (fee: bigint) => (GAS * fee + 999_999_999_999n) / 1_000_000_000_000n;
const MAX_PAGES = 10;
const BUDGET_NOTICE = "QoreChain is not taking new transactions from this key right now: its sending allowance is used up. It refills automatically. Your attempts below still ask the contract, and show you its answer.";
const read = <T>(functionName: string, args: unknown[] = []) =>
  pub.readContract({ address: deployment.treasury, abi: treasuryAbi, functionName, args } as never) as Promise<T>;
const qor = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString("en", { maximumFractionDigits: 4 })} QOR`;
const uqor = (value: string | number | bigint) => `${(Number(value) / 1_000_000).toLocaleString("en", { maximumFractionDigits: 4 })} QOR`;

// ---------------------------------------------------------------- live state, shared by the hero and the Rob section
export type RobState = { balance: bigint; cap: bigint; remaining: bigint; frozen: boolean; level: number; tally?: AttemptTally; tallyCapped?: boolean };
type Listener = (state: RobState | Error) => void;
const listeners = new Set<Listener>();
let last: RobState | Error | undefined;
export function onRobState(f: Listener) { listeners.add(f); if (last) f(last); }

/** Reads every EVM transaction the published key has sent, newest first, up to MAX_PAGES pages of 100. */
async function readTally(): Promise<{ tally: AttemptTally; capped: boolean }> {
  const query = encodeURIComponent(`"message.sender='${deployment.demoAccount.qor1}'"`);
  const pages: TxSearchPage[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetch(`${RPC}/tx_search?query=${query}&per_page=100&page=${page}&order_by=%22desc%22`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json() as TxSearchPage;
    pages.push(body);
    const total = Number(body.result?.total_count ?? 0);
    if (page * 100 >= total) return { tally: tallyAttempts(pages), capped: false };
  }
  return { tally: tallyAttempts(pages), capped: true };
}

export async function loadRobState() {
  try {
    const [balance, caps, remaining, frozen, level] = await Promise.all([
      pub.getBalance({ address: deployment.treasury }),
      read<readonly [bigint, bigint]>("caps", [NATIVE]),
      read<bigint>("remainingAllowance", [NATIVE]),
      read<boolean>("frozen"),
      read<number>("level"),
    ]);
    const state: RobState = { balance, cap: caps[0], remaining, frozen, level };
    try { const t = await readTally(); state.tally = t.tally; state.tallyCapped = t.capped; } catch { /* the count is extra; the state still shows */ }
    last = state;
  } catch (e) {
    last = e instanceof Error ? e : new Error(String(e));
  }
  for (const f of listeners) f(last);
}

export const refusedText = (s: RobState) => s.tally ? `${s.tally.refused.toLocaleString("en")}${s.tallyCapped ? "+" : ""}` : "–";

// ---------------------------------------------------------------- the section
type LogEntry = { label: string; outcome: TransactionOutcome; contractAnswer?: string; receipt?: string };
const sessionLog: LogEntry[] = [];

function outcomeLine({ outcome, contractAnswer, receipt }: LogEntry) {
  const hash = "hash" in outcome ? outcome.hash : undefined;
  const block = "block" in outcome ? outcome.block : undefined;
  const lines: Child[] = [];
  if (outcome.type === "accepted") lines.push(h("b", {}, "Got through. "), "It was inside the daily limit, so the contract paid it, to the burn address.");
  else if (outcome.type === "reverted on chain") lines.push(h("b", {}, "Refused by the contract: "), outcome.reason.replace(/^Refused by the treasury's limit \(OverCap\): /, "over the daily limit (OverCap). "), ".");
  else if (outcome.type === "refused before inclusion") {
    lines.push(h("b", {}, "Not sent. "), outcome.reason);
    if (contractAnswer) lines.push(h("div", { class: "rob-answer" }, h("b", {}, "The contract's answer to the same transaction: "), contractAnswer, " (a live check of the contract, not a receipt)."));
  } else lines.push(h("b", {}, "Sent; still waiting for the receipt. "), outcome.reason);
  return h("div", { class: `rob-outcome ${outcome.type === "accepted" ? "ok" : "no"}` }, ...lines,
    receipt ? h("div", { class: "rob-hash" }, link(txUrl(receipt), "Open the receipt in the explorer (choose Testnet)")) : null,
    hash ? h("div", { class: "mono rob-hash" }, `EVM ${hash}${block ? ` · block ${block}` : ""}`) : null);
}

export function robDemoSection() {
  const statusBox = h("div", { role: "status", "aria-live": "polite" }, h("p", { class: "note" }, "Reading the treasury from QoreChain…"));
  const counter = h("p", { class: "rob-counter", role: "status", "aria-live": "polite" });
  const windowBox = h("p", { class: "note" });
  const budgetNotice = h("p", { class: "rob-budget-note", role: "status", "aria-live": "polite" });
  const copyStatus = h("span", { class: "note", role: "status", "aria-live": "polite" });
  const amount = h("input", { id: "rob-amount", type: "text", value: "0.05", inputmode: "decimal", autocomplete: "off" });
  const session = h("div", { class: "rob-log", "aria-live": "polite" });

  function renderLog() {
    if (!sessionLog.length) return session.replaceChildren(h("p", { class: "note rob-empty" }, "No attempts yet. Each one sends a real transaction from the stolen key. The contract’s answer shows up on the card and here."));
    session.replaceChildren(...sessionLog.map((entry) =>
      h("article", { class: "card rob-log-entry" }, h("h3", {}, entry.label), outcomeLine(entry))));
  }

  onRobState((s) => {
    if (s instanceof Error) {
      statusBox.replaceChildren(h("p", { class: "result no" }, `Could not read the treasury from QoreChain: ${decodeFailure(s)}. `,
        h("button", { class: "ghost", onclick: () => void refreshAll() }, "Try again")));
      return;
    }
    const stat = (label: string, value: string, note?: string) =>
      h("div", { class: "card" }, h("div", { class: "rob-stat-label" }, label), h("strong", {}, value), note ? h("span", { class: "note" }, note) : null);
    statusBox.replaceChildren(h("div", { class: "grid rob-stats" },
      stat("Treasury balance", qor(s.balance)),
      stat("Daily limit", qor(s.cap), "for the everyday key"),
      stat("Spendable today", qor(s.remaining), s.remaining === 0n ? "today’s limit is used up" : "the most a thief can take now"),
      stat("Frozen", s.frozen ? "Yes" : "No", s.frozen ? "only the quantum-safe key can unfreeze" : s.level >= 2 ? "alarm tripped: everyday key stopped" : "")));
    counter.replaceChildren(s.tally
      ? h("span", {}, h("b", {}, refusedText(s)), " theft attempts blocked so far. Each one is a failed transaction on chain",
        s.tally.latestRefusal ? h("span", {}, " · ", link(txUrl(s.tally.latestRefusal.nativeHash), "latest receipt")) : null)
      : "The count of refused attempts could not be read right now.");
  });

  async function refreshWindow() {
    try {
      const response = await fetch(`${REST}/qorechain/pqc/v1/evm_window/${deployment.demoAccount.qor1}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw = await response.json() as Record<string, string | number | boolean | undefined>;
      const n = (a: string, b: string) => BigInt((raw[a] ?? raw[b] ?? 0) as string);
      const found = raw.found === true, live = raw.live === true;
      const blocks = n("remainingBlocks", "remaining_blocks"), txs = n("remainingTxs", "remaining_txs"), value = n("remainingValue", "remaining_value");
      windowBox.textContent = found ? `EVM window of the published key: ${blocks.toLocaleString()} blocks, ${txs.toLocaleString()} transactions and ${uqor(value.toString())} of value plus maximum fees left; targets: this treasury only.` : "EVM window of the published key: none open.";
      budgetNotice.textContent = !found || !live || blocks === 0n || txs === 0n || value < gasBudgetUqor(await currentFee()) ? BUDGET_NOTICE : "";
    } catch { windowBox.textContent = ""; }
  }
  const refreshAll = () => Promise.all([loadRobState(), refreshWindow()]);

  let activeOut: HTMLElement | undefined;
  async function attempt(label: string, to: Hex, data?: Hex, value = 0n, refusalAction: "elsewhere" | "treasury" = "treasury") {
    const out = activeOut;
    out?.replaceChildren(h("p", { class: "note" }, "Sending a real transaction from the stolen key and waiting for the contract’s answer…"));
    let simulationError: unknown;
    if (data) {
      try { await pub.call({ account: deployment.demoAccount.address, to, data, value }); }
      catch (error) { simulationError = error; }
    }
    let outcome: TransactionOutcome;
    try {
      const account = privateKeyToAccount(deployment.demoAccount.privateKey);
      const client = createWalletClient({ account, chain: diana, transport: http() });
      const hash = await client.sendTransaction({
        to, ...(data ? { data } : {}), value, gas: GAS, maxFeePerGas: await currentFee(), maxPriorityFeePerGas: 0n,
      });
      try {
        const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
        outcome = classifyTransaction({
          hash, block: Number(receipt.blockNumber), receiptStatus: receipt.status === "success" ? "success" : "reverted",
          error: simulationError,
        });
      } catch (error) {
        outcome = classifyTransaction({ hash, error });
      }
    } catch (error) {
      outcome = classifyTransaction({ error });
    }
    const entry: LogEntry = { label, outcome };
    if (outcome.type === "refused before inclusion") {
      const node = outcome.reason;
      entry.outcome = { ...outcome, reason: explainRefusal(refusalAction, node) };
      if (data) entry.contractAnswer = simulationError ? `refused: ${decodeFailure(simulationError)}` : "it would have accepted this one, inside the limit";
      if (isBudgetRefusal(node)) budgetNotice.textContent = BUDGET_NOTICE;
    }
    sessionLog.unshift(entry);
    sessionLog.splice(8);
    renderLog();
    out?.replaceChildren(outcomeLine(entry));
    const hash = "hash" in outcome ? outcome.hash : undefined;
    if (hash && outcome.type !== "pending") {
      entry.receipt = (await nativeHash(hash)) ?? undefined;
      renderLog();
      out?.replaceChildren(outcomeLine(entry));
    }
    await refreshAll();
  }

  function emptyAuth() {
    return { deadline: BigInt(Math.floor(Date.now() / 1000) + 3600), pubkeys: [] as Hex[], sigs: [] as Hex[] };
  }

  function runButton(label: string, action: () => Promise<void>, className = "") {
    return h("button", { class: className, onclick: async (event: Event) => {
      const button = event.currentTarget as HTMLButtonElement;
      if (button.getAttribute("aria-disabled") === "true") return;
      button.setAttribute("aria-disabled", "true");
      activeOut = button.closest(".card")?.querySelector<HTMLElement>(".rob-card-result") ?? undefined;
      const text = button.textContent;
      button.textContent = "Sending…";
      try { await action(); }
      finally { button.removeAttribute("aria-disabled"); button.textContent = text; }
    } }, label);
  }

  const copyKey = h("button", { class: "ghost", onclick: async () => {
    try {
      await navigator.clipboard.writeText(deployment.demoAccount.privateKey);
      copyStatus.textContent = "Copied. Use it in any tool you like.";
    } catch { copyStatus.textContent = "This browser blocked the clipboard. Select the key above and copy it."; }
  } }, "Copy the key");

  const card = (title: string, text: string, ...rest: Child[]) => h("div", { class: "card" }, h("h3", {}, title), h("p", {}, text), ...rest,
    h("div", { class: "rob-card-result", role: "status", "aria-live": "polite" }));
  const actionGrid = h("div", { class: "grid rob-actions" },
    card("Take a little", "This one can work, and that’s the point: a thief gets the daily limit and not a coin more. Once today’s limit is gone, it’s refused too.",
      h("label", { for: "rob-amount" }, "Amount in QOR"), amount,
      runButton("Take it", async () => {
        const text = amount.value.trim();
        if (!/^\d{1,12}(\.\d{1,18})?$/.test(text) || parseEther(text) <= 0n) {
          sessionLog.unshift({ label: "Take a little", outcome: { type: "refused before inclusion", reason: "Enter an amount above zero, like 0.05." } });
          renderLog();
          return;
        }
        await attempt(`Take ${text} QOR`, deployment.treasury,
          encodeFunctionData({ abi: treasuryAbi, functionName: "spend", args: [NATIVE, DEAD, parseEther(text)] }));
      })),
    card("Take everything", "Grab the whole balance with the stolen key. Anything over the daily limit needs the quantum-safe key, and you don’t have it.",
      runButton("Take everything", async () => {
        const balance = await pub.getBalance({ address: deployment.treasury });
        await attempt(balance ? `Take all ${qor(balance)}` : "Take everything", deployment.treasury,
          encodeFunctionData({ abi: treasuryAbi, functionName: "spend", args: [NATIVE, DEAD, balance] }));
      })),
    card("Make yourself the owner", "Skip the limit and take over the treasury instead. Changing the owner needs the quantum-safe key.",
      runButton("Become the owner", () => attempt("Make myself the owner", deployment.treasury,
        encodeFunctionData({ abi: treasuryAbi, functionName: "setOwnerPQ", args: [deployment.demoAccount.address, emptyAuth()] })))),
    card("Raise the limit", "Lift the daily limit to 1 QOR so you can take more. Changing a limit needs the quantum-safe key too.",
      runButton("Raise it to 1 QOR", () => attempt("Raise the daily limit to 1 QOR", deployment.treasury,
        encodeFunctionData({ abi: treasuryAbi, functionName: "setCapPQ", args: [NATIVE, parseEther("1"), parseEther("1"), emptyAuth()] })))),
    card("Freeze it", "Whoever holds the everyday key can freeze the treasury. That’s how an owner stops a theft fast. Then even small payments fail until the quantum-safe key lifts it, which our maintenance job does for this demo.",
      runButton("Freeze it", () => attempt("Freeze the treasury", deployment.treasury, encodeFunctionData({ abi: treasuryAbi, functionName: "freeze" })))),
    card("Move the key’s own coins", "Forget the treasury and drain the stolen account itself. QoreChain blocks it before any contract runs: this key may only talk to this treasury.",
      runButton("Send 0.01 QOR away", () => attempt("Send 0.01 QOR to another address", DEAD, undefined, parseEther("0.01"), "elsewhere"))));

  renderLog();
  void refreshAll();
  return h("section", { id: "rob", class: "rob-section" },
    sectionHeading("Try the attack", "A live treasury on QoreChain’s testnet, with its everyday key posted below. You’re the thief. Take everything, make yourself the owner, raise the limit. Each attempt is a real transaction and the contract decides. Anything that gets out goes to a burn address."),
    statusBox,
    counter,
    budgetNotice,
    actionGrid,
    h("h3", { class: "rob-log-title" }, "Your attempts"),
    session,
    h("div", { class: "card rob-key-card" },
      h("h3", {}, "The stolen everyday key"),
      h("p", {}, "Rather use your own tools? Copy the key and attack from anywhere: a script, a wallet, a block explorer. Only this test treasury uses it."),
      h("code", { class: "rob-key" }, deployment.demoAccount.privateKey),
      h("div", { class: "row rob-copy-row" }, copyKey, copyStatus),
      h("p", { class: "note" }, "Treasury ", link(`https://explore.qore.network/address/${deployment.treasury}`, deployment.treasury), " (in the explorer, choose Testnet).")),
    h("details", { class: "tech-details" }, h("summary", {}, "Under the hood"),
      h("p", {}, `The published key is a secp256k1 key and the treasury's owner. TripwireTreasury lets it call spend() only within a cap of ${qor(BigInt(deployment.cap))} per ${deployment.period.toLocaleString("en")}-second period (it reverts with OverCap above that). setOwnerPQ, setCapPQ and unfreezePQ need ML-DSA-87 signatures that the contract checks with QoreChain's pqcVerify precompile at 0x…0a01; with none supplied they revert with TooFewSignatures. The key's EVM window is scoped to this treasury, so a plain transfer is refused by the chain before inclusion.`),
      h("p", {}, "The refusal count reads every transaction this key has sent from QoreChain's public tx_search index: a reverted EVM transaction from this key can only be the treasury refusing it. A GitHub Action reopens the key's window and lifts a freeze with the treasury's ML-DSA-87 key. Reverted transactions are on chain with a receipt; a refusal before inclusion has none."),
      windowBox,
      h("div", { class: "rob-refresh" }, runButton("Refresh the live numbers", async () => { await refreshAll(); }, "ghost"))));
}
