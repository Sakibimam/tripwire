// Decisions the treasury page makes that must not depend on timing, on a download having been
// saved, or on what a token contract says about itself. Kept free of the DOM so they are tested.
import { decodeFunctionData, encodeFunctionData, formatEther, formatUnits, isAddress, parseAbi, parseUnits, type Hex } from "viem";

export const NATIVE: Hex = "0x0000000000000000000000000000000000000000";
const same = (x?: string, y?: string) => !!x && !!y && x.toLowerCase() === y.toLowerCase();

/** A drawing of the dashboard: which pass it was and which account it was drawn for. */
export type View = { pass: number; account?: Hex };
/** True only if nothing was redrawn and the wallet's account did not change since `view` began. */
export const isCurrent = (view: View, now: View) => view.pass === now.pass && same(view.account, now.account);

/** Deposits go only to a treasury the connected account owns right now. Throws otherwise. */
export function requireOwner(connected: Hex | undefined, ownerOnChain: Hex) {
  if (!same(connected, ownerOnChain)) throw new Error(`Not sent: the connected account is not this treasury's owner (${ownerOnChain}). Deposit only into a treasury your own account owns.`);
}

/**
 * Refuses a key removal or a threshold change that would leave fewer usable keys than must
 * sign. A key counts as usable only if it is enrolled and its backup file has been read back by
 * this page; a file that was merely offered for download may never have been saved.
 */
export function requireKeysRemain(o: { enrolled: Hex[]; confirmed: Iterable<string>; threshold: bigint; remove?: Hex; newThreshold?: bigint }) {
  const confirmed = new Set([...o.confirmed].map((k) => k.toLowerCase()));
  const left = o.enrolled.filter((k) => !same(k, o.remove) && confirmed.has(k.toLowerCase())).length;
  const needed = o.newThreshold ?? o.threshold;
  if (BigInt(left) < needed) {
    throw new Error(`Not sent: afterwards ${needed} ${needed === 1n ? "key" : "keys"} must sign, and this page has read back the backup ${left === 1 ? "file" : "files"} of only ${left} that would still be enrolled. `
      + "Load the backup file of every key you are keeping first, so it is certain those files exist and work.");
  }
}

/** A token's decimals as the page will use them, or undefined if the contract's answer cannot be trusted for arithmetic. */
export function knownDecimals(value: unknown): number | undefined {
  const n = typeof value === "bigint" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 36 ? n : undefined;
}

export type Asset = { token: Hex; symbol: string; decimals?: number; held: bigint; limit: bigint; left: bigint; set: bigint };
export type Unreadable = { token: Hex; unreadable: true };

/** How an asset is named on the page. Only the chain's own coin is ever shown as bare "QOR". */
export function assetLabel(x: { token: Hex; symbol: string }): string {
  if (x.token === NATIVE) return "QOR";
  const symbol = x.symbol.replace(/[^\x20-\x7e]/g, "").trim().slice(0, 12) || "token";
  return `${symbol} token ${x.token.slice(0, 8)}…${x.token.slice(-6)}`;
}

/** Converts what was typed into the asset's base units. Refuses when the decimals are unknown. */
export function baseUnits(x: Pick<Asset, "token" | "symbol" | "decimals">, text: string, zero = false): bigint {
  const name = assetLabel(x);
  if (x.decimals === undefined) throw new Error(`Not sent: ${name} does not report its decimals, so this page cannot turn an amount into the token's units safely. Use the scripts in the repository, which take exact base units.`);
  if (!/^\d+(\.\d+)?$/.test(text) || (text.split(".")[1]?.length ?? 0) > x.decimals) throw new Error(`Enter a ${name} amount with at most ${x.decimals} decimal places.`);
  const v = parseUnits(text, x.decimals);
  if ((!zero && v === 0n) || v >= 1n << 128n) throw new Error(`Enter a ${zero ? "non-negative" : "positive"} ${name} amount.`);
  return v;
}

