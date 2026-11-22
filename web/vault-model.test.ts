import assert from "node:assert/strict";
import { test } from "node:test";
import { amount, configuration, exposure, metadata, parseBackup, parseMetadata } from "./src/vault-model";
import { addr } from "./src/chain";

const owner = "0x1111111111111111111111111111111111111111";
const backup = { chainId: 9800, owner, registry: addr.registry, pqSeed: `0x${"ab".repeat(32)}`, capNormal: "1", capDrill: "1", period: "86400", initialDeposit: "1" };
test("positive caps and one-day period", () => {
  const config = configuration("1", "1", "2");
  assert.equal(config.period, 86400n);
  assert.equal(config.capDrill, config.capNormal);
  assert.equal(amount("0.000000000000000001"), 1n);
  assert.equal(parseBackup(backup, owner).owner, owner);
});
test("empty and invalid numbers are refused", () => {
  for (const value of ["", "0", "-1", "NaN", "1e3", "0.0000000000000000001"]) assert.throws(() => amount(value));
  for (const period of ["", "0", "-1", "Infinity", "0.000001"]) assert.throws(() => configuration("1", period, "1"));
});
test("backup schema, owner, chain, registry and seed are checked", () => {
  for (const value of [null, {}, { ...backup, chainId: 1 }, { ...backup, owner: addr.registry }, { ...backup, registry: owner }, { ...backup, pqSeed: "0xab" }, { ...backup, vault: "bad" }, { ...backup, capDrill: "2" }, { ...backup, period: "0" }]) {
    assert.throws(() => parseBackup(value, owner));
  }
});
test("exposure uses exact cap arithmetic and the entered period", () => {
  assert.match(exposure("1.25", "2"), /up to 2.5 QOR.*up to 1.25 QOR per period \(172800 seconds \/ 2 days\)/);
  assert.match(exposure("0.000000000000000001", "1"), /0.000000000000000002 QOR/);
  assert.throws(() => exposure("", "1"));
  assert.throws(() => exposure("1", "0"));
});
test("zero initial deposit is accepted but caps and additional deposits stay positive", () => {
  assert.equal(configuration("1", "1", "0").initialDeposit, 0n);
  assert.equal(parseBackup({ ...backup, initialDeposit: "0" }, owner).initialDeposit, "0");
  assert.throws(() => configuration("0", "1", "0"));
  assert.throws(() => amount("0"));
  for (const value of ["", "-1", "NaN"]) assert.throws(() => amount(value, true));
});
test("public metadata never retains a seed or unknown secret fields", () => {
  const parsed = parseBackup(backup, owner);
  const publicData = metadata({ ...parsed, secretKey: "private" } as typeof parsed);
  assert.equal("pqSeed" in publicData, false);
  assert.equal("secretKey" in publicData, false);
  assert.equal("pqSeed" in parseMetadata(backup, owner), false);
  assert.equal(parseMetadata(publicData, owner).owner, owner);
});
