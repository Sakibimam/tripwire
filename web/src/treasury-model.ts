// Decisions the treasury page makes that must not depend on timing, on a download having been
// saved, or on what a token contract says about itself. Kept free of the DOM so they are tested.
import { formatUnits, isAddress, parseUnits, type Hex } from "viem";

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