export const showAmount = (x: Pick<Asset, "token" | "symbol" | "decimals">, v: bigint) =>
  x.decimals === undefined ? `${v} base units of ${assetLabel(x)}` : `${Number(formatUnits(v, x.decimals)).toLocaleString("en", { maximumFractionDigits: 4 })} ${x.token === NATIVE ? "QOR" : assetLabel(x)}`;

/** What the owner is shown before the wallet opens: the exact units and the token contract. */
export const paymentDetail = (x: Pick<Asset, "token" | "symbol" | "decimals">, v: bigint, to: Hex) =>
  x.token === NATIVE ? `${showAmount(x, v)} (${v} wei) to ${to}.` : `${showAmount(x, v)}: exactly ${v} base units of the token contract ${x.token}, to ${to}.`;

/** Reads every tracked asset. One that cannot be read is reported as such and never fails the rest. */
export async function readAssets(tokens: Hex[], read: (token: Hex) => Promise<Asset>): Promise<(Asset | Unreadable)[]> {
  return Promise.all(tokens.map(async (token) => {
    if (token !== NATIVE && !isAddress(token)) return { token, unreadable: true as const };
    try { return await read(token); } catch (e) { if (token === NATIVE) throw e; return { token, unreadable: true as const }; }
  }));
}

/** Calldata for `name(type,...)` and comma-separated arguments. Simple types only. */
export function callData(signature: string, list: string): Hex {
  const sig = signature.trim().replace(/^function\s+/, "");
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\(([^()]*)\)$/.exec(sig);
  if (!m) throw new Error("Write the function as name(type,type), for example approve(address,uint256).");
  const types = m[2].split(",").map((x) => x.trim()).filter(Boolean);
  const given = list.trim() === "" ? [] : list.split(",").map((x) => x.trim());
  if (given.length !== types.length) throw new Error(`${m[1]} takes ${types.length} argument${types.length === 1 ? "" : "s"} and ${given.length} ${given.length === 1 ? "was" : "were"} given.`);
  const args = types.map((type, i) => {
    const v = given[i];
    if (type === "address") { if (!isAddress(v)) throw new Error(`Argument ${i + 1} must be an address.`); return v; }
    if (/^u?int(\d+)?$/.test(type)) { if (!/^-?\d+$/.test(v) && !/^0x[0-9a-fA-F]+$/.test(v)) throw new Error(`Argument ${i + 1} must be a whole number in the token's smallest unit.`); return BigInt(v); }
    if (type === "bool") { if (v !== "true" && v !== "false") throw new Error(`Argument ${i + 1} must be true or false.`); return v === "true"; }
    if (/^bytes(\d+)?$/.test(type)) { if (!/^0x([0-9a-fA-F]{2})*$/.test(v)) throw new Error(`Argument ${i + 1} must be hex bytes.`); return v; }
    if (type === "string") return v;
    throw new Error(`This form cannot encode ${type}. Paste the full calldata instead.`);
  });
  return encodeFunctionData({ abi: parseAbi([`function ${m[1]}(${types.join(",")})`]), functionName: m[1], args } as never);
}

/**
 * The one call the form describes. Either a function with its arguments or pasted calldata,
 * never a mixture: text left in a field that would be ignored is refused instead.
 */
export function resolveCall(form: { fn: string; args: string; data: string }): { data: Hex; typed?: string } {
  const fn = form.fn.trim(), args = form.args.trim(), pasted = form.data.trim();
  if (pasted) {
    if (fn || args) throw new Error("Fill in either the function and its arguments, or the full calldata, not both. Clear the fields you are not using so nothing is silently ignored.");
    if (!/^0x([0-9a-fA-F]{2}){4,}$/.test(pasted)) throw new Error("Calldata must be hex and at least four bytes.");
    return { data: pasted.toLowerCase() as Hex };
  }
  if (!fn) throw new Error("Enter the function to call, or paste the full calldata.");
  return { data: callData(fn, args), typed: `${fn.replace(/^function\s+/, "")} with ${args === "" ? "no arguments" : args}` };
}

