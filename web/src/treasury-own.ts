// A treasury of the visitor's own: created through TripwireTreasuryFactory with a wallet, then
// operated with the everyday key (the wallet) and an ML-DSA-87 key kept in a backup file.
import { mldsa87 } from "@qorechain/pqc";
import { createWalletClient, custom, decodeEventLog, encodeAbiParameters, BaseError, decodeErrorResult, encodeFunctionData, formatEther, formatUnits, hexToBytes, isAddress, keccak256, parseAbi, parseUnits, stringToBytes, toHex, type EIP1193Provider, type Hex } from "viem";
import deployed from "../../deployments/treasury-factory.json";
import record from "../../deployments/treasury.json";
import { addr, addrUrl, diana, nativeHash, pub, qor, txUrl } from "./chain";
import { h, link, sectionHeading, type Child } from "./dom";
import { assetLabel, baseUnits, callData, describeCall, cancelText, lockedText, rejectedText, openState, storeLock, readLock, cappedDeadline, walletBusy, loadedElsewhere, type OpenRequest, isCurrent, isPendingKey, keepOpen, requireReadBack, type PendingKey, resolveCall, knownDecimals, paymentDetail, readAssets, requireKeysRemain, requireOwner, showAmount, type Asset, type View } from "./treasury-model";
import { amount, configuration } from "./vault-model";

const factory = deployed.TripwireTreasuryFactory.address as Hex;
const factoryBlock = BigInt(deployed.TripwireTreasuryFactory.deployBlock);
const LOG_SPAN = 10_000n; // Diana refuses eth_getLogs over a wider range
// A token and a staking contract deployed for Tripwire's own record: anyone can mint the token and neither is worth anything.
const standInToken = record.TestToken.address as Hex, standInStaking = record.TestStaking.address as Hex;
const plain: Record<string, string> = {
  OwnerKeyFrozen: "the everyday key is frozen or stopped; only the post-quantum keys can pay now",
  NotOwner: "only the treasury's owner account can do this",
  NotOwnerOrGuardian: "only the owner or the guardian can freeze",
  ZeroAddress: "the address cannot be zero", ZeroAmount: "the amount cannot be zero",
  Expired: "the post-quantum signature has expired", DeadlineTooFar: "the post-quantum signature is valid for too long",
  WrongPqKey: "that post-quantum key is not enrolled in this treasury",
  TooFewSignatures: "fewer post-quantum keys signed than the treasury requires",
  KeysNotAscending: "the signing keys are out of order or one was used twice",
  KeyAlreadyEnrolled: "that post-quantum key is already enrolled",
  BadThreshold: "the number of keys that must sign has to stay between 1 and the number enrolled (16 at most)",
  BadPqSignature: "the chain rejected the post-quantum signature",
  OverCap: "above what the everyday key may still spend this period",
  TransferFailed: "the transfer failed: the treasury may not hold that much, or the token refused it",
  WrongRegistry: "the factory refused that registry", BadConfig: "the limit or period is not valid",
  SelfCall: "the treasury cannot call itself; its own settings change only through their own actions",
  Panic: "a number went out of range in a contract, usually because a balance or an allowance is too small",
  CallFailed: "the contract that was called refused the call", Reentrancy: "the treasury was re-entered during the call",
};
function reason(e: unknown, unit: (v: bigint) => string = qor): string {
  const raw = e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : String(e);
  if (/authori[sz]ation window/i.test(raw)) return "Your account's QoreChain EVM window is used up or has expired, so the chain refused the transaction. Open a new window in QoreX, then try again.";
  let data: Hex | undefined;
  if (e instanceof BaseError) e.walk((x) => { const d = (x as { data?: unknown }).data; if (typeof d === "string" && d.startsWith("0x")) data = d as Hex; return false; });
  if (data && data.length >= 10) {
    try {
      const d = decodeErrorResult({ abi, data });
      let args = d.errorName === "OverCap" ? ` (asked ${unit(d.args[0] as bigint)}, ${unit(d.args[1] as bigint)} left)` : "";
      if (d.errorName === "CallFailed") {
        const inner = d.args[0] as Hex;
        try {
          const why = decodeErrorResult({ abi: parseAbi(["error Error(string)"]), data: inner });
          args = why.errorName === "Error" ? ` ("${why.args[0]}")` : " (it failed on a number going out of range, for example spending more than was approved or held)";
        }
        catch { args = inner.length > 2 ? ` (it answered ${inner.slice(0, 74)}${inner.length > 74 ? "…" : ""})` : " (it gave no reason)"; }
      }
      return `${d.errorName}: ${plain[d.errorName] ?? "refused by the contract"}${args}`;
    } catch { /* not one of the treasury's errors */ }
  }
  const m = e instanceof BaseError ? e.shortMessage : e instanceof Error ? e.message : String(e);
  return m.split("\n")[0];
}
const NATIVE: Hex = "0x0000000000000000000000000000000000000000";
const auth = "(uint256 deadline, bytes[] pubkeys, bytes[] sigs) auth";
const abi = parseAbi([
  "function createTreasury(address registry, uint128 capNormal, uint128 capDrill, uint256 period, bool rehearsal, bytes pqPubkey, bytes possessionSig) payable returns (address treasury)",
  "event TreasuryCreated(address indexed owner, address indexed treasury, address indexed registry, bool rehearsal)",
  "function canonicalRegistry() view returns (address)",
  "function owner() view returns (address)",
  "function registry() view returns (address)",
  "function rehearsal() view returns (bool)",
  "function isPqKey(bytes32) view returns (bool)",
  "function level() view returns (uint8)",
  "function currentCap(address token) view returns (uint256)",
  "function caps(address token) view returns (uint128 normal, uint128 drill)",
  "function remainingAllowance(address token) view returns (uint256)",
  "function keyCount() view returns (uint256)",
  "function threshold() view returns (uint256)",
  "function nonce() view returns (uint256)",
  "function frozen() view returns (bool)",
  "function guardian() view returns (address)",
  "function spend(address token, address to, uint256 amount)",
  `function spendPQ(address token, address to, uint256 amount, ${auth})`,
  `function setCapPQ(address token, uint128 capNormal, uint128 capDrill, ${auth})`,
  `function setGuardianPQ(address newGuardian, ${auth})`,
  `function unfreezePQ(${auth})`,
  `function setOwnerPQ(address newOwner, ${auth})`,
  `function cancelPQ(${auth})`,
  `function executePQ(address target, uint256 value, bytes data, ${auth}) returns (bytes)`,
  `function addKeyPQ(bytes newPqPubkey, bytes newKeyPossessionSig, ${auth})`,
  `function removeKeyPQ(bytes32 pqKeyHash, ${auth})`,
  `function setThresholdPQ(uint256 threshold_, ${auth})`,
  "event PqKeyEnrolled(bytes32 indexed pqKeyHash)",
  "event PqKeyAdded(bytes32 indexed pqKeyHash, uint256 nonce)",
  "event PqKeyRemoved(bytes32 indexed pqKeyHash, uint256 nonce)",
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function mint(address to, uint256 amount)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function freeze()",
  "error NotOwner()", "error NotOwnerOrGuardian()", "error OwnerKeyFrozen()", "error ZeroAddress()", "error ZeroAmount()", "error BadConfig()",
  "error Expired()", "error DeadlineTooFar()", "error WrongPqKey()", "error TooFewSignatures()", "error KeysNotAscending()",
  "error WrongRegistry()", "error BadPqSignature()", "error OverCap(uint256 requested, uint256 remaining)", "error TransferFailed()", "error KeyAlreadyEnrolled()", "error BadThreshold()", "error CallFailed(bytes returnData)", "error SelfCall()", "error Reentrancy()",
]);
const read = <T>(to: Hex, functionName: string, args: unknown[] = []) =>
  pub.readContract({ address: to, abi, functionName, args } as never) as Promise<T>;

