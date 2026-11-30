// Probe alarm: a refused transaction emits no event, so a thief testing a stolen everyday key is
// invisible to an event watcher. QoreChain's CometBFT index records it anyway. This reads the
// everyday key's transactions and reports the ones the treasury refused.
import type { Hex } from "viem";

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function polymod(values: number[]): number {
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= gen[i];
  }
  return chk;
}

/** The qor1 (bech32) form of an EVM address: the account the native index files its transactions under. */
export function toQor1(evm: Hex, hrp = "qor"): string {
  const bytes = Buffer.from(evm.slice(2), "hex");
  const words: number[] = [];
  let acc = 0, bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b; bits += 8;
    while (bits >= 5) { bits -= 5; words.push((acc >>> bits) & 31); }
  }
  if (bits) words.push((acc << (5 - bits)) & 31);
  const expand = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat(0, [...hrp].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod([...expand, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => CHARSET[w]).join("")}`;
}

export type TxSearchResult = {
  result?: { txs?: { hash: string; height: string; tx_result: { code: number; events?: { type: string; attributes: { key: string; value: string }[] }[] } }[] };
};
export type Probe = { nativeHash: string; evmHash: Hex; height: number };

/** EVM transactions from the key that failed, above `sinceHeight`, oldest first. Native transactions and failed wrappers are skipped. */
export function failedEvmTxs(page: TxSearchResult, sinceHeight: number): Probe[] {
  const out: Probe[] = [];
  for (const tx of page.result?.txs ?? []) {
    const height = Number(tx.height);
    if (height <= sinceHeight || tx.tx_result.code !== 0) continue;
    const attrs = (tx.tx_result.events ?? []).filter((e) => e.type === "ethereum_tx").flatMap((e) => e.attributes);
    const evmHash = attrs.find((a) => a.key === "ethereumTxHash")?.value as Hex | undefined;
    if (!evmHash || !attrs.some((a) => a.key === "ethereumTxFailed")) continue;
    if (!out.some((p) => p.evmHash === evmHash)) out.push({ nativeHash: tx.hash, evmHash, height });
  }
  return out.sort((a, b) => a.height - b.height);
}

export async function searchSender(rpc: string, qor1: string, perPage = 50): Promise<TxSearchResult> {
  const query = encodeURIComponent(`"message.sender='${qor1}'"`);
  const res = await fetch(`${rpc}/tx_search?query=${query}&per_page=${perPage}&page=1&order_by=%22desc%22`);
  if (!res.ok) throw new Error(`tx_search HTTP ${res.status}`);
  return res.json() as Promise<TxSearchResult>;
}

/** The highest height in a page, so a fresh watcher starts after history instead of replaying it. */
export function topHeight(page: TxSearchResult): number {
  return Math.max(0, ...(page.result?.txs ?? []).map((t) => Number(t.height)));
}