const MAX = (1n << 256n) - 1n;
const spending = parseAbi(["function transferOwnership(address newOwner)", "function renounceOwnership()",
  "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
  "function approve(address spender, uint256 amount)", "function increaseAllowance(address spender, uint256 addedValue)",
  "function transfer(address to, uint256 amount)", "function transferFrom(address from, address to, uint256 amount)", "function setApprovalForAll(address operator, bool approved)"]);
/**
 * Everything the owner is about to approve, in words: the contract, the QOR sent, the call as
 * typed, the full calldata, and a plain warning when the call lets someone else take tokens.
 */
export function describeCall(c: { target: Hex; value: bigint; data: Hex; typed?: string }): string[] {
  const lines = [`The treasury will call the contract ${c.target}, sending ${formatEther(c.value)} QOR (${c.value} wei) with the call.`];
  if (c.typed) lines.push(`Function: ${c.typed}.`);
  try {
    const d = decodeFunctionData({ abi: spending, data: c.data });
    const units = (v: bigint) => v === MAX ? "an unlimited amount" : `up to ${v} base units`;
    if (d.functionName === "approve" || d.functionName === "increaseAllowance") lines.push(`This lets ${d.args[0]} take ${units(d.args[1])} of the treasury's tokens at that contract, without any further approval.`);
    if (d.functionName === "transfer") lines.push(`This sends ${d.args[1]} base units of that contract's token to ${d.args[0]}.`);
    if (d.functionName === "transferFrom") lines.push(`This moves ${d.args[2]} base units of that contract's token from ${d.args[0]} to ${d.args[1]}.`);
    if (d.functionName === "setApprovalForAll") lines.push(d.args[1] ? `This lets ${d.args[0]} move every token of that collection the treasury holds.` : `This withdraws ${d.args[0]}'s permission over that collection.`);
    if (d.functionName === "transferOwnership") lines.push(`This hands control of that contract to ${d.args[0]}. It may not be reversible.`);
    if (d.functionName === "renounceOwnership") lines.push("This gives up control of that contract for good. It is not reversible.");
    if (d.functionName === "permit") lines.push(`This presents a signed permit that lets ${d.args[1]} take ${units(d.args[2])} of ${d.args[0]}'s tokens at that contract.`);
  } catch {
    lines.push(`Unknown call: this page cannot tell what function ${c.data.slice(0, 10)} does at that contract. It may move tokens or hand over control, and it may not be reversible. Send it only if you know that contract and have checked the calldata yourself.`);
  }
  lines.push(`Full calldata: ${c.data}`);
  return lines;
}

/** A key made in the page that is not enrolled yet. It may be enrolled only once its backup file has been read back. */
export type PendingKey = { treasury: Hex; seed: Hex; hash: Hex; readBack: boolean };

export const isPendingKey = (p: PendingKey, file: { treasury?: string; pqSeed?: string; pqKeyHash?: string }) =>
  !!file.treasury && file.treasury.toLowerCase() === p.treasury.toLowerCase() &&
  file.pqSeed?.toLowerCase() === p.seed.toLowerCase() && file.pqKeyHash?.toLowerCase() === p.hash.toLowerCase();

export function requireReadBack(p: PendingKey) {
  if (!p.readBack) throw new Error("Not sent: load the new key's backup file first. A key is enrolled only after this page has read its backup back.");
}

/** On an account switch an open treasury stays open, whichever way the switch goes; a draft that was never created does not. */
export const keepOpen = (rec: { treasury?: string } | undefined, account: Hex | undefined) => !!rec?.treasury && !!account;

/** What the page says when an account or network change ends an action, before or after the wallet was given the request. */
export const cancelText = (walletHasRequest: boolean) => walletHasRequest
  ? "Cancelled: the wallet's account or network changed while the wallet was waiting for your approval. If a QoreX window for this request is still open, reject or close it there: it was made for the previous account, and approving it would still carry out the action."
  : "Cancelled: the wallet's account or network changed while this was in progress. Nothing was sent. Check the page, which now shows the account connected, and start again.";

