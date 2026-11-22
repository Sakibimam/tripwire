// Day-one check: does Diana's pqcVerify precompile accept a valid ML-DSA-87 signature and refuse bad ones?
import { createPublicClient, http, parseAbi, toHex } from "viem";
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";

const pub = createPublicClient({ transport: http(process.env.EVM_RPC ?? "https://evm-testnet.qore.host") });
const abi = parseAbi(["function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)"]);
const address = "0x0000000000000000000000000000000000000a01" as const;
const call = async (pk: Uint8Array, sig: Uint8Array, msg: Uint8Array) => {
  try {
    return String(await pub.readContract({ address, abi, functionName: "pqcVerify", args: [toHex(pk), toHex(sig), toHex(msg)] }));
  } catch (e) {
    return "REVERT " + ((e as { shortMessage?: string }).shortMessage ?? e);
  }
};

const kp = generatePqcKeypair();
const other = generatePqcKeypair();
const msg = new TextEncoder().encode("tripwire spike " + Date.now());
const sig = pqcSign(kp.secretKey, msg);
const tampered = Uint8Array.from(sig); tampered[100] ^= 1;
const msg2 = Uint8Array.from(msg); msg2[0] ^= 1;
console.log("chainId", await pub.getChainId(), "block", await pub.getBlockNumber());
console.log("pk", kp.publicKey.length, "sig", sig.length);
console.log("valid            ->", await call(kp.publicKey, sig, msg));
console.log("wrong key        ->", await call(other.publicKey, sig, msg));
console.log("tampered sig     ->", await call(kp.publicKey, tampered, msg));
console.log("tampered message ->", await call(kp.publicKey, sig, msg2));
console.log("short sig        ->", await call(kp.publicKey, sig.slice(0, 100), msg));
console.log("empty key        ->", await call(new Uint8Array(), sig, msg));
