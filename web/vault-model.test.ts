import assert from "node:assert/strict";
import { test } from "node:test";
import { amount, configuration, parseBackup } from "./src/vault-model";
import { addr } from "./src/chain";

const owner = "0x1111111111111111111111111111111111111111";
const backup = { chainId: 9800, owner, registry: addr.registry, pqSeed: `0x${"ab".repeat(32)}`, capNormal: "1", capDrill: "0.1", period: "86400", initialDeposit: "1" };
test("positive caps and one-day period", () => {
  assert.equal(configuration("1", "0.1", "1", "2").period, 86400n);
  assert.equal(amount("0.000000000000000001"), 1n);
  assert.equal(parseBackup(backup, owner).owner, owner);
});
test("empty and invalid numbers are refused", () => {
  for (const value of ["", "0", "-1", "NaN", "1e3", "0.0000000000000000001"]) assert.throws(() => amount(value));
  for (const period of ["", "0", "-1", "Infinity", "0.000001"]) assert.throws(() => configuration("1", "0.1", period, "1"));
  assert.throws(() => configuration("1", "2", "1", "1"), /Level 1/);
});
test("backup schema, owner, chain, registry and seed are checked", () => {
  for (const value of [null, {}, { ...backup, chainId: 1 }, { ...backup, owner: addr.registry }, { ...backup, registry: owner }, { ...backup, pqSeed: "0xab" }, { ...backup, vault: "bad" }, { ...backup, capDrill: "2" }, { ...backup, period: "0" }]) {
    assert.throws(() => parseBackup(value, owner));
  }
});