/**
 * What the page says when the wallet stops naming any account while it holds a request. QoreX does this when it locks itself
 * after idling, which is not an account switch, so the page does not call it one.
 */
export const lockedText = (label: string) =>
  `${label}: the wallet stopped naming an account, which is what QoreX does when it has locked itself (leaving the Diana network looks the same). It may or may not have taken this request. Unlock QoreX and reconnect; if it then shows this request, approving it there still carries out the action, so reject it unless you want it sent. If it shows none, press the button again.`;

/** What the page says when the wallet answers with a rejection. The wallet's word is all the page has, so it says no more than that. */
export const rejectedText = (label: string) =>
  `${label}: the wallet answered that the request was rejected, and this page sent nothing. If a wallet window for it is still open, reject or close it there: approving it would still carry out the action.`;

/**
 * A request the page handed to the wallet and then stopped waiting for. The page cannot take it
 * back, so it stays locked until the request can no longer be carried out.
 */
export type OpenRequest = { label: string; account: Hex; to: Hex; data: Hex; from: bigint; pq?: { treasury: Hex; nonce: bigint; deadline: bigint } };

/** A lock as kept in the browser between visits. */
export function storeLock(o: OpenRequest): string {
  return JSON.stringify({ label: o.label, account: o.account, to: o.to, data: o.data, from: String(o.from),
    pq: o.pq && { treasury: o.pq.treasury, nonce: String(o.pq.nonce), deadline: String(o.pq.deadline) } });
}

/** Reads a kept lock back for the given treasury. Text that is not a lock gives nothing. */
export function readLock(text: string | null, treasury: Hex): OpenRequest | undefined {
  try {
    const k = JSON.parse(text ?? "null");
    const hex = (x: unknown) => typeof x === "string" && /^0x[0-9a-fA-F]*$/.test(x);
    if (!k || typeof k.label !== "string" || !hex(k.account) || !hex(k.to) || !hex(k.data)) return undefined;
    return { label: k.label.slice(0, 80), account: k.account, to: k.to, data: k.data, from: BigInt(k.from),
      pq: k.pq ? { treasury, nonce: BigInt(k.pq.nonce), deadline: BigInt(k.pq.deadline) } : undefined };
  } catch { return undefined; }
}

/**
 * The latest deadline a lock's approval can really have, judged by the chain's own clock: the page signs
 * for one hour past the latest block, so a kept lock that claims more was altered and is cut back to that.
 * Gives the deadline to hold the lock to, or nothing if the lock's own stands. The device's clock is never used.
 */
export function cappedDeadline(o: OpenRequest, chainTime: bigint): bigint | undefined {
  return o.pq && o.pq.deadline > chainTime + 3600n + 300n ? chainTime + 3600n : undefined;
}

/** Whether a wallet error says the wallet already holds a request and so did not take this one (EIP-1193 code -32002). */
export function walletBusy(codes: unknown[], text: string): boolean {
  return codes.includes(-32002) || /already pending|request (is )?pending|pending request/i.test(text);
}

/**
 * Whether a request left with the wallet can still be carried out. One carrying a post-quantum
 * approval is dead once the treasury's nonce has moved on or its deadline has passed, and not before.
 */
export function openState(o: OpenRequest, chain: { nonce?: bigint; time?: bigint; seen?: boolean }): "open" | "sent" | "spent" | "expired" {
  if (chain.seen) return "sent";
  if (o.pq && chain.nonce !== undefined && chain.nonce > o.pq.nonce) return "spent";
  if (o.pq && chain.time !== undefined && chain.time > o.pq.deadline) return "expired";
  return "open";
}

/** The accounts, other than the one connected, that were connected when the given keys were loaded. */
export function loadedElsewhere(use: string[], loadedUnder: Map<string, string>, account: string): string[] {
  const others = use.map((k) => loadedUnder.get(k.toLowerCase())).filter((a): a is string => !!a && a.toLowerCase() !== account.toLowerCase());
  return [...new Set(others.map((a) => a.toLowerCase()))];
}
