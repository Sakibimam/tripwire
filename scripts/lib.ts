// Shared helpers: the Diana chain, the deployer account, and the exact digests TripwireVault signs.
import { createPublicClient, createWalletClient, defineChain, encodeAbiParameters, http, keccak256, toHex, stringToBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { pqcSign, unifiedAccountFromSeed, deriveUnifiedAccount } from "@qorechain/sdk";

export const diana = defineChain({
  id: 9800,
  name: "QoreChain Diana Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [process.env.EVM_RPC?.trim() || "https://evm-testnet.qore.host"] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: "https://explore.qore.network" } },
});
export const REST = process.env.QORE_REST_URL?.trim() || "https://api-testnet.qore.host";
export const pub = createPublicClient({ chain: diana, transport: http() });

export async function unified() {
  const mnemonic = process.env.QORE_MNEMONIC?.trim();
  if (mnemonic) return deriveUnifiedAccount(mnemonic, 0);
  const key = process.env.PRIVATE_KEY?.trim();
  const recoveryCode = process.env.QORE_PQC_RECOVERY_CODE?.trim();
  if (!key || !recoveryCode) throw new Error("Set QORE_MNEMONIC, or PRIVATE_KEY and QORE_PQC_RECOVERY_CODE, in .env");
  return unifiedAccountFromSeed(Uint8Array.from(Buffer.from(key.slice(2), "hex")), { recoveryCode });
}

export function wallet() {
  const k = process.env.PRIVATE_KEY?.trim();
  if (!k) throw new Error("Set PRIVATE_KEY in .env");
  const account = privateKeyToAccount(k as Hex);
  return createWalletClient({ account, chain: diana, transport: http() });
}

const typehash = (s: string) => keccak256(stringToBytes(s));
const ENROLL = typehash("TripwireEnroll(uint256 chainId,address vault,bytes32 pqKeyHash)");
const SPEND = typehash("TripwireSpend(uint256 chainId,address vault,uint256 nonce,uint256 deadline,address to,uint256 amount)");
const SET_OWNER = typehash("TripwireSetOwner(uint256 chainId,address vault,uint256 nonce,uint256 deadline,address newOwner)");
const CANCEL = typehash("TripwireCancel(uint256 chainId,address vault,uint256 nonce,uint256 deadline)");
const ROTATE = typehash("TripwireRotateKey(uint256 chainId,address vault,uint256 nonce,uint256 deadline,bytes32 newPqKeyHash)");

const u = { type: "uint256" } as const, a = { type: "address" } as const, b = { type: "bytes32" } as const;

export const digests = {
  enroll: (chainId: bigint, vault: Hex, pqKeyHash: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, b], [ENROLL, chainId, vault, pqKeyHash])),
  spend: (chainId: bigint, vault: Hex, nonce: bigint, deadline: bigint, to: Hex, amount: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a, u], [SPEND, chainId, vault, nonce, deadline, to, amount])),
  setOwner: (chainId: bigint, vault: Hex, nonce: bigint, deadline: bigint, newOwner: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, a], [SET_OWNER, chainId, vault, nonce, deadline, newOwner])),
  cancel: (chainId: bigint, vault: Hex, nonce: bigint, deadline: bigint) =>
    keccak256(encodeAbiParameters([b, u, a, u, u], [CANCEL, chainId, vault, nonce, deadline])),
  rotate: (chainId: bigint, vault: Hex, nonce: bigint, deadline: bigint, newPqKeyHash: Hex) =>
    keccak256(encodeAbiParameters([b, u, a, u, u, b], [ROTATE, chainId, vault, nonce, deadline, newPqKeyHash])),
};

/** ML-DSA-87 signature over a 32-byte digest, as the vault passes it to pqcVerify. */
export const signDigest = (secretKey: Uint8Array, digest: Hex): Hex =>
  toHex(pqcSign(secretKey, Uint8Array.from(Buffer.from(digest.slice(2), "hex"))));
