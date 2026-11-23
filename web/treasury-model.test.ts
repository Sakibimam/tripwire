import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE, assetLabel, baseUnits, isCurrent, knownDecimals, paymentDetail, readAssets, requireKeysRemain, requireOwner, type Asset } from "./src/treasury-model";

const A = "0x1111111111111111111111111111111111111111", B = "0x2222222222222222222222222222222222222222", T = "0x3333333333333333333333333333333333333333";
const k1 = `0x${"01".repeat(32)}` as const, k2 = `0x${"02".repeat(32)}` as const;

// Review finding 1: a drawing started for one account must not be shown, or acted on, for another.
test("a drawing is stale once the account changes or a newer drawing starts", () => {
  assert.equal(isCurrent({ pass: 3, account: A }, { pass: 3, account: A.toUpperCase().replace("0X", "0x") as typeof A }), true);
  assert.equal(isCurrent({ pass: 3, account: A }, { pass: 3, account: B }), false);
  assert.equal(isCurrent({ pass: 3, account: A }, { pass: 4, account: A }), false);
  assert.equal(isCurrent({ pass: 3, account: A }, { pass: 3, account: undefined }), false);
});
test("a deposit is refused unless the connected account owns the treasury at that moment", () => {
  assert.doesNotThrow(() => requireOwner(A, A));
  assert.throws(() => requireOwner(B, A), /not this treasury's owner/);
  assert.throws(() => requireOwner(undefined, A), /not this treasury's owner/);
});

// Review finding 2: a backup that was only offered for download does not count as held.
test("removing the only key whose backup was read back is refused", () => {
  // k2 was just added and its download may have been cancelled: it is enrolled but not confirmed.
  assert.throws(() => requireKeysRemain({ enrolled: [k1, k2], confirmed: [k1], threshold: 1n, remove: k1 }), /read back the backup files of only 0/);
  assert.doesNotThrow(() => requireKeysRemain({ enrolled: [k1, k2], confirmed: [k1, k2], threshold: 1n, remove: k1 }));
  assert.doesNotThrow(() => requireKeysRemain({ enrolled: [k1, k2], confirmed: [k1], threshold: 1n, remove: k2 }));
});
test("raising the threshold past the keys read back is refused", () => {
  assert.throws(() => requireKeysRemain({ enrolled: [k1, k2], confirmed: [k1], threshold: 1n, newThreshold: 2n }), /2 keys must sign/);
  assert.doesNotThrow(() => requireKeysRemain({ enrolled: [k1, k2], confirmed: [k2, k1.toUpperCase().replace("0X", "0x")], threshold: 1n, newThreshold: 2n }));
  assert.throws(() => requireKeysRemain({ enrolled: [k1], confirmed: [k1, k2], threshold: 1n, newThreshold: 2n }), /only 1/);
});

// Review finding 3: unknown decimals refuse the payment; a token is never shown as plain "QOR".
test("a token whose decimals are unknown cannot be paid, limited or deposited", () => {
  assert.equal(knownDecimals(6), 6);
  assert.equal(knownDecimals(18n), 18);
  for (const bad of [undefined, null, "6", 6.5, -1, 255, NaN]) assert.equal(knownDecimals(bad), undefined);
  assert.equal(baseUnits({ token: T, symbol: "USD", decimals: 6 }, "1"), 1_000_000n);
  assert.throws(() => baseUnits({ token: T, symbol: "USD", decimals: undefined }, "1"), /does not report its decimals/);
  for (const bad of ["", "-1", "1e3", "0.0000001"]) assert.throws(() => baseUnits({ token: T, symbol: "USD", decimals: 6 }, bad));
});
test("a token that calls itself QOR is shown with its address, and the confirmation gives exact units", () => {
  assert.equal(assetLabel({ token: NATIVE, symbol: "QOR" }), "QOR");
  assert.equal(assetLabel({ token: T, symbol: "QOR" }), "QOR token 0x333333…333333");
  assert.notEqual(assetLabel({ token: T, symbol: "QOR" }), assetLabel({ token: NATIVE, symbol: "QOR" }));
  assert.equal(assetLabel({ token: T, symbol: "\u202eEVIL\n" }), "EVIL token 0x333333…333333");
  const line = paymentDetail({ token: T, symbol: "USD", decimals: 6 }, 1_000_000n, B);
  assert.match(line, /exactly 1000000 base units of the token contract 0x3333333333333333333333333333333333333333, to 0x2222/);
});

// Review finding 4: one unreadable token must not take the native and key controls with it.
test("an unreadable token is reported and the other assets are still read", async () => {
  const asset = (token: typeof T): Asset => ({ token, symbol: "X", decimals: 18, held: 1n, limit: 0n, left: 0n, set: 0n });
  const out = await readAssets([NATIVE, T, B, "0xnot-an-address" as typeof T], async (t) => { if (t === T) throw new Error("hostile token balanceOf reverted"); return asset(t); });
  assert.deepEqual(out.map((x) => "unreadable" in x), [false, true, false, true]);
  assert.equal(out[1].token, T);
  await assert.rejects(readAssets([NATIVE], async () => { throw new Error("rpc down"); }), /rpc down/);
});
