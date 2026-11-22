// Diana testnet wiring: addresses, ABI, the vault's signing digests, and revert decoding.
import {
  BaseError, createPublicClient, decodeErrorResult, defineChain, encodeAbiParameters, formatEther, http, keccak256, parseAbi,
  stringToBytes, type Hex,
} from "viem";
import deployment from "../../deployments/diana.json";
import proof from "../../deployments/proof.json";

export const diana = defineChain({
  id: 9800,
  name: "QoreChain Diana Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: "https://explore.qore.network" } },
});
export const pub = createPublicClient({ chain: diana, transport: http() });
export const addr = {
  registry: deployment.CanaryRegistry.address as Hex,
  factory: deployment.TripwireFactory.address as Hex,
  vault: deployment.TripwireVault.address as Hex,
  bridge: deployment.CanaryPausedBridge.address as Hex,
};
export const proofSteps = proof.steps as { part: string; what: string; status: string; reason?: string; tx: string; nativeTx?: string }[];
// The explorer indexes a transaction by its native (Cosmos) hash, not its EVM hash.
export const txUrl = (nativeHash: string) => `${deployment.explorer}/tx/${nativeHash}`;
export async function nativeHash(evmHash: string): Promise<string | null> {
  try {
    const q = encodeURIComponent(`"ethereum_tx.ethereumTxHash='${evmHash}'"`);
    const r = await (await fetch(`https://rpc-testnet.qore.host/tx_search?query=${q}`)).json();
    return r.result?.txs?.[0]?.hash ?? null;
  } catch { return null; }
}
export const addrUrl = (a: string) => `${deployment.explorer}/address/${a}`;
export const qor = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString("en", { maximumFractionDigits: 4 })} QOR`;

export const abi = parseAbi([
  "function level() view returns (uint8)",
  "function owner() view returns (address)",
  "function pqKeyHash() view returns (bytes32)",
  "function nonce() view returns (uint256)",
  "function capNormal() view returns (uint256)",
  "function capDrill() view returns (uint256)",
  "function period() view returns (uint256)",
  "function currentCap() view returns (uint256)",
  "function remainingAllowance() view returns (uint256)",
  "function registry() view returns (address)",
  "function enroll(bytes pqPubkey, bytes possessionSig) payable",
  "function spend(address to, uint256 amount)",
  "function spendPQ(address to, uint256 amount, uint256 deadline, bytes pqPubkey, bytes pqSig)",
  "function verifyDerivation() pure returns (bool)",
  "function isCanonical() view returns (bool)",
  "function proveDrillBreak(uint256 privateKey)",
  "function breakProofDigest(address claimant) view returns (bytes32)",
  "function proveSecp256k1Break(uint8 v, bytes32 r, bytes32 s)",
  "function createSandbox(address sandboxCanary, uint256 capNormal, uint256 capDrill, uint256 period) returns (address registry, address vault)",
  "function release(address depositor, address to, uint256 amount)",
  "event VaultCreated(address indexed owner, address indexed vault, address indexed registry, bool sandbox)",
  "error NotOwner()", "error NotArmed()", "error OwnerKeyFrozen()", "error AlreadyArmed()", "error ZeroAddress()", "error ZeroAmount()",
  "error BadConfig()", "error Expired()", "error WrongPqKey()", "error BadPqSignature()", "error OverCap(uint256 requested, uint256 remaining)",
  "error TransferFailed()", "error Reentrancy()", "error AlreadyBroken()", "error InvalidProof()", "error ZeroCanary()",
  "error DrillRungOff()", "error DeadlineTooFar()", "error Paused(uint8 level)", "error NotOperator()", "error Insufficient()",
]);

const typehash = (s: string) => keccak256(stringToBytes(s));
const u = { type: "uint256" } as const, a = { type: "address" } as const, b = { type: "bytes32" } as const;
export const digests = {
  enroll: (vault: Hex, pqKeyHash: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, b], [typehash("TripwireEnroll(uint256 chainId,address vault,bytes32 pqKeyHash)"), 9800n, vault, pqKeyHash])),
  spend: (vault: Hex, nonce: bigint, deadline: bigint, to: Hex, amount: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a, u],
      [typehash("TripwireSpend(uint256 chainId,address vault,uint256 nonce,uint256 deadline,address to,uint256 amount)"), 9800n, vault, nonce, deadline, to, amount])),
};

const plain: Record<string, string> = {
  NotOwner: "only the vault's owner can do this",
  NotArmed: "the vault has no post-quantum key enrolled yet",
  OwnerKeyFrozen: "secp256k1 is broken, so the ordinary key can no longer enroll a key",
  AlreadyArmed: "a post-quantum key is already enrolled",
  WrongPqKey: "that is not the ML-DSA-87 key this vault enrolled",
  BadPqSignature: "QoreChain's pqcVerify rejected the ML-DSA-87 signature",
  OverCap: "above what the ordinary key may still spend",
  InvalidProof: "that does not prove the canary key was broken",
  AlreadyBroken: "this rung has already been broken",
  Paused: "secp256k1 is broken, so operator releases are paused",
  Expired: "the signature's deadline has passed",
};

/** Turn a viem error into the contract's own revert reason. */
export function reason(e: unknown): string {
  let data: Hex | undefined;
  if (e instanceof BaseError) e.walk((x) => { const d = (x as { data?: unknown }).data; if (typeof d === "string" && d.startsWith("0x")) data = d as Hex; return false; });
  if (data && data.length >= 10) {
    try {
      const d = decodeErrorResult({ abi, data });
      const args = d.errorName === "OverCap" ? ` (asked ${qor(d.args[0] as bigint)}, ${qor(d.args[1] as bigint)} left)` : "";
      return `${d.errorName}: ${plain[d.errorName] ?? "refused by the contract"}${args}`;
    } catch { /* fall through */ }
  }
  const m = e instanceof BaseError ? e.shortMessage : e instanceof Error ? e.message : String(e);
  return m.split("\n")[0];
}
