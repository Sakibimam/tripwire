// Live check, prints PASS or FAIL: does Diana's pqcVerify precompile accept a valid ML-DSA-87 signature and refuse bad ones?
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, createPublicClient, http, parseAbi, toHex } from "viem";
import { generatePqcKeypair, pqcSign } from "@qorechain/sdk";

const pub = createPublicClient({ transport: http(process.env.EVM_RPC ?? "https://evm-testnet.qore.host") });
const abi = parseAbi(["function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)"]);
const address = "0x0000000000000000000000000000000000000a01" as const;
const call = async (pk: Uint8Array, sig: Uint8Array, msg: Uint8Array) => {
  try {
    return String(await pub.readContract({ address, abi, functionName: "pqcVerify", args: [toHex(pk), toHex(sig), toHex(msg)] }));
  } catch (e) {
    // Only the precompile itself reverting counts as a refusal; a failed request proves nothing.
    const reverted = e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ContractFunctionZeroDataError);
    return (reverted ? "REVERT " : "ERROR ") + ((e as { shortMessage?: string }).shortMessage ?? e);
  }
};

const kp = generatePqcKeypair();
const other = generatePqcKeypair();
const msg = new TextEncoder().encode("tripwire check " + Date.now());
const sig = pqcSign(kp.secretKey, msg);
const tampered = Uint8Array.from(sig); tampered[100] ^= 1;
const msg2 = Uint8Array.from(msg); msg2[0] ^= 1;
const chainId = await pub.getChainId();
console.log(`chain ${chainId}, block ${await pub.getBlockNumber()}, precompile ${address}`);
console.log(`ML-DSA-87 public key ${kp.publicKey.length} bytes, signature ${sig.length} bytes\n`);

const cases: [string, string, Promise<string>][] = [
  ["valid signature", "true", call(kp.publicKey, sig, msg)],
  ["another key", "false", call(other.publicKey, sig, msg)],
  ["tampered signature", "false", call(kp.publicKey, tampered, msg)],
  ["tampered message", "false", call(kp.publicKey, sig, msg2)],
  ["truncated signature", "false", call(kp.publicKey, sig.slice(0, 100), msg)],
  ["empty key", "false", call(new Uint8Array(), sig, msg)],
];
let failed = chainId === 9800 ? 0 : 1;
if (failed) console.log("FAIL  expected chain 9800 (QoreChain Diana)");
for (const [name, want, got] of cases) {
  const answer = await got;
  // A refusal is false or a revert by the precompile; an acceptance must be exactly true.
  const ok = want === "true" ? answer === "true" : answer === "false" || answer.startsWith("REVERT ");
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(20)} expected ${want === "true" ? "accepted" : "refused"}, got ${answer}`);
}
console.log(failed ? `\nFAIL: ${failed} check(s) failed` : `\nPASS: all ${cases.length} checks against the live precompile`);
process.exit(failed ? 1 : 0);
