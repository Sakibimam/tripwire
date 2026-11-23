import assert from "node:assert/strict";
import { test } from "node:test";
import { examplePolicy, previewEverydayPayment, sampleAmounts } from "./src/example-policy";

test("the model cannot distinguish a silent theft from a routine payment", () => {
  for (const amount of [0.5, 1, 2]) {
    assert.deepEqual(examplePolicy("quiet", amount), { cap: 1, permitted: amount <= 1 });
    assert.deepEqual(examplePolicy("quiet", amount), examplePolicy("routine", amount));
  }
});

test("an accepted proof removes all ordinary-key allowance", () => {
  for (const amount of [0.5, 1, 2]) {
    assert.deepEqual(examplePolicy("proof", amount), { cap: 0, permitted: false });
  }
});

test("the example deducts a permitted payment from both balance and allowance", () => {
  for (const condition of ["routine", "quiet"] as const) {
    assert.deepEqual(previewEverydayPayment(condition, 0.5), { cap: 1, permitted: true, balanceLeft: 9.5, allowanceLeft: 0.5 });
    assert.deepEqual(previewEverydayPayment(condition, 2), { cap: 1, permitted: false, balanceLeft: 10, allowanceLeft: 1 });
  }
});

test("a frozen key cannot reduce the example balance", () => {
  for (const amount of sampleAmounts) {
    assert.deepEqual(previewEverydayPayment("proof", amount), { cap: 0, permitted: false, balanceLeft: 10, allowanceLeft: 0 });
  }
});
