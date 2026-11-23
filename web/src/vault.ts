import { mldsa87 } from "@qorechain/pqc";
import { createWalletClient, custom, decodeEventLog, encodeFunctionData, hexToBytes, isAddress, keccak256, parseAbi, toHex, type EIP1193Provider, type Hex } from "viem";
import { abi, addr, addrUrl, diana, digests, pub, qor, reason, txUrl, nativeHash } from "./chain";
import { amount, configuration, exposure, metadata, parseBackup, parseMetadata, type VaultRecord } from "./vault-model";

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
  let backup: VaultRecord | undefined, downloaded = false, running = false;
  try {
    for (const key of Object.keys(localStorage).filter((key) => key.startsWith("tripwire.vault."))) {
      try { localStorage.setItem(key, JSON.stringify(metadata(JSON.parse(localStorage.getItem(key)!)))); }
      catch { localStorage.removeItem(key); }
    }
  } catch { /* storage unavailable */ }
  const root = h("section", { id: "real-vault" }, h("h2", {}, "Open a testnet vault."));
  const out = h("div", { class: "log", role: "status", "aria-live": "polite" });
  const dashboard = h("div");
  const normal = h("input", { id: "vault-normal", value: "1", inputmode: "decimal" });
  const days = h("input", { id: "vault-days", value: "1", inputmode: "decimal" });
  const deposit = h("input", { id: "vault-deposit", value: "1", inputmode: "decimal" });
  const saved = h("input", { type: "checkbox", id: "vault-saved", style: "width:auto;display:inline-block;margin-right:0.5em;vertical-align:middle" });
  const error = h("div", { class: "result no", role: "status" });
  const risk = h("p", { class: "note", id: "vault-exposure", "aria-live": "polite" });
  const create = h("button", { disabled: true }, "Create testnet vault");
  const download = h("button", {}, "Download key backup JSON");
  const fields = [normal, days, deposit];
  const configNote = h("p", { class: "note" }, "Choose the creation settings for a new vault. Live balance and remaining allowance appear in the dashboard after creation.");
  function restoreConfiguration(b: VaultRecord) {
    normal.value = b.capNormal;
    days.value = String(Number(b.period) / 86400);
    deposit.value = b.initialDeposit;
    fields.forEach((input) => input.disabled = !!b.vault);
    configNote.textContent = b.vault
      ? "Creation settings recorded in your backup (read-only), not live balances. See the dashboard for the vault's current cap, allowance and balance."
      : "Choose the creation settings for a new vault. Live balance and remaining allowance appear in the dashboard after creation.";
    validate();
  }
  const message = (text: string, ok = false) => out.replaceChildren(h("div", { class: `result ${ok ? "ok" : "no"}` }, text));
  const owner = () => {
    const a = getWallet().account;
    if (!a) throw new Error("Connect a wallet first using Connect wallet above.");
    return a;
  };
  const storageKey = () => `tripwire.vault.${owner().toLowerCase()}`;
  const persist = () => {
    try { if (backup) localStorage.setItem(storageKey(), JSON.stringify(metadata(backup))); }
    catch { message("Browser storage is unavailable. Keep the downloaded backup safe."); }
  };
  function validate() {
    try { risk.textContent = exposure(normal.value, days.value); }
    catch { risk.textContent = "Enter a valid cap and period to see the ordinary-key leak exposure."; }
    try { configuration(normal.value, days.value, deposit.value); error.textContent = ""; }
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
      const config = configuration(normal.value, days.value, deposit.value);
      backup = { chainId: diana.id, owner: account, registry: addr.registry,
        pqSeed: toHex(crypto.getRandomValues(new Uint8Array(32))), capNormal: normal.value,
        capDrill: normal.value, period: String(config.period), initialDeposit: deposit.value };
    }
    if (backup.owner.toLowerCase() !== account.toLowerCase()) throw new Error("Connect the backup's owner account.");
    if (!backup.pqSeed) throw new Error("Load your backup file to recover the signing key for this session.");
    backup.pqKeyHash = keccak256(mldsa87.keygen(hexToBytes(backup.pqSeed)).publicKey);
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
    const a = h("a", { href: url, download: `tripwire-${backup.vault ?? account}.json` }); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    downloaded = true; persist();
    message(backup.vault ? "Backup downloaded with vault address." : "Backup downloaded. Confirm you saved it before creating.", true);
  });
  saved.onchange = validate;
  create.onclick = guard(async () => {
    validate();
    if (!backup || !downloaded || !saved.checked || error.textContent) throw new Error("Download and acknowledge a valid backup first.");
    const b = backup;
    if (b.vault) throw new Error("This backup already has a vault.");
    const receipt = await act("Create vault", addr.factory, encodeFunctionData({ abi: factoryAbi, functionName: "createVault",
      args: [addr.registry, amount(b.capNormal), amount(b.capNormal), BigInt(b.period)] }), undefined, 4_000_000n);
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== addr.factory.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi, data: log.data, topics: log.topics });
        if (ev.eventName === "VaultCreated" && !ev.args.sandbox && ev.args.owner.toLowerCase() === b.owner.toLowerCase() && ev.args.registry.toLowerCase() === addr.registry.toLowerCase()) b.vault = ev.args.vault;
      } catch { /* another event */ }
    }
    if (!b.vault) throw new Error("Transaction succeeded but no matching VaultCreated event was found. Keep your backup and transaction receipt.");
    persist(); downloaded = false; saved.checked = false;
    download.textContent = "Download backup with vault address";
    fields.forEach((input) => input.disabled = true);
    await renderDashboard();
    out.append(h("div", { class: "result info" }, "Vault created. Download and save the updated backup containing the vault address, then confirm you saved it before enrolling. The initial backup alone cannot restore this vault."));
  });
  async function verify(b: VaultRecord) {
    if (!b.vault) return;
    const [actualOwner, registry, hash] = await Promise.all([read<Hex>(b.vault, "owner"), read<Hex>(b.vault, "registry"), read<Hex>(b.vault, "pqKeyHash")]);
    if (actualOwner.toLowerCase() !== owner().toLowerCase()) throw new Error("Vault owner does not match the connected account.");
    if (registry.toLowerCase() !== addr.registry.toLowerCase()) throw new Error("Vault does not use the canonical registry.");
    if (b.pqSeed) {
      const expected = keccak256(mldsa87.keygen(hexToBytes(b.pqSeed)).publicKey);
      let recorded: Hex | undefined;
      if (BigInt(hash) === 0n) {
        const stored = localStorage.getItem(storageKey());
        if (stored) {
          const known = parseMetadata(JSON.parse(stored), owner());
          if (known.vault?.toLowerCase() === b.vault.toLowerCase()) recorded = known.pqKeyHash;
        }
      }
      if ((BigInt(hash) !== 0n && hash.toLowerCase() !== expected.toLowerCase()) ||
        (BigInt(hash) === 0n && [b.pqKeyHash, recorded].some((key) => key && key.toLowerCase() !== expected.toLowerCase()))) throw new Error("Backup key does not match the vault's recorded pqKeyHash. Refusing to load.");
      b.pqKeyHash = expected;
    }
  }
  async function renderDashboard() {
    dashboard.replaceChildren();
    const b = backup;
    if (!b?.vault) return;
    await verify(b);
    const vault = b.vault;
    const [level, cap, left, balance, hash] = await Promise.all([read<number>(vault, "level"), read<bigint>(vault, "currentCap"), read<bigint>(vault, "remainingAllowance"), pub.getBalance({ address: vault }), read<Hex>(vault, "pqKeyHash")]);
    const kp = b.pqSeed ? mldsa87.keygen(hexToBytes(b.pqSeed)) : undefined;
    const card = h("div", { class: "card" }, h("h3", {}, "Your real vault"), link(addrUrl(vault), vault),
      h("p", {}, `Level ${level} · Current cap ${qor(cap)} · Remaining allowance ${qor(left)} · Balance ${qor(balance)}`));
    const action = (label: string, fn: () => Promise<void>) => h("button", { onclick: guard(async () => { await fn(); await renderDashboard(); }) }, label);
    card.append(action("Refresh vault", async () => {}));
    if (!kp) {
      card.append(h("p", { class: "note" }, "Read-only status. Load your backup file below to enroll or sign ML-DSA-87 spends. The secret seed is never stored in this browser."));
      dashboard.replaceChildren(card); return;
    }
    if (BigInt(hash) === 0n) {
      card.append(h("p", { class: "note" }, `Vault is empty until enrollment. Enroll with an initial deposit of ${b.initialDeposit} QOR. Download the updated backup above first.`),
        action("Enroll + deposit", async () => {
          if (!downloaded || !saved.checked) throw new Error("Download the backup with the vault address and acknowledge it first.");
          await act("Enroll + deposit", vault, encodeFunctionData({ abi, functionName: "enroll", args: [toHex(kp.publicKey), toHex(mldsa87.sign(kp.secretKey, hexToBytes(digests.enroll(vault, keccak256(kp.publicKey)))))] }), amount(b.initialDeposit, true));
        }));
    } else {
      for (const pq of [false, true]) {
        const to = h("input", { id: `vault-to-${pq}`, placeholder: "0x…" });
        const value = h("input", { id: `vault-amount-${pq}`, inputmode: "decimal", placeholder: "0.1" });
        const title = pq ? "Spend with ML-DSA-87" : "Spend with ordinary key";
        card.append(h("div", { class: "step" }, h("h3", {}, title), field("Recipient", to), field("Amount (QOR)", value),
          ...(pq ? [h("p", { class: "note" }, "Signature deadline: 1 hour from the latest block.")] : []),
          action(title, async () => {
            if (!isAddress(to.value) || BigInt(to.value) === 0n) throw new Error("Enter a valid nonzero recipient address.");
            const target = to.value as Hex, wei = amount(value.value);
            let data: Hex;
            if (pq) {
              const [nonce, block] = await Promise.all([read<bigint>(vault, "nonce"), pub.getBlock()]);
              const deadline = block.timestamp + 3600n;
              data = encodeFunctionData({ abi, functionName: "spendPQ", args: [target, wei, deadline, toHex(kp.publicKey), toHex(mldsa87.sign(kp.secretKey, hexToBytes(digests.spend(vault, nonce, deadline, target, wei))))] });
            } else data = encodeFunctionData({ abi, functionName: "spend", args: [target, wei] });
            await act(title, vault, data);
          })));
      }
      const more = h("input", { id: "vault-more", inputmode: "decimal", placeholder: "1" });
      card.append(h("div", { class: "step" }, field("Deposit more (QOR)", more), action("Deposit more", async () => { await act("Deposit", vault, "0x", amount(more.value)); })));
    }
    dashboard.replaceChildren(card);
  }
  for (const field of fields) field.oninput = () => {
    if (backup?.vault) return;
    backup = undefined; downloaded = false; saved.checked = false; validate();
  };
  const field = (label: string, input: HTMLInputElement) => h("div", {}, h("label", { for: input.id }, label), input);
  root.append(h("div", { class: "card" },
    h("div", { class: "result no" }, h("b", {}, "Diana testnet only. Test QOR, unaudited contracts — do not use with real funds.")),
    h("p", {}, "On this registry the only rung is a public secp256k1 break: level 0 → 2. At level 2 the ordinary key is frozen and only ML-DSA-87 moves funds."),
    configNote, h("div", { class: "row" }, field("Cap per period at level 0 (QOR)", normal), field("Period (days)", days), field("Initial deposit (QOR; 0 is fine; you can deposit later)", deposit)), risk, error,
    h("p", { class: "note" }, "The backup contains your secret seed. Anyone holding it can spend all funds. Store it privately offline. The seed stays only in memory for this page session, never in browser storage. After reload, load your backup file to enroll or sign ML-DSA-87 spends."),
    h("p", { class: "result info" }, "Save the initial key backup before creating. After creation, download and save the updated backup containing the vault address; the initial file alone cannot restore this vault."),
    download, h("label", { for: saved.id }, saved, "I saved it, losing it means funds above the cap and everything at level 2 are unrecoverable"), create), dashboard, out);
  validate();
  const load = h("input", { type: "file", id: "vault-backup", accept: ".json,application/json" });
  load.onchange = guard(async () => {
    const file = load.files?.[0];
    if (!file) return;
    if (file.size > 16384) throw new Error("Backup file is too large.");
    let json: unknown;
    try { json = JSON.parse(await file.text()); } catch { throw new Error("Invalid backup JSON file."); }
    const candidate = parseBackup(json, owner());
    if (!candidate.vault) throw new Error("Use the updated backup containing the vault address.");
    await verify(candidate);
    backup = candidate; downloaded = false; saved.checked = false; persist();
    download.textContent = "Download backup with vault address";
    restoreConfiguration(candidate);
    await renderDashboard(); message("Backup owner, registry and post-quantum key verified.", true);
  });
  root.append(h("div", { class: "card" }, h("h3", {}, "Load a vault from a backup file"),
    h("p", {}, "Choose the updated backup saved after creation, containing your vault address. The initial pre-creation file will not load."), field("Backup JSON", load)));
  return { element: root, refresh: async () => {
    backup = undefined; dashboard.replaceChildren(); downloaded = false; saved.checked = false;
    fields.forEach((input) => input.disabled = false);
    configNote.textContent = "Choose the creation settings for a new vault. Live balance and remaining allowance appear in the dashboard after creation.";
    try {
      const stored = localStorage.getItem(storageKey());
      if (stored) {
        const candidate = parseMetadata(JSON.parse(stored), owner());
        await verify(candidate); backup = candidate;
        restoreConfiguration(candidate);
        await renderDashboard();
      }
    } catch (e) { message(reason(e)); }
    validate();
  } };
}
