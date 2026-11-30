import { decodeErrorResult, formatEther, parseAbi, type Hex } from "viem";

const treasuryErrors = parseAbi([
  "error NotOwner()",
  "error NotOwnerOrGuardian()",
  "error OwnerKeyFrozen()",
  "error WrongPqKey()",
  "error TooFewSignatures()",
  "error BadPqSignature()",
  "error OverCap(uint256 requested, uint256 remaining)",
  "error BadConfig()",
  "error Expired()",
  "error DeadlineTooFar()",
  "error ZeroAddress()",
  "error ZeroAmount()",
  "error TransferFailed()",
]);

export type TransactionOutcome =
  | { type: "accepted"; hash?: Hex; block?: number }
  | { type: "reverted on chain"; hash?: Hex; block?: number; reason: string }
  | { type: "refused before inclusion"; reason: string }
  | { type: "pending"; hash: Hex; reason: string };

function errorData(error: unknown): Hex | undefined {
  const seen = new Set<object>();
  const queue: unknown[] = [error];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const value = current as Record<string, unknown>;
    for (const key of ["data", "result"]) {
      if (typeof value[key] === "string" && /^0x[0-9a-fA-F]{8}/.test(value[key] as string)) return value[key] as Hex;
      if (value[key] && typeof value[key] === "object") queue.push(value[key]);
    }
    for (const key of ["cause", "error", "originalError"]) if (value[key]) queue.push(value[key]);
  }
}

export function decodeFailure(error: unknown): string {
  const data = errorData(error);
  if (data) {
    try {
      const decoded = decodeErrorResult({ abi: treasuryErrors, data });
      if (decoded.errorName === "OverCap") {
        const [requested, remaining] = decoded.args as readonly [bigint, bigint];
        const requestedQor = formatEther(requested);
        if (remaining === 0n) {
          return `Refused by the treasury's limit (OverCap): ${requestedQor} QOR requested; the everyday key has used its whole limit for this period`;
        }
        return `Refused by the treasury's limit (OverCap): ${requestedQor} QOR requested, ${formatEther(remaining)} QOR of the everyday limit left this period`;
      }
      const messages: Record<string, string> = {
        NotOwner: "only the owner can call this",
        NotOwnerOrGuardian: "only the owner or guardian can call this",
        OwnerKeyFrozen: "the everyday key is frozen",
        WrongPqKey: "the supplied ML-DSA-87 key is not enrolled",
        TooFewSignatures: "the required ML-DSA-87 signatures were not supplied",
        BadPqSignature: "the ML-DSA-87 signature is invalid",
        BadConfig: "the requested configuration is invalid",
        Expired: "the authorization has expired",
        DeadlineTooFar: "the authorization deadline is too far in the future",
        ZeroAddress: "the recipient cannot be the zero address",
        ZeroAmount: "the amount must be greater than zero",
        TransferFailed: "the treasury transfer failed",
      };
      return messages[decoded.errorName] ?? decoded.errorName;
    } catch { /* use the RPC message when this is not a treasury custom error */ }
  }

  const value = error as { shortMessage?: string; details?: string; message?: string } | null;
  return String(value?.shortMessage ?? value?.details ?? value?.message ?? error ?? "unknown transaction error").split("\n")[0];
}

export function explainRefusal(action: "elsewhere" | "treasury", nodeMessage: string): string {
  if (action === "elsewhere") {
    return `QoreChain blocked it before it reached any contract: this key may only send to the demo treasury. Node said: ${nodeMessage}`;
  }
  return `QoreChain blocked it before it reached the contract. Node said: ${nodeMessage}`;
}

export function isBudgetRefusal(nodeMessage: string): boolean {
  return /window|budget|target|expired|expiry/i.test(nodeMessage);
}

export function classifyTransaction(input: {
  hash?: Hex;
  block?: number;
  receiptStatus?: "success" | "reverted";
  error?: unknown;
}): TransactionOutcome {
  if (input.receiptStatus === "success") return { type: "accepted", hash: input.hash, block: input.block };
  if (input.receiptStatus === "reverted") {
    return { type: "reverted on chain", hash: input.hash, block: input.block, reason: decodeFailure(input.error) };
  }
  if (input.hash) return { type: "pending", hash: input.hash, reason: decodeFailure(input.error) };
  return { type: "refused before inclusion", reason: decodeFailure(input.error) };
}

/** One page of the CometBFT `tx_search` result for the published key's account. */
export type TxSearchPage = {
  result?: {
    total_count?: string;
    txs?: { hash: string; height: string; tx_result: { code: number; events?: { type: string; attributes: { key: string; value: string }[] }[] } }[];
  };
};
export type AttemptTally = { refused: number; accepted: number; latestRefusal?: { nativeHash: string; height: number } };

/** Counts the account's EVM transactions: a reverted one is a refusal by the contract (the key's window admits only the treasury). Native transactions, such as window openings, are skipped. */
export function tallyAttempts(pages: TxSearchPage[]): AttemptTally {
  const tally: AttemptTally = { refused: 0, accepted: 0 };
  const seen = new Set<string>();
  for (const tx of pages.flatMap((p) => p.result?.txs ?? [])) {
    if (seen.has(tx.hash) || tx.tx_result.code !== 0) continue;
    seen.add(tx.hash);
    const evm = (tx.tx_result.events ?? []).filter((e) => e.type === "ethereum_tx");
    if (!evm.some((e) => e.attributes.some((a) => a.key === "ethereumTxHash"))) continue;
    if (!evm.some((e) => e.attributes.some((a) => a.key === "ethereumTxFailed"))) { tally.accepted++; continue; }
    tally.refused++;
    const height = Number(tx.height);
    if (!tally.latestRefusal || height > tally.latestRefusal.height) tally.latestRefusal = { nativeHash: tx.hash, height };
  }
  return tally;
}
