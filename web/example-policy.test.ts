import assert from "node:assert/strict";
import { test } from "node:test";
import { examplePolicy } from "./src/example-policy";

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