const th = (s: string) => keccak256(stringToBytes(s));
const u = { type: "uint256" } as const, a = { type: "address" } as const, b = { type: "bytes32" } as const;
/** The digests TripwireTreasury checks, computed here so nothing is signed on an RPC's word. */
export const treasuryDigests = {
  create: (registry: Hex, owner: Hex, capNormal: bigint, capDrill: bigint, period: bigint, isRehearsal: boolean, keyHash: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, a, u, u, u, { type: "bool" }, b], [
      th("TripwireTreasuryCreate(uint256 chainId,address registry,address owner,uint256 capNormal,uint256 capDrill,uint256 period,bool rehearsal,bytes32 pqKeyHash)"),
      BigInt(diana.id), registry, owner, capNormal, capDrill, period, isRehearsal, keyHash])),
  spend: (t: Hex, nonce: bigint, deadline: bigint, token: Hex, to: Hex, value: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a, a, u], [
      th("TripwireTreasurySpend(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address token,address to,uint256 amount)"),
      BigInt(diana.id), t, nonce, deadline, token, to, value])),
  setCap: (t: Hex, nonce: bigint, deadline: bigint, token: Hex, capNormal: bigint, capDrill: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a, u, u], [
      th("TripwireTreasurySetCap(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address token,uint256 capNormal,uint256 capDrill)"),
      BigInt(diana.id), t, nonce, deadline, token, capNormal, capDrill])),
  setGuardian: (t: Hex, nonce: bigint, deadline: bigint, guardian: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a], [
      th("TripwireTreasurySetGuardian(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address newGuardian)"),
      BigInt(diana.id), t, nonce, deadline, guardian])),
  cancel: (t: Hex, nonce: bigint, deadline: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u], [
      th("TripwireTreasuryCancel(uint256 chainId,address treasury,uint256 nonce,uint256 deadline)"), BigInt(diana.id), t, nonce, deadline])),
  unfreeze: (t: Hex, nonce: bigint, deadline: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u], [
      th("TripwireTreasuryUnfreeze(uint256 chainId,address treasury,uint256 nonce,uint256 deadline)"), BigInt(diana.id), t, nonce, deadline])),
  execute: (t: Hex, nonce: bigint, deadline: bigint, target: Hex, value: bigint, data: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a, u, b], [
      th("TripwireTreasuryExecute(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address target,uint256 value,bytes32 dataHash)"),
      BigInt(diana.id), t, nonce, deadline, target, value, keccak256(data)])),
  setOwner: (t: Hex, nonce: bigint, deadline: bigint, newOwner: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a], [
      th("TripwireTreasurySetOwner(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,address newOwner)"), BigInt(diana.id), t, nonce, deadline, newOwner])),
  enroll: (t: Hex, keyHash: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, b], [th("TripwireTreasuryEnroll(uint256 chainId,address treasury,bytes32 pqKeyHash)"), BigInt(diana.id), t, keyHash])),
  addKey: (t: Hex, nonce: bigint, deadline: bigint, keyHash: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, b], [
      th("TripwireTreasuryAddKey(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,bytes32 newPqKeyHash)"), BigInt(diana.id), t, nonce, deadline, keyHash])),
  removeKey: (t: Hex, nonce: bigint, deadline: bigint, keyHash: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, b], [
      th("TripwireTreasuryRemoveKey(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,bytes32 pqKeyHash)"), BigInt(diana.id), t, nonce, deadline, keyHash])),
  setThreshold: (t: Hex, nonce: bigint, deadline: bigint, threshold: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, u], [
      th("TripwireTreasurySetThreshold(uint256 chainId,address treasury,uint256 nonce,uint256 deadline,uint256 threshold)"), BigInt(diana.id), t, nonce, deadline, threshold])),
};

type Record_ = {
  kind: "tripwire-treasury"; chainId: number; owner: Hex; registry: Hex; factory: Hex; treasury?: Hex;
  pqSeed?: Hex; pqKeyHash: Hex; capNormal: string; period: string; initialDeposit: string; createdBlock?: string; tokens?: Hex[];
};
type Open = Record_ & { treasury: Hex };
export { callData };
/** `owner` in a record is the account that created the treasury, which the factory's event names. */
function parse(value: unknown, account: Hex): Record_ {
  const r = value as Record_;
  if (!r || typeof r !== "object" || r.kind !== "tripwire-treasury") throw new Error("That is not a Tripwire treasury backup.");
  if (r.chainId !== diana.id || typeof r.registry !== "string" || r.registry.toLowerCase() !== addr.registry.toLowerCase()) throw new Error("Backup must use Diana's canonical registry.");
  if (typeof r.owner !== "string" || !isAddress(r.owner)) throw new Error("Invalid owner address.");
  if (r.treasury !== undefined && !isAddress(r.treasury)) throw new Error("Invalid treasury address.");
  if (r.treasury === undefined && r.owner.toLowerCase() !== account.toLowerCase()) throw new Error("Backup owner does not match the connected account.");
  if (!/^0x[0-9a-fA-F]{64}$/.test(r.pqKeyHash)) throw new Error("Invalid post-quantum key hash.");
  if (r.pqSeed !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(r.pqSeed)) throw new Error("Backup needs a 32-byte ML-DSA-87 seed.");
  if (r.createdBlock !== undefined && !/^[0-9]{1,12}$/.test(r.createdBlock)) throw new Error("Invalid creation block.");
  configuration(r.capNormal, String(Number(r.period) / 86400), r.initialDeposit);
  const tokens = Array.isArray(r.tokens) ? r.tokens.filter((t) => typeof t === "string" && isAddress(t)).slice(0, 12) : undefined;
  return { tokens, kind: r.kind, chainId: r.chainId, owner: r.owner, registry: r.registry, factory: r.factory, treasury: r.treasury,
    pqSeed: r.pqSeed, pqKeyHash: r.pqKeyHash, capNormal: r.capNormal, period: r.period, initialDeposit: r.initialDeposit, createdBlock: r.createdBlock };
}

