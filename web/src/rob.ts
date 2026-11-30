import {
  createWalletClient, encodeFunctionData, formatEther, http, parseAbi, parseEther, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import deploymentFile from "../../deployments/drain-demo.json";
import { diana, pub } from "./chain";
import { h, link, sectionHeading } from "./dom";
import { classifyTransaction, decodeFailure, explainRefusal, isBudgetRefusal, type TransactionOutcome } from "./rob-model";

type DemoDeployment = {
  chainId: number;
  demoAccount: { address: Hex; qor1: string; privateKey: Hex };
  treasury: Hex;
  cap: string;
  period: number;
  guardian: Hex;
};

const deployment = deploymentFile as unknown as DemoDeployment;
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
const FEE = 110_000_000_000n;
const GAS = 150_000n;
const GAS_BUDGET_UQOR = (GAS * FEE + 999_999_999_999n) / 1_000_000_000_000n;
const BUDGET_NOTICE = "The stolen key's EVM window budget is used up; maintenance checks every 20 minutes and can reopen an exhausted window after the hourly cooldown.";
const read = <T>(functionName: string, args: unknown[] = []) =>
  pub.readContract({ address: deployment.treasury, abi: treasuryAbi, functionName, args } as never) as Promise<T>;
const qor = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString("en", { maximumFractionDigits: 4 })} QOR`;
const uqor = (value: string | number | bigint) => `${(Number(value) / 1_000_000).toLocaleString("en", { maximumFractionDigits: 4 })} QOR`;

type LogEntry = { label: string; outcome: TransactionOutcome };
const sessionLog: LogEntry[] = [];

function outcomeLine(outcome: TransactionOutcome) {
  const hash = "hash" in outcome ? outcome.hash : undefined;
  const block = "block" in outcome ? outcome.block : undefined;
  const status = outcome.type === "accepted" ? "Accepted" : outcome.type === "reverted on chain"
    ? "Reverted on chain" : outcome.type === "refused before inclusion" ? "Refused before inclusion" : "Sent; receipt pending";
  return h("div", { class: `rob-outcome ${outcome.type === "accepted" ? "ok" : "no"}` },
    h("b", {}, `${status}. `),
    outcome.type === "reverted on chain" || outcome.type === "refused before inclusion" || outcome.type === "pending"
      ? outcome.reason : outcome.block ? `Included in block ${outcome.block}.` : "Transaction accepted.",
    hash ? h("div", { class: "mono rob-hash" }, `EVM ${hash}${block ? ` · block ${block}` : ""}`) : null);
}

export function robDemoSection() {
  const statusBox = h("div", { role: "status", "aria-live": "polite" });
  const windowBox = h("div", { class: "rob-window", role: "status", "aria-live": "polite" });
  const budgetNotice = h("p", { class: "rob-budget-note", role: "status", "aria-live": "polite" });
  const copyStatus = h("span", { class: "note", role: "status", "aria-live": "polite" });
  const amount = h("input", { id: "rob-amount", type: "text", value: "0.05", inputmode: "decimal", "aria-label": "Amount in QOR" });
  const session = h("div", { class: "rob-log", "aria-live": "polite" });
  let lastWindow: { found: boolean; live: boolean; remainingBlocks: bigint; remainingTxs: bigint; remainingValue: bigint } | undefined;

  function renderLog() {
    session.replaceChildren(...sessionLog.map(({ label, outcome }) =>
      h("article", { class: "card rob-log-entry" }, h("h3", {}, label), outcomeLine(outcome))));
  }

  async function refreshStatus() {
    if (BigInt(deployment.treasury) === 0n) {
      statusBox.replaceChildren(h("p", { class: "note" }, "Treasury deployment has not been run yet."));
      return;
    }
    try {
      const [balance, caps, remaining, frozen, level] = await Promise.all([
        pub.getBalance({ address: deployment.treasury }),
        read<readonly [bigint, bigint]>("caps", [NATIVE]),
        read<bigint>("remainingAllowance", [NATIVE]),
        read<boolean>("frozen"),
        read<number>("level"),
      ]);
      const [capNormal] = caps;
      statusBox.replaceChildren(h("div", { class: "grid rob-stats" },
        h("div", { class: "card" }, h("div", { class: "rob-stat-label" }, "Treasury balance"), h("strong", {}, qor(balance))),
        h("div", { class: "card" }, h("div", { class: "rob-stat-label" }, "Everyday-key limit"), h("strong", {}, qor(capNormal)), h("span", { class: "note" }, `${qor(remaining)} left in this 24-hour period`)),
        h("div", { class: "card" }, h("div", { class: "rob-stat-label" }, "Frozen"), h("strong", {}, frozen ? "Yes" : "No")),
        h("div", { class: "card" }, h("div", { class: "rob-stat-label" }, "Level"), h("strong", {}, String(level)))));
      budgetNotice.textContent = "";
      try {
        const response = await fetch(`${REST}/qorechain/pqc/v1/evm_window/${deployment.demoAccount.qor1}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const raw = await response.json() as {
          found?: boolean; live?: boolean; remainingBlocks?: string | number | bigint;
          remaining_blocks?: string | number | bigint; remainingTxs?: string | number | bigint;
          remaining_txs?: string | number | bigint; remainingValue?: string | number | bigint;
          remaining_value?: string | number | bigint;
        };
        lastWindow = {
          found: raw.found === true,
          live: raw.live === true,
          remainingBlocks: BigInt(raw.remainingBlocks ?? raw.remaining_blocks ?? 0),
          remainingTxs: BigInt(raw.remainingTxs ?? raw.remaining_txs ?? 0),
          remainingValue: BigInt(raw.remainingValue ?? raw.remaining_value ?? 0),
        };
        if (!lastWindow?.found) {
          windowBox.textContent = "EVM window: none.";
          budgetNotice.textContent = BUDGET_NOTICE;
        } else {
          windowBox.textContent = `EVM window: ${lastWindow.remainingBlocks.toLocaleString()} blocks · ${lastWindow.remainingTxs.toLocaleString()} transactions · ${uqor(lastWindow.remainingValue.toString())} value left.`;
          if (!lastWindow.live || lastWindow.remainingBlocks === 0n || lastWindow.remainingTxs === 0n || lastWindow.remainingValue < GAS_BUDGET_UQOR) {
            budgetNotice.textContent = BUDGET_NOTICE;
          }
        }
      } catch {
        lastWindow = undefined;
        windowBox.replaceChildren();
      }
    } catch (error) {
      statusBox.replaceChildren(h("p", { class: "note" }, `Could not read the Diana treasury: ${decodeFailure(error)}`));
    }
  }

  async function attempt(label: string, to: Hex, data?: Hex, value = 0n, refusalAction: "elsewhere" | "treasury" = "treasury") {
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
        to, ...(data ? { data } : {}), value, gas: GAS, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n,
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
    let refusalNodeMessage: string | undefined;
    if (outcome.type === "refused before inclusion") {
      refusalNodeMessage = outcome.reason;
      outcome = { ...outcome, reason: explainRefusal(refusalAction, refusalNodeMessage) };
    }
    sessionLog.unshift({ label, outcome });
    sessionLog.splice(8);
    renderLog();
    if (refusalNodeMessage !== undefined && isBudgetRefusal(refusalNodeMessage)) {
      budgetNotice.textContent = BUDGET_NOTICE;
    }
    await refreshStatus();
  }

  function emptyAuth() {
    return { deadline: BigInt(Math.floor(Date.now() / 1000) + 3600), pubkeys: [] as Hex[], sigs: [] as Hex[] };
  }

  function runButton(label: string, action: () => Promise<void>, className = "") {
    return h("button", { class: className, onclick: async (event: Event) => {
      const button = event.currentTarget as HTMLButtonElement;
      if (button.getAttribute("aria-disabled") === "true") return;
      button.setAttribute("aria-disabled", "true");
      try { await action(); }
      finally { button.removeAttribute("aria-disabled"); }
    } }, label);
  }

  const copyKey = h("button", { class: "ghost", onclick: async () => {
    try {
      await navigator.clipboard.writeText(deployment.demoAccount.privateKey);
      copyStatus.textContent = "Copied.";
    } catch { copyStatus.textContent = "Clipboard access is unavailable in this browser."; }
  } }, "Copy key");

  const actionGrid = h("div", { class: "grid rob-actions" },
    h("div", { class: "card" }, h("h3", {}, "Take X QOR"), h("label", { for: "rob-amount" }, "Amount"), amount,
      h("p", { class: "note" }, `Always sent to ${DEAD}.`),
      runButton("Take X QOR", async () => {
        const text = amount.value.trim();
        if (!/^\d{1,12}(\.\d{1,18})?$/.test(text) || parseEther(text) <= 0n) {
          sessionLog.unshift({ label: "Take X QOR", outcome: { type: "refused before inclusion", reason: "Enter a positive QOR amount, such as 0.05." } });
          renderLog();
          return;
        }
        await attempt(`Take ${text} QOR to the fixed burn address`, deployment.treasury,
          encodeFunctionData({ abi: treasuryAbi, functionName: "spend", args: [NATIVE, DEAD, parseEther(text)] }));
      })),
    h("div", { class: "card" }, h("h3", {}, "Take everything"), h("p", {}, "Requests the treasury's full current native balance."), runButton("Take everything", async () => {
      const balance = await pub.getBalance({ address: deployment.treasury });
      if (balance === 0n) return attempt("Take everything", deployment.treasury, encodeFunctionData({ abi: treasuryAbi, functionName: "spend", args: [NATIVE, DEAD, 0n] }));
      await attempt(`Take the full ${qor(balance)} balance`, deployment.treasury,
        encodeFunctionData({ abi: treasuryAbi, functionName: "spend", args: [NATIVE, DEAD, balance] }));
    })),
    h("div", { class: "card" }, h("h3", {}, "Make myself the owner"), h("p", {}, "Submits an owner change with no ML-DSA-87 signatures."), runButton("Make myself the owner", () =>
      attempt("Set myself as owner with empty authorization", deployment.treasury,
        encodeFunctionData({ abi: treasuryAbi, functionName: "setOwnerPQ", args: [deployment.demoAccount.address, emptyAuth()] })))),
    h("div", { class: "card" }, h("h3", {}, "Raise the limit"), h("p", {}, "Requests a 1 QOR cap with no ML-DSA-87 signatures."), runButton("Raise the limit", () =>
      attempt("Raise the cap to 1 QOR with empty authorization", deployment.treasury,
        encodeFunctionData({ abi: treasuryAbi, functionName: "setCapPQ", args: [NATIVE, parseEther("1"), parseEther("1"), emptyAuth()] })))),
    h("div", { class: "card" }, h("h3", {}, "Send the account's own QOR elsewhere"), h("p", {}, "A plain account transfer is outside the treasury-only window."), runButton("Send 0.01 QOR elsewhere", () =>
      attempt("Plain 0.01 QOR transfer to the fixed burn address", DEAD, undefined, parseEther("0.01"), "elsewhere"))),
    h("div", { class: "card" }, h("h3", {}, "Freeze it"), h("p", {}, "Freezing stops everyday spending. Only a post-quantum key can lift the freeze. Maintenance checks every 20 minutes and usually unfreezes within that. If someone has also used up the stolen key's window budget, the unfreeze waits for the hourly reopen, so a determined griefer can keep it frozen for most of an hour at a time."), runButton("Freeze it", () =>
      attempt("Freeze the treasury", deployment.treasury, encodeFunctionData({ abi: treasuryAbi, functionName: "freeze" })))));

  void refreshStatus();
  return h("section", { id: "rob", class: "rob-section" },
    sectionHeading("Rob this treasury", "A live Diana testnet challenge. Every spend from this page goes to the fixed burn address."),
    h("div", { class: "card rob-key-card" },
      h("h3", {}, "Published everyday key"),
      h("code", { class: "rob-key" }, deployment.demoAccount.privateKey),
      h("div", { class: "row rob-copy-row" }, copyKey, copyStatus),
      h("p", { class: "note" }, "Treasury ", link(`https://explore.qore.network/address/${deployment.treasury}`, deployment.treasury), " · On the explorer, choose Testnet.")),
    statusBox,
    windowBox,
    budgetNotice,
    h("p", { class: "sub rob-explanation" }, "The everyday key can spend only within the contract's 0.1 QOR per 24-hour period limit. Other changes require separate ML-DSA-87 authorization verified by pqcVerify. The EVM window allows calls only to this treasury. This is faucet-funded testnet QOR: the cap bounds loss but does not detect theft."),
    h("div", { class: "rob-refresh" }, runButton("Refresh live state", refreshStatus, "ghost")),
    actionGrid,
    h("h3", { class: "rob-log-title" }, "This session's attempts"),
    session,
    h("p", { class: "note" }, "Transaction results include EVM hashes and blocks. Reverted transactions are included on chain; a refusal before inclusion has no receipt."));
}
