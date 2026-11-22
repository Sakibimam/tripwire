import { mldsa87 } from "@qorechain/pqc";
import { createWalletClient, custom, decodeEventLog, encodeFunctionData, hexToBytes, isAddress, keccak256, parseAbi, toHex, type EIP1193Provider, type Hex } from "viem";
import { abi, addr, addrUrl, diana, digests, pub, qor, reason, txUrl, nativeHash } from "./chain";
import { amount, configuration, parseBackup, type Backup } from "./vault-model";

type Child = Node | string;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (typeof value === "function") el.addEventListener(key.slice(2), value as EventListener);
    else if (value !== false) el.setAttribute(key, value === true ? "" : String(value));
  }
  el.append(...children); return el;
}
const read = <T>(address: Hex, functionName: string) => pub.readContract({ address, abi, functionName } as never) as Promise<T>;
const link = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noreferrer" }, text);
const factoryAbi = parseAbi(["function createVault(address registry,uint256 capNormal,uint256 capDrill,uint256 period) returns (address vault)"]);

export function realVault(getWallet: () => { account?: Hex; provider?: EIP1193Provider }) {
  let backup: Backup | undefined, downloaded = false, running = false;
  const root = h("section", { id: "real-vault" }, h("h2", {}, "Open a real vault"));
  const out = h("div", { class: "log", role: "status", "aria-live": "polite" });
  const dashboard = h("div");
  const normal = h("input", { id: "vault-normal", value: "1", inputmode: "decimal" });
  const drill = h("input", { id: "vault-drill", value: "0.1", inputmode: "decimal" });
  const days = h("input", { id: "vault-days", value: "1", inputmode: "decimal" });
  const deposit = h("input", { id: "vault-deposit", value: "1", inputmode: "decimal" });
  const saved = h("input", { type: "checkbox", id: "vault-saved" });
  const error = h("div", { class: "result no", role: "status" });
  const create = h("button", { disabled: true }, "Create vault");
  const download = h("button", {}, "Download key backup JSON");
  const fields = [normal, drill, days, deposit];
  const message = (text: string, ok = false) => out.replaceChildren(h("div", { class: `result ${ok ? "ok" : "no"}` }, text));
  const owner = () => {
    const a = getWallet().account;
    if (!a) throw new Error("Connect a wallet first using Connect wallet above.");
    return a;
  };
  const storageKey = () => `tripwire.vault.${owner().toLowerCase()}`;
  const persist = () => {
    try { localStorage.setItem(storageKey(), JSON.stringify(backup)); }
    catch { message("Browser storage is unavailable. Keep the downloaded backup safe."); }
  };
  function validate() {
    try { configuration(normal.value, drill.value, days.value, deposit.value); error.textContent = ""; }
    catch (e) { error.textContent = reason(e); }
    create.disabled = running || !!error.textContent || !backup || !!backup.vault || !downloaded || !saved.checked || backup.owner.toLowerCase() !== getWallet().account?.toLowerCase();
  }
  const guard = (f: () => Promise<void>) => async () => {
    if (running) return;
    running = true; validate();
    try { await f(); } catch (e) { message(reason(e)); }
    finally { running = false; validate(); }
  };
  async function act(label: string, to: Hex, data: Hex, value?: bigint, gas = 1_500_000n) {
    const account = owner(), provider = getWallet().provider;
    if (!provider) throw new Error("Connect a wallet first.");
    await pub.call({ account, to, data, value });
    const wallet = createWalletClient({ account, chain: diana, transport: custom(provider) });
    const hash = await wallet.sendTransaction({ to, data, value, gas });
    message(`${label}: sent; waiting for receipt.`, true);
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${label}: refused on chain.`);
    message(`${label}: accepted on chain.`, true);
    const native = await nativeHash(hash);
    if (native) out.append(link(txUrl(native), "Open receipt (Testnet)"));
    return receipt;
  }
  download.onclick = guard(async () => {
    const account = owner();
    if (!backup) {
      const config = configuration(normal.value, drill.value, days.value, deposit.value);
      backup = { chainId: diana.id, owner: account, registry: addr.registry,
        pqSeed: toHex(crypto.getRandomValues(new Uint8Array(32))), capNormal: normal.value,
        capDrill: drill.value, period: String(config.period), initialDeposit: deposit.value };
    }
    if (backup.owner.toLowerCase() !== account.toLowerCase()) throw new Error("Connect the backup's owner account.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
    const a = h("a", { href: url, download: `tripwire-${backup.vault ?? account}.json` }); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    downloaded = true; persist();
    message(backup.vault ? "Backup downloaded with vault address." : "Backup downloaded. Confirm you saved it before creating.", true);
  });
  saved.onchange = validate;
  for (const field of fields) field.oninput = () => {
    if (backup?.vault) return;
    backup = undefined; downloaded = false; saved.checked = false; validate();
  };
  const field = (label: string, input: HTMLInputElement) => h("div", {}, h("label", { for: input.id }, label), input);
  root.append(h("div", { class: "card" },
    h("p", {}, "Uses the canonical Diana registry, not a sandbox. Level 2 freezes the ordinary key; only ML-DSA-87 moves funds. The canonical registry has no drill rung."),
    h("div", { class: "row" }, field("Cap per period at level 0 (QOR)", normal), field("Cap after the drill break / level 1 (QOR)", drill), field("Period (days)", days), field("Initial deposit (QOR)", deposit)), error,
    h("p", { class: "note" }, "The backup contains your secret seed. Anyone holding it can spend all funds. Store it privately offline; this browser also stores it per owner account."),
    download, h("label", { for: saved.id }, saved, "I saved it, losing it means funds above the cap and everything at level 2 are unrecoverable"), create), dashboard, out);
  validate();
  return { element: root, refresh: async () => { validate(); } };
}