export function ownTreasury(getWallet: () => { account?: Hex; provider?: EIP1193Provider }, connect: (out: HTMLElement) => Promise<void>) {
  let rec: Record_ | undefined, downloaded = false, running = false, unit: (v: bigint) => string = qor, chosen: Hex = NATIVE;
  // Seeds of the post-quantum keys loaded for the open treasury, by key hash. Memory only.
  const keys = new Map<string, Hex>();
  // Key hashes whose backup file this page has read back. A key made here and only offered as a
  // download is not in it: the file may never have been saved.
  const confirmed = new Set<string>();
  // Keys this page added in this visit, listed at once even if the chain's event index lags.
  const added = new Set<string>();
  let pending: PendingKey | undefined;
  // The account that was connected when each key was loaded, by key hash, and the account that has since agreed to use keys loaded under another.
  const loadedUnder = new Map<string, string>();
  let keysAgreed: string | undefined;
  // The post-quantum approval the running action signed, if any, and a request left with the wallet that may still be carried out.
  let approval: OpenRequest["pq"];
  let left: OpenRequest | undefined;
  // Whether Diana could not be read for the lock on the last try, and whether its kept deadline was cut back to what the chain's clock allows.
  let trouble = false, capped = false;
  // The transaction, if any, that carried the locked request onto Diana and failed there.
  let failed: Hex | undefined;
  let slot: string | undefined;
  class StillOpen extends Error {}
  // Counts drawings of the dashboard, so one that finishes late for an account no longer connected is dropped.
  let pass = 0;
  const now = (): View => ({ pass, account: getWallet().account });
  // The drawing and account an action began under. An action is abandoned if either changes
  // before it signs or before the wallet opens.
  let began: View | undefined;
  const stillLive = () => {
    if (began && !isCurrent(began, now())) throw new Error(cancelText(false));
  };
  // Called when the account or network changes, so an action waiting on the wallet ends at once.
  let cancelWaiting = () => {};
  // A cancel notice must survive the redraw for the account change that caused it.
  let keepLog = false;
  // What the owner last typed in the dashboard, kept across the redraw after each action.
  let typed: Record<string, string> = {};
  const hashOf = (seed: Hex) => keccak256(mldsa87.keygen(hexToBytes(seed)).publicKey);
  const out = h("div", { class: "log", role: "status", "aria-live": "polite" });
  const walletOut = h("div", { role: "status", "aria-live": "polite" });
  const dashboard = h("div");
  const openNote = h("div", { role: "status", "aria-live": "polite" });
  const input = (id: string, value: string, attrs: Record<string, unknown> = {}) => h("input", { id, value, autocomplete: "off", ...attrs });
  const field = (label: string, el: HTMLInputElement) => h("div", {}, h("label", { for: el.id }, label), el);
  const cap = input("treasury-cap", "1", { inputmode: "decimal" }), days = input("treasury-days", "1", { inputmode: "decimal" }), deposit = input("treasury-deposit", "1", { inputmode: "decimal" });
  const saved = h("input", { type: "checkbox", id: "treasury-saved", style: "width:auto;display:inline-block;margin-right:0.5em;vertical-align:middle" });
  const problem = h("div", { class: "result no", role: "status" });
  const connectBtn = h("button", { class: "ghost" }, "Connect wallet");
  const download = h("button", {}, "Download key backup");
  const create = h("button", { disabled: true }, "Create testnet treasury");
  const another = h("button", { class: "ghost", style: "display:none" }, "Create another treasury");
  const windowNote = h("p", { class: "note" });
  const settings = [cap, days, deposit];

  const say = (text: string, ok = false, ...more: Child[]) => out.replaceChildren(h("div", { class: `result ${ok ? "ok" : "no"}` }, text, ...more));
  const owner = () => { const x = getWallet().account; if (!x) throw new Error("Connect a wallet first."); return x; };
  const storageKey = () => `tripwire.treasury.${owner().toLowerCase()}`;
  const remember = () => {
    try { if (rec) localStorage.setItem(storageKey(), JSON.stringify({ ...rec, pqSeed: undefined })); }
    catch { /* the backup file is the record that matters */ }
  };
  const keypair = () => {
    if (!rec?.pqSeed) throw new Error("Load your backup file first: the post-quantum key is not kept in this browser.");
    return mldsa87.keygen(hexToBytes(rec.pqSeed));
  };
  function validate() {
    try { configuration(cap.value, days.value, deposit.value); problem.textContent = ""; }
    catch (e) { problem.textContent = reason(e); }
    const mine = !!rec && rec.owner.toLowerCase() === getWallet().account?.toLowerCase();
    download.disabled = running || !getWallet().account;
    create.disabled = running || !!problem.textContent || !mine || !!rec?.treasury || !downloaded || !saved.checked;
    another.style.display = rec?.treasury ? "" : "none"; another.disabled = running;
    for (const el of settings) el.disabled = running || !!rec?.treasury;
    saved.disabled = running;
  }
  // While an action runs, what was typed is what is being signed, so the fields are frozen until it ends.
  function lockForm(): () => void {
    const live = [...element.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].filter((el) => !el.disabled && !settings.includes(el as HTMLInputElement) && el !== saved);
    // Buttons too, so nothing looks clickable while clicks are being ignored. The log's own buttons (Stop waiting) stay.
    const buttons = [...element.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.disabled && !out.contains(b));
    for (const b of buttons) b.disabled = true;
    for (const el of live) el.disabled = true;
    return () => { for (const el of [...live, ...buttons]) el.disabled = false; };
  }
  const guard = (f: () => Promise<void>, whileOpen = false) => async () => {
    if (running || (left && !whileOpen)) return;
    running = true; began = now(); approval = undefined; validate();
    if (!left) openNote.replaceChildren();
    const unlock = lockForm();
    keepLog = false;
    try { await f(); } catch (e) { const text = reason(e, unit); keepLog = text.startsWith("Cancelled:"); say(text); }
    finally { running = false; began = undefined; unit = qor; unlock(); validate(); lockWhileOpen(); }
  };
  const openKey = (t: Hex) => `tripwire.open.${t.toLowerCase()}`;
  // While a request is left with the wallet, only what is needed to settle it stays usable: the wallet, Refresh, the backup file and the notice's own buttons.
  function lockWhileOpen() {
    if (!left) return;
    for (const el of element.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>("input, select, button")) if (!el.dataset.settles && !out.contains(el)) el.disabled = true;
  }
  function drawOpen(done = "") {
    const o = left;
    if (!o) { openNote.replaceChildren(done ? h("div", { class: "result ok" }, done) : ""); return; }
    const settle = (label: string, f: () => Promise<void>) => h("button", { class: "ghost", "data-settles": "1", onclick: guard(f, true) }, label);
    openNote.replaceChildren(h("div", { class: "result no" }, h("b", {}, `${o.label} was handed to the wallet and may still be open there. `),
      o.pq ? `It carries a post-quantum approval that stays valid until ${new Date(Number(o.pq.deadline) * 1000).toLocaleTimeString()}. Approving that wallet window, from any account, would still carry out the action. This page stays locked until the approval has been used, voided or has expired. Reject or close the wallet window, then void the approval: `
        : `Approving that wallet window would still send it from ${o.account}. Reject or close it in the wallet. This page stays locked until the transaction is seen on Diana or you confirm below that the window is gone. `,
      o.pq && settle("Void it with the post-quantum keys", async () => { await voidApprovals(o.pq!.treasury); await render(); }),
      !o.pq && settle("I rejected or closed that wallet window", async () => { if (left === o) settled(o, `${o.label}: you confirmed that the wallet window was rejected or closed. Press Refresh and check before starting again.`); await render(); }),
      settle("Check again", async () => { await checkOpen(o); await render(); }),
      failed && o.pq && h("div", {}, h("b", {}, `This request was sent and failed on Diana (${failed}), so its approval was not used up. `), `The approval is now public in that failed transaction and anyone can send it again until ${new Date(Number(o.pq.deadline) * 1000).toLocaleTimeString()}. It stays usable until it is voided or expires: void it now.`),
      trouble && h("div", {}, "Diana could not be read to check this request. The page keeps retrying every few seconds and stays locked until Diana answers: only the chain can say whether the approval is still usable."),
      capped && h("div", {}, "The lock kept in this browser gave a deadline later than this page ever signs for, so it is held to one hour past Diana's latest block instead. Voiding the approval also releases it.")));
  }
  function leaveOpen(o: OpenRequest) {
    if (left) return; // the first request left with the wallet is the one being watched; a void for it shares its nonce
    left = o; trouble = false; capped = false; failed = undefined;
    // Kept under the treasury on screen, so a deposit left with the wallet also locks the page after a reload.
    const t = o.pq?.treasury ?? rec?.treasury;
    slot = t && openKey(t);
    try { if (slot) localStorage.setItem(slot, storeLock(o)); } catch { /* the lock holds for this visit */ }
    drawOpen(); void watchOpen(o);
  }
  function settled(o: OpenRequest, text: string) {
    if (left !== o) return;
    left = undefined; trouble = false; capped = false; failed = undefined;
    try { if (slot) localStorage.removeItem(slot); } catch { /* nothing kept */ }
    slot = undefined;
    drawOpen(text);
    if (!running) { validate(); void render().catch(() => {}); }
  }
  async function checkOpen(o: OpenRequest, seen?: Hex) {
    let nonce: bigint | undefined, block: { timestamp: bigint } | undefined;
    try { [nonce, block] = o.pq ? await Promise.all([read<bigint>(o.pq.treasury, "nonce"), pub.getBlock()]) : [undefined, undefined]; }
    catch (e) { if (left === o && !seen) { trouble = true; drawOpen(); throw e; } }
    if (left !== o) return;
    const was = trouble, cut = block && cappedDeadline(o, block.timestamp);
    trouble = false;
    if (o.pq && cut !== undefined) {
      // Kept at once, so a reload cannot push the deadline out again.
      o.pq.deadline = cut; capped = true;
      try { if (slot) localStorage.setItem(slot, storeLock(o)); } catch { /* the lock holds for this visit */ }
    }
    if (was || cut !== undefined) drawOpen();
    const state = openState(o, { nonce, time: block?.timestamp, seen: !!seen });
    if (state === "sent") settled(o, `${o.label}: the request left in the wallet was approved there and is on Diana (${seen}). Press Refresh and check the balances.`);
    if (state === "spent") settled(o, `${o.label}: its post-quantum approval can no longer be used. It was either carried out or voided; press Refresh and check the balances to see which.`);
    if (state === "expired") settled(o, `${o.label}: its post-quantum approval has expired unused and can no longer be carried out.`);
  }
  async function watchOpen(o: OpenRequest) {
    for (let next = o.from; left === o;) {
      try {
        const latest = await pub.getBlockNumber();
        let seen: Hex | undefined;
        // At most 25 blocks a pass, so the nonce and deadline are checked promptly even when catching up after a reload.
        for (let n = 0; next <= latest && left === o && !seen && n < 25; next++, n++) {
          const block = await pub.getBlock({ blockNumber: next, includeTransactions: true });
          const hit = block.transactions.find((x) => x.from.toLowerCase() === o.account.toLowerCase() && x.to?.toLowerCase() === o.to.toLowerCase() && x.input.toLowerCase() === o.data.toLowerCase())?.hash;
          if (!hit) continue;
          // Being in a block is not enough: a transaction that failed there left its approval unused, and readable by anyone.
          // A receipt that cannot be read stops the pass here, so the same block is read again.
          const ok = (await pub.getTransactionReceipt({ hash: hit })).status === "success";
          if (left !== o) break;
          if (ok) seen = hit;
          else if (o.pq) { failed = hit; drawOpen(); }
          else settled(o, `${o.label}: the request left in the wallet was approved there but failed on Diana (${hit}), so nothing was moved by it. Press Refresh and check before starting again.`);
        }
        if (left === o) await checkOpen(o, seen);
        if (next <= latest) continue;
      } catch { /* try again on the next pass */ }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  /** Uses up the treasury's current nonce, so every approval signed for it, sent or not, stops working. */
  async function voidApprovals(t: Hex) {
    if (left) { await checkOpen(left).catch(() => {}); if (!left) return; }
    const proof = await signed(t, (n, d) => treasuryDigests.cancel(t, n, d));
    await act("Void unused approvals", t, encodeFunctionData({ abi, functionName: "cancelPQ", args: [proof] }), undefined, undefined, `Voiding every post-quantum approval signed so far for treasury ${t} that has not been used. Nothing is paid.`);
    // The void was accepted on chain for the treasury's live nonce, so no approval signed before it can run, whatever nonce a kept lock claims.
    const o = left;
    if (o?.pq && o.pq.treasury.toLowerCase() === t.toLowerCase()) settled(o, `${o.label}: its post-quantum approval was voided and can no longer be carried out.`);
  }
  function saveFile(file: Record_ | undefined = rec, suffix = "") {
    if (!file?.pqSeed) throw new Error("Load your backup file first.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    h("a", { href: url, download: `tripwire-treasury-${file.treasury ?? file.owner}${suffix}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  /** What a send counts against the account's EVM window: the wallet's maximum fee, about twice the gas price, on the whole gas limit. */
  const windowCharge = (gas: bigint, price: bigint) => gas * price * 22n / 10n;
  // Typical gas limits this page asks for, used only to tell the owner what window to open.
  const CREATE_GAS = 4_000_000n, ACTION_GAS = 600_000n;
  async function sizeWindow() {
    const price = await pub.getGasPrice();
    const one = windowCharge(CREATE_GAS, price), each = windowCharge(ACTION_GAS, price);
    windowNote.replaceChildren(h("b", {}, "Open one EVM window in QoreX for the whole visit. "),
      `QoreX counts each transaction's maximum fee, plus any QOR it sends, against the window: about ${qor(one)} to create a treasury and up to about ${qor(each)} for each action after that. ` +
      `To create, deposit and try six actions, allow at least ${qor(one + 7n * each)} on top of the QOR you deposit, 8 transactions or more, and enough blocks to finish. If the window runs out the chain refuses the next transaction and nothing is lost; open a new window and repeat it.`);
  }
  /** Simulate first so a refusal costs nothing, then send from the wallet and wait for the receipt. */
  async function act(label: string, to: Hex, data: Hex, value?: bigint, gasCeiling = 3_000_000n, detail = "", walletShows = "") {
    const account = owner(), provider = getWallet().provider;
    if (!provider) throw new Error("Connect a wallet first.");
    await pub.call({ account, to, data, value });
    // The wallet counts the whole gas limit against the EVM window, and Diana bills at least half of it, so ask for what the call needs plus a margin.
    const [estimate, price] = await Promise.all([pub.estimateGas({ account, to, data, value }).catch(() => undefined), pub.getGasPrice()]);
    const padded = estimate === undefined ? gasCeiling : estimate * 3n / 2n + 50_000n;
    const gas = padded < gasCeiling ? padded : gasCeiling;
    const wallet = createWalletClient({ account, chain: diana, transport: custom(provider) });
    let stop = () => {}, over = false;
    const stopped = new Promise<never>((_, reject) => { stop = () => reject(new StillOpen(`${label}: stopped waiting. The request was not taken back: if it is approved in the wallet it is still carried out.`)); });
    say(`${label}: approve it in your wallet. `, true, detail && h("b", {}, `${detail} `),
      h("span", {}, `${walletShows || `QoreX cannot name Tripwire's contracts, so it shows an "Unknown contract call" to ${to}, and it may ask you to approve twice.`} It counts up to about ${qor(windowCharge(gas, price) + (value ?? 0n))} against your EVM window.`));
    const stopButton = () => h("button", { class: "ghost", onclick: () => stop() }, "Stop waiting");
    const stalled = setTimeout(() => out.append(h("div", { class: "result info" },
      "Still waiting for the wallet. If QoreX locked itself, open it, enter your password, reconnect, and approve the request if one is waiting there. If QoreX shows no pending request, press Stop waiting and click the button again. ", stopButton())), 20_000);
    // A wallet can report an error, or never answer, and still send the request once it is approved.
    // So the chain is watched for this exact transaction, and only a clear rejection counts as "not sent".
    const from = await pub.getBlockNumber();
    const onChain = (async () => {
      for (let next = from; !over;) {
        const latest = await pub.getBlockNumber().catch(() => next - 1n);
        for (; next <= latest && !over; next++) {
          const block = await pub.getBlock({ blockNumber: next, includeTransactions: true }).catch(() => undefined);
          if (!block) break;
          const hit = block.transactions.find((x) => x.from.toLowerCase() === account.toLowerCase() && x.to?.toLowerCase() === to.toLowerCase() && x.input.toLowerCase() === data.toLowerCase());
          if (hit) return hit.hash;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      return new Promise<Hex>(() => {});
    })();
    const rejected = (e: unknown) => { let code: unknown; if (e instanceof BaseError) e.walk((x) => { code ??= (x as { code?: unknown }).code; return code === 4001; }); return code === 4001 || /user (rejected|denied)/i.test(e instanceof Error ? e.message : ""); };
    stillLive(); // last check before the wallet opens; nothing is awaited between here and the request
    // From here the wallet has the request. If the account or network changes, the page stops at once and says why,
    // whatever the wallet then answers: some wallets answer a switch with a rejection and leave their window open.
    const switched = new Promise<never>((_, reject) => { cancelWaiting = () => reject(new StillOpen(getWallet().account ? cancelText(true) : lockedText(label))); });
    switched.catch(() => {});
    const sending = wallet.sendTransaction({ to, data, value, gas }).catch(async (e) => {
      if (over) throw e; // the action already ended, by a cancel or by the transaction being seen on chain
      // A wallet can answer an account switch with a rejection before it tells the page about the switch, so ask it.
      // A wallet that names no account at all has locked itself or left Diana: that is said as what it is, not as a switch.
      const changed = async () => {
        const live = await (getWallet().provider as { request?: (a: { method: string }) => Promise<readonly Hex[]> } | undefined)?.request?.({ method: "eth_accounts" }).catch(() => undefined);
        if (!getWallet().account || (live && !live.length)) return lockedText(label);
        return (began && !isCurrent(began, now())) || (live && live[0]?.toLowerCase() !== account.toLowerCase()) ? cancelText(true) : undefined;
      };
      const first = await changed();
      if (first) throw new StillOpen(first);
      if (rejected(e)) {
        // The switch can be reported a moment after the rejection it caused, so give it that moment before taking the wallet's word.
        await new Promise((r) => setTimeout(r, 1500));
        if (over) throw e;
        const late = await changed();
        if (late) throw new StillOpen(late);
        throw new Error(rejectedText(label));
      }
      if (/authori[sz]ation window|insufficient funds/i.test(e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : "")) throw e;
      clearTimeout(stalled);
      if (left) {
        // The earlier request's lock stays and keeps watching the treasury, so this one needs no watch of its own. Only the wallet's
        // own "a request is already pending" answer is taken to mean it was not handed over; QoreX's real answer here named no cause.
        const codes: unknown[] = []; if (e instanceof BaseError) e.walk((x) => { codes.push((x as { code?: unknown }).code); return false; });
        const raw = e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : String(e);
        throw new Error(walletBusy(codes, raw)
          ? `${label}: the wallet did not take this request, because it is still holding an earlier one. Reject or close that wallet window, then press the button again. (${reason(e)})`
          : `${label}: the wallet reported an error, and it may or may not have taken this request. QoreX holds one request at a time, so if the earlier wallet window is still open that is the likely cause: reject or close it, and if QoreX then shows no other request, press the button again. If QoreX does show this request, approving it there still sends it. The page stays locked and keeps checking the treasury either way. (${reason(e)})`);
      }
      say(`${label}: the wallet reported an error, but the request may still be waiting in QoreX, and it is sent if you approve it there. Do not click the button again. `, false,
        h("span", {}, `This page is watching Diana for the transaction. To give up, reject the request in QoreX first. (${reason(e)}) `), stopButton());
      return Promise.race([onChain, new Promise<never>((_, reject) => setTimeout(() => reject(new StillOpen(
        `${label}: not seen on Diana after three minutes. If a request is still waiting in QoreX, reject it there: approving it would still carry out the action.`)), 180_000))]);
    });
    let hash: Hex;
    const pq = approval && to.toLowerCase() === approval.treasury.toLowerCase() ? approval : undefined;
    try { hash = await Promise.race([sending, onChain, stopped, switched]); }
    catch (e) { if (e instanceof StillOpen) leaveOpen({ label, account, to, data, from, pq }); throw e; }
    finally { clearTimeout(stalled); over = true; cancelWaiting = () => {}; sending.catch(() => {}); }
    say(`${label}: sent, waiting for the receipt.`, true);
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      // A failed transaction did not use up its approval, and now shows it to everyone: the page locks until it is voided or expires.
      if (pq) { leaveOpen({ label, account, to, data, from, pq }); throw new Error(`${label}: refused on chain (${hash}). Its post-quantum approval was not used up and can be read from that failed transaction, so it stays usable by anyone until it is voided or expires. Void it now.`); }
      throw new Error(`${label}: refused on chain.`);
    }
    const native = await nativeHash(hash);
    say(`${label}: accepted on chain. `, true, native && link(txUrl(native), "Open receipt"), native && " The explorer opens on Mainnet and says \"Transaction not found\" until you choose Testnet at its top. ", h("div", { class: "note mono" }, hash));
    return receipt;
  }
  /**
   * Signatures over the action's digest from as many loaded, enrolled keys as the treasury
   * requires, in ascending key-hash order as the contract demands. Valid for an hour.
   */
  async function signed(t: Hex, digest: (nonce: bigint, deadline: bigint) => Hex) {
    if (!keys.size) throw new Error("Load a backup file first: post-quantum keys are not kept in this browser.");
    const [nonce, block, needed] = await Promise.all([read<bigint>(t, "nonce"), pub.getBlock(), read<bigint>(t, "threshold")]);
    const enrolled = await Promise.all([...keys.keys()].map(async (k) => await read<boolean>(t, "isPqKey", [k]) ? k : undefined));
    const use = enrolled.filter((k): k is string => !!k).sort((x, y) => BigInt(x) < BigInt(y) ? -1 : 1).slice(0, Number(needed));
    if (BigInt(use.length) < needed) throw new Error(`This treasury needs ${needed} post-quantum keys to sign and ${use.length} ${use.length === 1 ? "is" : "are"} loaded. Load the other keys' backup files below.`);
    stillLive(); // the reads above took time; do not sign for an account that is no longer connected
    const me = owner(), others = loadedElsewhere(use, loadedUnder, me);
    if (others.length && keysAgreed !== me.toLowerCase()) throw new Error(`Not signed: the post-quantum keys loaded here were loaded while ${others.join(" and ")} was connected, and the connected account is now ${me}. If you switched accounts yourself, tick the box in the warning at the top of the treasury, or load the key files again; then repeat this.`);
    const deadline = block.timestamp + 3600n, message = hexToBytes(digest(nonce, deadline));
    const pairs = use.map((k) => mldsa87.keygen(hexToBytes(keys.get(k)!)));
    approval = { treasury: t, nonce, deadline };
    return { deadline, pubkeys: pairs.map((kp) => toHex(kp.publicKey)), sigs: pairs.map((kp) => toHex(mldsa87.sign(kp.secretKey, message))) };
  }
  const BLOCKS = 10_000n; // Diana refuses eth_getLogs over a wider range
  /** Every key hash the treasury's own events ever named, kept only if still enrolled. */
  async function enrolledKeys(r: Open): Promise<Hex[]> {
    const seen = new Set<string>([r.pqKeyHash.toLowerCase(), ...keys.keys(), ...added]);
    const latest = await pub.getBlockNumber();
    for (let from = r.createdBlock ? BigInt(r.createdBlock) : factoryBlock; from <= latest; from += BLOCKS) {
      const to = from + BLOCKS - 1n < latest ? from + BLOCKS - 1n : latest;
      for (const l of await pub.getContractEvents({ address: r.treasury, abi, fromBlock: from, toBlock: to }))
        if (l.eventName === "PqKeyEnrolled" || l.eventName === "PqKeyAdded") seen.add((l.args as { pqKeyHash: Hex }).pqKeyHash.toLowerCase());
    }
    const live = await Promise.all([...seen].map(async (k) => await read<boolean>(r.treasury, "isPqKey", [k]) ? k as Hex : undefined));
    return live.filter((k): k is Hex => !!k);
  }

  connectBtn.dataset.settles = "1";
  connectBtn.onclick = guard(async () => { await connect(walletOut); }, true);
  download.onclick = guard(async () => {
    const account = owner();
    if (!rec || !rec.pqSeed || rec.owner.toLowerCase() !== account.toLowerCase()) {
      if (rec?.treasury && rec.owner.toLowerCase() === account.toLowerCase()) throw new Error("Load your backup file to download it again.");
      const config = configuration(cap.value, days.value, deposit.value);
      const seed = toHex(crypto.getRandomValues(new Uint8Array(32)));
      rec = { kind: "tripwire-treasury", chainId: diana.id, owner: account, registry: addr.registry, factory,
        pqSeed: seed, pqKeyHash: keccak256(mldsa87.keygen(hexToBytes(seed)).publicKey),
        capNormal: cap.value, period: String(config.period), initialDeposit: deposit.value };
    } else if (!rec.treasury) {
      const config = configuration(cap.value, days.value, deposit.value);
      Object.assign(rec, { capNormal: cap.value, period: String(config.period), initialDeposit: deposit.value });
    }
    saveFile(); downloaded = true;
    say(rec.treasury ? "Backup downloaded." : "Backup downloaded. Confirm you saved it, then create the treasury.", true);
  });
  saved.onchange = validate;
  for (const el of settings) el.oninput = () => { if (!rec?.treasury) { downloaded = false; saved.checked = false; } validate(); };
  create.onclick = guard(async () => {
    const r = rec, kp = keypair();
    if (!r || r.treasury || !downloaded || !saved.checked) throw new Error("Download the key backup and confirm you saved it first.");
    // The factory accepts a production treasury only on its own fixed registry; check it is ours.
    if ((await read<Hex>(factory, "canonicalRegistry")).toLowerCase() !== addr.registry.toLowerCase()) throw new Error("The factory does not use Diana's canonical registry.");
    const limit = amount(r.capNormal), period = BigInt(r.period);
    const sig = mldsa87.sign(kp.secretKey, hexToBytes(treasuryDigests.create(r.registry, r.owner, limit, limit, period, false, r.pqKeyHash)));
    const receipt = await act("Create treasury", factory, encodeFunctionData({ abi, functionName: "createTreasury",
      args: [r.registry, limit, limit, period, false, toHex(kp.publicKey), toHex(sig)] }), amount(r.initialDeposit, true), 5_000_000n);
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== factory.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi, data: log.data, topics: log.topics });
        if (ev.eventName === "TreasuryCreated" && ev.args.owner.toLowerCase() === r.owner.toLowerCase()) { r.treasury = ev.args.treasury; r.createdBlock = receipt.blockNumber.toString(); }
      } catch { /* another event */ }
    }
    if (!r.treasury) throw new Error("The transaction succeeded but no TreasuryCreated event was found. Keep your backup and the receipt.");
    keys.clear(); loadedUnder.clear(); confirmed.clear(); added.clear(); pending = undefined; keys.set(r.pqKeyHash.toLowerCase(), r.pqSeed!); loadedUnder.set(r.pqKeyHash.toLowerCase(), owner()); chosen = NATIVE;
    remember(); saveFile();
    await render();
    out.append(h("div", { class: "result info" }, "A second backup file with the treasury's address was downloaded. Keep that one; it is the file this page loads later."));
  });

  another.onclick = guard(async () => {
    try { localStorage.removeItem(storageKey()); } catch { /* nothing was stored */ }
    rec = undefined; keys.clear(); loadedUnder.clear(); confirmed.clear(); added.clear(); pending = undefined; typed = {}; chosen = NATIVE; downloaded = false; saved.checked = false; dashboard.replaceChildren();
    say("Ready for a new treasury. The one you had open is untouched on Diana; its backup file opens it again below.", true);
  });

  /**
   * A treasury is genuine only if the current factory's own TreasuryCreated event records it for
   * this owner on the canonical registry. What the contract at that address says about itself
   * proves nothing: any contract can answer owner(), registry() and isPqKey() as it likes.
   */
  async function createdByFactory(r: Open) {
    const find = async (fromBlock: bigint, toBlock: bigint) => (await pub.getContractEvents({ address: factory, abi, eventName: "TreasuryCreated",
      args: { owner: r.owner, treasury: r.treasury, registry: addr.registry }, fromBlock, toBlock, strict: true }))
      .some((l) => l.address.toLowerCase() === factory.toLowerCase() && l.args.rehearsal === false);
    const latest = await pub.getBlockNumber();
    const hint = r.createdBlock === undefined ? undefined : BigInt(r.createdBlock);
    if (hint !== undefined && hint >= factoryBlock && hint <= latest && await find(hint, hint)) return true;
    for (let from = factoryBlock; from <= latest; from += LOG_SPAN) {
      const to = from + LOG_SPAN - 1n < latest ? from + LOG_SPAN - 1n : latest;
      if (await find(from, to)) return true;
    }
    return false;
  }
  async function check(r: Record_) {
    if (!r.treasury) return;
    if (!await createdByFactory(r as Open)) throw new Error("Tripwire's factory has no record of creating that treasury for the account in this file. Do not send anything to that address.");
    const [registry, isRehearsal, enrolled] = await Promise.all([read<Hex>(r.treasury, "registry"),
      read<boolean>(r.treasury, "rehearsal"), read<boolean>(r.treasury, "isPqKey", [r.pqKeyHash])]);
    if (registry.toLowerCase() !== addr.registry.toLowerCase() || isRehearsal) throw new Error("That treasury does not use the canonical registry.");
    if (!enrolled) throw new Error("That file's post-quantum key is not enrolled in the treasury. It may have been removed; open the treasury with a key that is still enrolled.");
    if (r.pqSeed && hashOf(r.pqSeed).toLowerCase() !== r.pqKeyHash.toLowerCase()) throw new Error("The backup's seed does not match its key hash.");
  }
  const stat = (k: string, v: string, n = "") => h("div", { class: "card stat" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v), h("div", { class: "n" }, n));
  async function asset(t: Hex, token: Hex): Promise<Asset> {
    const [limit, left, [set]] = await Promise.all([read<bigint>(t, "currentCap", [token]), read<bigint>(t, "remainingAllowance", [token]), read<[bigint, bigint]>(t, "caps", [token])]);
    if (token === NATIVE) return { token, symbol: "QOR", decimals: 18, held: await pub.getBalance({ address: t }), limit, left, set };
    const held = await read<bigint>(token, "balanceOf", [t]);
    // The stand-in was deployed for Tripwire's record with 18 decimals and answers neither question itself.
    if (token.toLowerCase() === standInToken.toLowerCase()) return { token, symbol: "TEST", decimals: 18, held, limit, left, set };
    const [symbol, decimals] = await Promise.all([read<string>(token, "symbol").catch(() => "unnamed"), read<unknown>(token, "decimals").catch(() => undefined)]);
    return { token, symbol: typeof symbol === "string" ? symbol : "unnamed", decimals: knownDecimals(decimals), held, limit, left, set };
  }
  const show = showAmount, units = baseUnits;
  async function render() {
    dashboard.replaceChildren();
    const r = rec;
    if (!r?.treasury) return;
    const t = r.treasury, open = r as Open, me = owner();
    const view: View = { pass: ++pass, account: me };
    const tracked = [NATIVE, ...(r.tokens ?? [])];
    const [all, keyCount, needed, frozen, guardian, level, holder, enrolled] = await Promise.all([readAssets(tracked, (x) => asset(t, x)),
      read<bigint>(t, "keyCount"), read<bigint>(t, "threshold"), read<boolean>(t, "frozen"), read<Hex>(t, "guardian"), read<number>(t, "level"), read<Hex>(t, "owner"), enrolledKeys(open)]);
    // The reads above take time. If the wallet's account changed or a newer drawing began meanwhile,
    // this one describes a page that no longer exists and must not be shown.
    if (!isCurrent(view, now()) || rec !== r) return;
    if (!left) try {
      // A request left with the wallet before a reload still locks the page.
      const kept = readLock(localStorage.getItem(openKey(t)), t);
      if (kept) { left = kept; slot = openKey(t); trouble = false; capped = false; drawOpen(); void watchOpen(kept); }
      else localStorage.removeItem(openKey(t));
    } catch { /* nothing kept */ }
    const assets = all.filter((x): x is Asset => !("unreadable" in x)), unreadable = all.filter((x) => "unreadable" in x).map((x) => x.token);
    if (!assets.some((x) => x.token.toLowerCase() === chosen.toLowerCase())) chosen = NATIVE;
    const isOwner = holder.toLowerCase() === me.toLowerCase(), isGuardian = guardian.toLowerCase() === me.toLowerCase();
    const stopped = frozen || level >= 2;
    const cur = assets.find((x) => x.token.toLowerCase() === chosen.toLowerCase())!;
    const loaded = enrolled.filter((k) => keys.has(k.toLowerCase())).length, readBack = enrolled.filter((k) => confirmed.has(k.toLowerCase())).length;
    const name = assetLabel(cur), exact = cur.decimals !== undefined;
    let followUp: Child = null;
    const short = (x: string) => `${x.slice(0, 8)}…${x.slice(-6)}`;
    const keep = (id: string, initial: string, attrs: Record<string, unknown> = {}) => {
      const el = input(id, typed[`${t}${id}`] ?? initial, attrs);
      el.addEventListener("input", () => { typed[`${t}${id}`] = el.value; });
      return el;
    };
    const to = keep("treasury-to", "", { placeholder: "0x…", spellcheck: "false" }), value = keep("treasury-amount", cur.token === NATIVE ? "0.1" : "1", { inputmode: "decimal" });
    const newCap = input("treasury-newcap", exact ? formatUnits(cur.set, cur.decimals!) : "", { inputmode: "decimal" }), who = keep("treasury-guardian", "", { placeholder: "0x… (empty removes the guardian)", spellcheck: "false" });
    const top = keep("treasury-topup", "1", { inputmode: "decimal" });
    const tokenAt = keep("treasury-token", "", { placeholder: "0x… token contract", spellcheck: "false" });
    const newOwner = keep("treasury-newowner", "", { placeholder: "0x… new owner account", spellcheck: "false" });
    const count = input("treasury-threshold", String(needed), { inputmode: "numeric" });
    const target = keep("treasury-call-target", "", { placeholder: "0x… contract to call", spellcheck: "false" }), callValue = keep("treasury-call-value", "0", { inputmode: "decimal" });
    const fn = keep("treasury-call-fn", "", { placeholder: "approve(address,uint256)", spellcheck: "false" }), fnArgs = keep("treasury-call-args", "", { placeholder: "0x…, 1000000000000000000", spellcheck: "false" });
    const rawData = keep("treasury-call-data", "", { placeholder: "0x… (instead of the two fields above)", spellcheck: "false" });
    const preset = (to_: Hex, f: string, x: string) => guard(async () => {
      for (const [el, v] of [[target, to_], [callValue, "0"], [fn, f], [fnArgs, x], [rawData, ""]] as const) { el.value = v; el.dispatchEvent(new Event("input")); }
      say("Filled in. Nothing was sent; read the fields, then send the call.", true);
    });
    const pick = h("select", { id: "treasury-asset" }, ...assets.map((x) => h("option", { value: x.token, selected: x === cur }, assetLabel(x))));
    pick.onchange = guard(async () => { chosen = pick.value as Hex; await render(); });
    const lose = h("select", { id: "treasury-removekey" }, ...enrolled.map((k) => h("option", { value: k }, `${short(k)}${confirmed.has(k.toLowerCase()) ? " (backup read back here)" : keys.has(k.toLowerCase()) ? " (made here, backup not read back)" : " (not loaded)"}`)));
    const recipient = () => { if (!isAddress(to.value.trim())) throw new Error("Enter the address to pay."); return to.value.trim() as Hex; };
    const button = (label: string, fn: () => Promise<void>, ghost = false, disabled = false) =>
      h("button", { class: ghost ? "ghost" : false, disabled, onclick: guard(async () => {
        if (!isCurrent(view, now())) { await render(); throw new Error("The connected account or the page changed since this was drawn. It has been redrawn for the account now connected; check it and try again."); }
        unit = (v) => show(cur, v); followUp = null;
        await fn(); await render();
        if (followUp) out.append(followUp);
      }) }, label);
    const refreshButton = h("button", { class: "ghost", "data-settles": "1", onclick: guard(async () => { if (left) await checkOpen(left); await render(); }, true) }, "Refresh");
    const forget = (token: Hex) => button("Stop showing", async () => {
      r.tokens = (r.tokens ?? []).filter((x) => x.toLowerCase() !== token.toLowerCase());
      if (chosen.toLowerCase() === token.toLowerCase()) chosen = NATIVE;
      remember(); say("Token removed from this page's view. Nothing was sent and the treasury still holds whatever it held.", true);
    }, true);
    const track = async (token: Hex) => {
      if (!isAddress(token)) throw new Error("Enter the token contract's address.");
      if (!(await pub.getCode({ address: token }))) throw new Error("There is no contract at that address on Diana.");
      try { await read<bigint>(token, "balanceOf", [t]); } catch { throw new Error("That contract does not answer balanceOf, so it is not a token this page can show."); }
      if (!tracked.some((x) => x.toLowerCase() === token.toLowerCase())) r.tokens = [...(r.tokens ?? []), token];
      chosen = token; remember();
      say("Token added to this page's view of the treasury. Nothing was sent.", true);
    };
    const standIn = cur.token.toLowerCase() === standInToken.toLowerCase();
    const elsewhere = loadedElsewhere([...keys.keys()], loadedUnder, me);
    const agree = h("input", { type: "checkbox", id: "treasury-keys-agree", "data-settles": "1", checked: keysAgreed === me.toLowerCase(), style: "width:auto;display:inline-block;margin-right:0.5em;vertical-align:middle" });
    agree.onchange = () => { keysAgreed = agree.checked ? me.toLowerCase() : undefined; };
    const parts: Child[] = [
      h("h3", {}, "Your treasury"), h("p", { class: "note" }, link(addrUrl(t), t)),
      elsewhere.length > 0 && h("div", { class: "result no" }, h("b", {}, "The post-quantum keys loaded here were loaded under another account. "),
        `They were loaded while ${elsewhere.join(" and ")} was connected. The connected account is now ${me}, and anything those keys sign is sent from it: payments, calls, key changes and replacing the owner. Continue only if you switched accounts yourself. `,
        h("label", { for: agree.id }, agree, `Use the loaded keys from ${me}`)),
      isOwner && r.owner.toLowerCase() !== me.toLowerCase() && h("div", { class: "result info" }, h("b", {}, "This treasury was created by another account. "),
        `${r.owner} created it and ownership was moved to yours. Whoever holds its post-quantum keys can move everything in it, so deposit only if every one of those keys is yours.`),
      !isOwner && h("div", { class: "result no" }, h("b", {}, "The connected account is not this treasury's owner. "),
        `Its owner is ${holder}. Everyday-key payments and deposits are switched off here. The post-quantum keys work from any account, which is how an owner whose everyday key is lost or stolen takes the treasury back. Do not send funds to a treasury you did not create.`),
      h("div", { class: "grid" },
        ...assets.map((x) => stat(`${assetLabel(x)} held`, show(x, x.held), x.set === 0n ? "no everyday limit: only the post-quantum keys can pay it"
          : stopped ? `everyday limit ${show(x, x.set)} once the key is active` : `everyday limit ${show(x, x.limit)}, ${show(x, x.left)} left this period`)),
        stat("Post-quantum approval", `${needed} of ${keyCount}`, loaded ? `${loaded} loaded from backup files` : "load a backup file to sign"),
        stat("Everyday key", frozen ? "Frozen" : level >= 2 ? "Stopped" : "Active", frozen ? "lifted only by the post-quantum keys" : `alarm level ${level}`),
        stat("Guardian", BigInt(guardian) ? short(guardian) : "None", BigInt(guardian) ? "can freeze, cannot spend" : "no account named to freeze")),
      h("div", { class: "grid treasury-actions" },
        h("div", { class: "card" }, h("h3", {}, "Pay"), field("Asset", pick as unknown as HTMLInputElement), field("To", to), field(`Amount (${name})`, value),
          h("div", { class: "row" },
            button("Pay with the everyday key", async () => {
              const dest = recipient(), wei = units(cur, value.value);
              await act("Everyday-key payment", t, encodeFunctionData({ abi, functionName: "spend", args: [cur.token, dest, wei] }), undefined, undefined, `Paying ${paymentDetail(cur, wei, dest)}`);
            }, false, stopped || !isOwner || cur.set === 0n || !exact),
            button("Pay with the post-quantum keys", async () => {
              const dest = recipient(), wei = units(cur, value.value);
              const proof = await signed(t, (n, d) => treasuryDigests.spend(t, n, d, cur.token, dest, wei));
              await act("Post-quantum payment", t, encodeFunctionData({ abi, functionName: "spendPQ", args: [cur.token, dest, wei, proof] }), undefined, undefined, `Paying ${paymentDetail(cur, wei, dest)}`);
            }, true, !exact)),
          h("p", { class: "note" }, !exact ? `${name} does not report its decimals, so this page will not turn a typed amount into its units. Pay it with the scripts in the repository, which take exact base units.`
            : !isOwner ? "Only the owner's account can use the everyday key."
            : stopped ? "The everyday key cannot pay while it is frozen or stopped. The post-quantum keys still can, with no limit."
            : cur.set === 0n ? `${name} has no everyday limit, so the everyday key cannot pay it at all. Set a limit with the post-quantum keys, or pay with them.`
            : "The everyday key is refused above what is left of its limit, and while frozen. The post-quantum keys have no limit.")),
        h("div", { class: "card" }, h("h3", {}, `Limit and deposit: ${name}`), field(`New everyday limit per period (${name}, 0 turns the everyday key off for it)`, newCap),
          button("Change the limit with the post-quantum keys", async () => {
            const wei = units(cur, newCap.value, true);
            const proof = await signed(t, (n, d) => treasuryDigests.setCap(t, n, d, cur.token, wei, wei));
            await act("Change limit", t, encodeFunctionData({ abi, functionName: "setCapPQ", args: [cur.token, wei, wei, proof] }), undefined, undefined,
              `Everyday limit for ${name}: ${wei} base units per period${cur.token === NATIVE ? "" : ` of the token contract ${cur.token}`}.`);
          }, true, !exact),
          field(`Deposit from your wallet (${name})`, top),
          button("Deposit", async () => {
            const wei = units(cur, top.value);
            // Checked again here, at the moment of sending, against the account connected now.
            requireOwner(getWallet().account, await read<Hex>(t, "owner"));
            const mine = cur.token === NATIVE ? await pub.getBalance({ address: me }) : await read<bigint>(cur.token, "balanceOf", [me]);
            if (mine < wei) throw new Error(`Not sent: your wallet holds ${show(cur, mine)} and the deposit is ${show(cur, wei)}.${standIn ? " Mint stand-in tokens to your wallet first, with the button below." : ""}`);
            if (cur.token === NATIVE) await act("Deposit", t, "0x", wei, 100_000n, `Depositing ${paymentDetail(cur, wei, t)}`);
            else await act("Token deposit", cur.token, encodeFunctionData({ abi, functionName: "transfer", args: [t, wei] }), undefined, 300_000n, `Depositing ${paymentDetail(cur, wei, t)}`,
              `QoreX reads this one as a token transfer: check that it names ${t} as the recipient and the amount above, then approve once.`);
          }, true, !isOwner || !exact),
          standIn && button("Mint 100 stand-in tokens to the treasury", async () => {
            await act("Mint stand-in tokens", cur.token, encodeFunctionData({ abi, functionName: "mint", args: [t, parseUnits("100", 18)] }), undefined, 300_000n);
          }, true),
          standIn && button("Mint 100 stand-in tokens to your wallet", async () => {
            await act("Mint stand-in tokens to your wallet", cur.token, encodeFunctionData({ abi, functionName: "mint", args: [me, parseUnits("100", 18)] }), undefined, 300_000n);
          }, true),
          standIn && h("p", { class: "note" }, "This is Tripwire's stand-in token: anyone can mint it and it is worth nothing. It is here so the token limits can be tried; it is not a real Diana asset.")),
        h("div", { class: "card" }, h("h3", {}, "Tokens"),
          h("p", {}, "The treasury holds any ERC-20 sent to its address. Each token has its own everyday limit, and a token with no limit can only be paid by the post-quantum keys."),
          field("Token contract", tokenAt),
          h("div", { class: "row" },
            button("Show this token", async () => { await track(tokenAt.value.trim() as Hex); }),
            button("Use the stand-in test token", async () => { await track(standInToken); }, true)),
          ...assets.filter((x) => x.token !== NATIVE).map((x) => h("p", { class: "note" }, `${assetLabel(x)}: `, h("code", {}, x.token), " ", forget(x.token))),
          ...unreadable.map((x) => h("div", { class: "result no" }, "This token contract could not be read, so it is left out above: ", h("code", {}, x), " ", forget(x))),
          h("p", { class: "note" }, "The page reads a token's name, decimals and balance from the token contract itself and has not checked that contract, so every token is shown with its address and only the chain's own coin is called plain QOR. A token that does not report its decimals can be seen but not paid from here. Tokens that take a fee on transfer are counted at the amount sent.")),
        h("div", { class: "card" }, h("h3", {}, "Freeze"),
          h("p", {}, frozen ? "The everyday key is frozen. Only the post-quantum keys lift it." : "Stop the everyday key at once, for example if you think it was stolen."),
          frozen
            ? button("Unfreeze with the post-quantum keys", async () => {
              await act("Unfreeze", t, encodeFunctionData({ abi, functionName: "unfreezePQ", args: [await signed(t, (n, d) => treasuryDigests.unfreeze(t, n, d))] }), undefined, undefined, `Lifting the freeze on treasury ${t}.`);
            })
            : button("Freeze the everyday key", async () => { await act("Freeze", t, encodeFunctionData({ abi, functionName: "freeze" }), undefined, undefined, `Freezing the everyday key of treasury ${t}.`); }, false, !isOwner && !isGuardian),
          field("Guardian address", who),
          button("Set guardian with the post-quantum keys", async () => {
            const g = who.value.trim() === "" ? NATIVE : who.value.trim() as Hex;
            if (!isAddress(g)) throw new Error("Enter a guardian address, or leave it empty to remove the guardian.");
            const proof = await signed(t, (n, d) => treasuryDigests.setGuardian(t, n, d, g));
            await act("Set guardian", t, encodeFunctionData({ abi, functionName: "setGuardianPQ", args: [g, proof] }), undefined, undefined, BigInt(g) ? `Naming ${g} as guardian: it can freeze the everyday key and nothing else.` : "Removing the guardian.");
          }, true)),
        h("div", { class: "card" }, h("h3", {}, "Post-quantum keys"),
          h("p", {}, `${needed} of ${keyCount} enrolled ${keyCount === 1n ? "key" : "keys"} must sign. ${loaded} can sign in this page; the backup ${readBack === 1 ? "file" : "files"} of ${readBack} ${readBack === 1 ? "has" : "have"} been read back here.`),
          button(pending ? "Download the new key's backup again" : "Make a new key and download its backup", async () => {
            if (!pending) {
              const seed = toHex(crypto.getRandomValues(new Uint8Array(32)));
              pending = { treasury: t, seed, hash: keccak256(mldsa87.keygen(hexToBytes(seed)).publicKey), readBack: false };
            }
            saveFile({ ...r, pqSeed: pending.seed, pqKeyHash: pending.hash }, `-key-${pending.hash.slice(2, 10)}`);
            followUp = h("div", { class: "result info" }, h("b", {}, "Nothing is enrolled yet. Now load the new key's backup file. "),
              `It was offered as a download ending in -key-${pending.hash.slice(2, 10)}.json. Choose it under "Open a treasury from its backup file" below. Only after this page has read that file back can the key ${short(pending.hash)} be enrolled, so a download that was never saved cannot leave a key on the treasury.`);
          }),
          pending && h("p", { class: "note" }, pending.readBack
            ? `The backup of the new key ${short(pending.hash)} has been read back. It can be enrolled now.`
            : `A new key ${short(pending.hash)} is waiting: load its backup file below before it can be enrolled.`),
          pending && button("Enroll the new key with the post-quantum keys", async () => {
            const p = pending!;
            requireReadBack(p);
            const kp = mldsa87.keygen(hexToBytes(p.seed));
            const proof = await signed(t, (n, d) => treasuryDigests.addKey(t, n, d, p.hash));
            const possession = toHex(mldsa87.sign(kp.secretKey, hexToBytes(treasuryDigests.enroll(t, p.hash))));
            await act("Add key", t, encodeFunctionData({ abi, functionName: "addKeyPQ", args: [toHex(kp.publicKey), possession, proof] }), undefined, undefined, `Enrolling a new post-quantum key, ${p.hash}.`);
            keys.set(p.hash.toLowerCase(), p.seed); loadedUnder.set(p.hash.toLowerCase(), owner()); confirmed.add(p.hash.toLowerCase()); added.add(p.hash.toLowerCase());
            pending = undefined;
          }, true, !pending.readBack),
          pending && button("Discard the new key", async () => {
            const gone = pending!.hash; pending = undefined;
            say(`The new key ${short(gone)} was discarded. Nothing was enrolled. Its backup file is of no use and can be deleted.`, true);
          }),
          field("Keys that must sign", count),
          button("Set how many must sign", async () => {
            if (!/^\d{1,2}$/.test(count.value)) throw new Error("Enter a whole number of keys.");
            const n = BigInt(count.value);
            requireKeysRemain({ enrolled, confirmed, threshold: needed, newThreshold: n });
            const proof = await signed(t, (nonce, d) => treasuryDigests.setThreshold(t, nonce, d, n));
            await act("Set threshold", t, encodeFunctionData({ abi, functionName: "setThresholdPQ", args: [n, proof] }), undefined, undefined, `Requiring ${n} of ${keyCount} post-quantum keys to sign from now on.`);
          }, true),
          field("Enrolled key", lose as unknown as HTMLInputElement),
          button("Remove this key", async () => {
            const gone = lose.value as Hex;
            requireKeysRemain({ enrolled, confirmed, threshold: needed, remove: gone });
            const proof = await signed(t, (n, d) => treasuryDigests.removeKey(t, n, d, gone));
            await act("Remove key", t, encodeFunctionData({ abi, functionName: "removeKeyPQ", args: [gone, proof] }), undefined, undefined, `Removing the post-quantum key ${gone}. It will never be able to sign for this treasury again.`);
            keys.delete(gone.toLowerCase()); loadedUnder.delete(gone.toLowerCase()); confirmed.delete(gone.toLowerCase());
            // Keep the record this browser reopens pointed at a key that is still enrolled.
            if (r.pqKeyHash.toLowerCase() === gone.toLowerCase()) {
              const next = enrolled.find((k) => k.toLowerCase() !== gone.toLowerCase() && confirmed.has(k.toLowerCase()));
              if (next) { r.pqKeyHash = next; r.pqSeed = keys.get(next.toLowerCase()); remember(); }
            }
          }, true, keyCount <= needed),
          h("p", { class: "note" }, "A new key's backup file downloads before the transaction is sent; if the transaction is refused, that file opens nothing. A key counts here only once its file has been loaded under \"Open a treasury from its backup file\": the page will not remove a key, or raise the number that must sign, unless enough of the keys that remain have had their files read back."),
          h("p", { class: "note" }, h("b", {}, "Lost a key? "), "If the keys you still hold are enough to sign, load them, remove the lost key and add a new one. If they are not enough, nothing above the limits can ever move again and nobody can change that. A second key kept somewhere else, with one signature required, is the protection against losing one.")),
        h("div", { class: "card" }, h("h3", {}, "Owner"),
          h("p", {}, "The owner is the account whose everyday key pays inside the limits: ", h("code", {}, holder), "."),
          field("New owner", newOwner),
          button("Replace the owner with the post-quantum keys", async () => {
            const next = newOwner.value.trim() as Hex;
            if (!isAddress(next) || BigInt(next) === 0n) throw new Error("Enter the new owner's account address.");
            const proof = await signed(t, (n, d) => treasuryDigests.setOwner(t, n, d, next));
            await act("Replace owner", t, encodeFunctionData({ abi, functionName: "setOwnerPQ", args: [next, proof] }), undefined, undefined, `Making ${next} the owner. The everyday key of ${holder} stops working for this treasury.`);
          }, true),
          h("p", { class: "note" }, "Any account can send this, so it works when the everyday key is lost or stolen: connect any wallet, load the backup files and name a new owner. The old owner's everyday key stops working at once. Check the address: a wrong one hands the everyday limits to someone else until the post-quantum keys replace it again. The same backup files open the treasury from the new owner's wallet."))),
      h("div", { class: "card treasury-call" }, h("h3", {}, "Call another contract"),
        h("p", {}, "Stake, swap, vote or approve a spender from the treasury. Only the post-quantum keys can do this, and they sign the exact contract, QOR amount and data."),
        h("div", { class: "result info" }, h("b", {}, "A call can move everything the treasury holds. "), "The page checks that the call would succeed, not what it does. Send only a call whose contract and data you understand, and never one somebody else gave you to paste."),
        h("div", { class: "row" }, field("Contract", target), field("QOR sent with the call", callValue)),
        h("div", { class: "row" }, field("Function", fn), field("Arguments, comma-separated (token amounts in the smallest unit)", fnArgs)),
        field("Or the full calldata", rawData),
        h("div", { class: "row" },
          button("Send the call with the post-quantum keys", async () => {
            const dest = target.value.trim() as Hex;
            if (!isAddress(dest)) throw new Error("Enter the contract to call.");
            if (dest.toLowerCase() === t.toLowerCase()) throw new Error("The treasury cannot call itself. Use the actions above to change its settings.");
            if (!(await pub.getCode({ address: dest }))) throw new Error("There is no contract at that address on Diana. To send QOR to an account, use Pay.");
            const { data, typed } = resolveCall({ fn: fn.value, args: fnArgs.value, data: rawData.value });
            const wei = amount(callValue.value, true);
            const proof = await signed(t, (n, d) => treasuryDigests.execute(t, n, d, dest, wei, data));
            await act(`Call ${short(dest)} (${data.slice(0, 10)})`, t, encodeFunctionData({ abi, functionName: "executePQ", args: [dest, wei, data, proof] }), undefined, undefined,
              describeCall({ target: dest, value: wei, data, typed }).join(" "));
          }),
          h("button", { class: "ghost", onclick: preset(standInToken, "approve(address,uint256)", `${standInStaking}, 10000000000000000000`) }, "Example: approve the stand-in staking contract for 10 tokens"),
          h("button", { class: "ghost", onclick: preset(standInStaking, "stake(uint256)", "10000000000000000000") }, "Example: stake 10 stand-in tokens")),
        h("p", { class: "note" }, "The two examples use Tripwire's stand-in token and a stand-in staking contract that only records a balance. They are not real Diana assets or a real protocol. Stake after approve, and only if the treasury holds 10 stand-in tokens.")),
      h("div", { class: "card" }, h("h3", {}, "Void unused approvals"),
        h("p", { class: "note" }, "Every post-quantum approval is signed for the treasury's current nonce and is good for an hour, whoever sends it. If you rejected or abandoned a request and are not sure its wallet window is gone, this uses the nonce up so that request can never be carried out."),
        button("Void unused approvals with the post-quantum keys", () => voidApprovals(t), true)),
      refreshButton];
    dashboard.replaceChildren(...parts.filter((x): x is Node | string => !!x));
    lockWhileOpen();
  }

  const load = h("input", { type: "file", id: "treasury-backup", accept: ".json,application/json" });
  load.dataset.settles = "1";
  load.onchange = guard(async () => {
    const file = load.files?.[0];
    if (!file) return;
    if (file.size > 16384) throw new Error("Backup file is too large.");
    let json: unknown;
    try { json = JSON.parse(await file.text()); } catch { throw new Error("That file is not JSON."); }
    const candidate = parse(json, owner());
    if (!candidate.pqSeed) throw new Error("Backup needs a 32-byte ML-DSA-87 seed.");
    if (!candidate.treasury) throw new Error("Use the backup downloaded after creation, which has the treasury's address.");
    if (pending && isPendingKey(pending, candidate)) {
      pending.readBack = true; load.value = "";
      await render(); say("The new key's backup was read back and matches. Enroll it with the button under Post-quantum keys.", true);
      return;
    }
    await check(candidate);
    const same = rec?.treasury?.toLowerCase() === candidate.treasury.toLowerCase();
    if (!same) { keys.clear(); loadedUnder.clear(); confirmed.clear(); added.clear(); pending = undefined; chosen = NATIVE; }
    keys.set(candidate.pqKeyHash.toLowerCase(), candidate.pqSeed); loadedUnder.set(candidate.pqKeyHash.toLowerCase(), owner()); confirmed.add(candidate.pqKeyHash.toLowerCase());
    if (same && rec) { if (!rec.pqSeed) rec.pqSeed = candidate.pqSeed, rec.pqKeyHash = candidate.pqKeyHash; } else rec = candidate;
    remember();
    load.value = "";
    await render(); say(same && keys.size > 1 ? `Key verified. ${keys.size} keys are loaded for this treasury.` : "Backup verified against the treasury on Diana.", true);
  }, true);

  const element = h("section", { id: "own-treasury", class: "vault-section treasury-section" },
    sectionHeading("Create your own", "Connect QoreX on the Diana testnet. The factory creates the treasury; the quantum-safe (post-quantum) key is made in this page and saved to a file you keep."),
    h("div", { class: "result no" }, h("b", {}, "Diana testnet only. Test QOR and unaudited contracts. "), "Do not use with real funds. The factory creates this treasury on the canonical registry, the only one it accepts outside a rehearsal."),
    h("div", { class: "tools-wallet" }, connectBtn, walletOut),
    h("div", { class: "card" },
      h("div", { class: "row" }, field("Everyday limit per period (QOR)", cap), field("Period (days)", days), field("First deposit (QOR, 0 is fine)", deposit)), problem,
      h("p", { class: "note" }, "The backup file holds the post-quantum key. Anyone with it can move everything, and without it nothing above the limit can ever move. It stays in this page's memory only and is never stored in the browser. Your account needs a registered post-quantum key and an open EVM window on QoreChain before it can send any EVM transaction."),
      windowNote,
      download, h("label", { for: saved.id }, saved, "I saved the file and understand that losing it locks the treasury above its limit"), create, another),
    dashboard, openNote, out,
    h("div", { class: "card" }, h("h3", {}, "Open a treasury from its backup file"),
      h("p", {}, "Connect a wallet, then choose a backup file. With a treasury open, choosing another of its keys' files adds that key for signing."), field("Backup file", load)));
  validate();
  void sizeWindow().catch(() => windowNote.replaceChildren("Open an EVM window in QoreX large enough for every transaction you plan to send: QoreX counts each one's maximum fee, plus any QOR it sends, against the window."));
  return { element, refresh: async () => {
    pass++; // whatever is still being drawn was for the previous account
    if (!keepLog) out.replaceChildren(); // receipts and notes in the log were for the previous account
    keepLog = false;
    keysAgreed = undefined; // agreeing to use another account's loaded keys holds for one connection only
    cancelWaiting();
    const account = getWallet().account;
    if (account) connectBtn.textContent = `${account.slice(0, 6)}…${account.slice(-4)}`;
    if (keepOpen(rec, account)) {
      // The same in both directions: an open treasury and the keys loaded for it stay, redrawn for the new account.
      dashboard.replaceChildren(); validate();
      try { await render(); } catch (e) { say(reason(e)); }
      validate(); lockWhileOpen();
      return;
    }
    rec = undefined; keys.clear(); loadedUnder.clear(); confirmed.clear(); added.clear(); pending = undefined; typed = {}; chosen = NATIVE; downloaded = false; saved.checked = false; dashboard.replaceChildren();
    if (account) connectBtn.textContent = `${account.slice(0, 6)}…${account.slice(-4)}`;
    try {
      const stored = account && localStorage.getItem(storageKey());
      if (stored) { const candidate = parse(JSON.parse(stored), owner()); await check(candidate); rec = candidate; validate(); await render(); }
    } catch (e) { say(reason(e)); }
    validate(); lockWhileOpen();
  } };
}
