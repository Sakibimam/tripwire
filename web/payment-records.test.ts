import assert from "node:assert/strict";
import test from "node:test";
import proof from "../deployments/proof.json";
import { payments } from "./src/payment-records";

test("featured payments reference the recorded level-2 sandbox receipts", () => {
  const rows = payments.map(p => {
    const s = proof.steps.find(step => step.tx === p.hash);
    assert.ok(s && s.part === "B" && s.nativeTx);
    assert.ok(s.what.includes("Level 2") && s.what.includes(`${p.amount} QOR`));
    return s.status;
  });
  assert.deepEqual(rows, ["refused", "success"]);
});
