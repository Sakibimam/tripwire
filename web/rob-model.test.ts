import { strict as assert } from "node:assert";
import { test } from "node:test";
import { encodeErrorResult, parseAbi, type Hex } from "viem";
import { classifyTransaction, decodeFailure, explainRefusal, isBudgetRefusal } from "./src/rob-model";

const errors = parseAbi([
  "error OverCap(uint256 requested, uint256 remaining)",
  "error TooFewSignatures()",
]);

test("decodes OverCap amounts in QOR", () => {
  const data = encodeErrorResult({ abi: errors, errorName: "OverCap", args: [1_000_000_000_000_000_000n, 50_000_000_000_000_000n] });
  assert.equal(decodeFailure({ data }), "Refused by the treasury's limit (OverCap): 1 QOR requested, 0.05 QOR of the everyday limit left this period");
});

test("explains OverCap when the everyday limit is used up", () => {
  const data = encodeErrorResult({ abi: errors, errorName: "OverCap", args: [1_000_000_000_000_000_000n, 0n] });
  assert.equal(decodeFailure({ data }), "Refused by the treasury's limit (OverCap): 1 QOR requested; the everyday key has used its whole limit for this period");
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
    type: "reverted on chain", hash, block: 43, reason: "Refused by the treasury's limit (OverCap): 0.000000000000000001 QOR requested; the everyday key has used its whole limit for this period",
  });
});

test("classifies node refusals before inclusion and preserves the node reason", () => {
  assert.deepEqual(classifyTransaction({ error: new Error("EVM window does not allow this target") }), {
    type: "refused before inclusion", reason: "EVM window does not allow this target",
  });
});

test("explains an elsewhere refusal with the treasury-only window scope", () => {
  assert.equal(
    explainRefusal("elsewhere", "Missing or invalid parameters."),
    "Refused by Diana before inclusion: this account's EVM window allows only the demo treasury as a recipient. Node said: Missing or invalid parameters.",
  );
});

test("explains other pre-inclusion refusals without a recipient-specific claim", () => {
  assert.equal(
    explainRefusal("treasury", "the account is not authorized"),
    "Refused by Diana before inclusion. Node said: the account is not authorized",
  );
});

test("does not classify a generic node message as a budget refusal", () => {
  assert.equal(isBudgetRefusal("Missing or invalid parameters"), false);
});

test("uses the raw node message for elsewhere budget detection", () => {
  const nodeMessage = "Missing or invalid parameters";
  const explanation = explainRefusal("elsewhere", nodeMessage);
  assert.equal(explanation.endsWith(nodeMessage), true);
  assert.equal(isBudgetRefusal(nodeMessage), false);
});

test("classifies an expired EVM window as a budget refusal", () => {
  assert.equal(isBudgetRefusal("evm window expired"), true);
});
