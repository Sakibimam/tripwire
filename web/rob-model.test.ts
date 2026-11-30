import { strict as assert } from "node:assert";
import { test } from "node:test";
import { encodeErrorResult, parseAbi, type Hex } from "viem";
import { classifyTransaction, decodeFailure } from "./src/rob-model";

const errors = parseAbi([
  "error OverCap(uint256 requested, uint256 remaining)",
  "error TooFewSignatures()",
]);

test("decodes OverCap amounts in QOR", () => {
  const data = encodeErrorResult({ abi: errors, errorName: "OverCap", args: [1_000_000_000_000_000_000n, 50_000_000_000_000_000n] });
  assert.equal(decodeFailure({ data }), "OverCap: 1 QOR requested, 0.05 QOR remaining");
});

test("decodes missing ML-DSA-87 authorization", () => {
  const data = encodeErrorResult({ abi: errors, errorName: "TooFewSignatures" });
  assert.equal(decodeFailure({ data }), "the required ML-DSA-87 signatures were not supplied");
});

test("classifies accepted and reverted receipts", () => {
  const hash = `0x${"1".repeat(64)}` as Hex;
  assert.deepEqual(classifyTransaction({ hash, block: 42, receiptStatus: "success" }), {
    type: "accepted", hash, block: 42,
  });
  const data = encodeErrorResult({ abi: errors, errorName: "OverCap", args: [1n, 0n] });
  assert.deepEqual(classifyTransaction({ hash, block: 43, receiptStatus: "reverted", error: { data } }), {
    type: "reverted on chain", hash, block: 43, reason: "OverCap: 0.000000000000000001 QOR requested, 0 QOR remaining",
  });
});

test("classifies node refusals before inclusion and preserves the node reason", () => {
  assert.deepEqual(classifyTransaction({ error: new Error("EVM window does not allow this target") }), {
    type: "refused before inclusion", reason: "EVM window does not allow this target",
  });
});
