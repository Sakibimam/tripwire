import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE, cancelText, lockedText, rejectedText, openState, storeLock, readLock, cappedDeadline, walletBusy, loadedElsewhere, type OpenRequest, assetLabel, baseUnits, callData, describeCall, isCurrent, resolveCall, knownDecimals, paymentDetail, readAssets, requireKeysRemain, requireOwner, isPendingKey, keepOpen, requireReadBack, type Asset, type PendingKey } from "./src/treasury-model";

const A = "0x1111111111111111111111111111111111111111" as const, B = "0x2222222222222222222222222222222222222222" as const, T = "0x3333333333333333333333333333333333333333" as const;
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

// Second review, finding 4: text that would be ignored is refused, so what is signed is what is shown.
test("pasted calldata with leftover function or argument text is refused", () => {
  assert.throws(() => resolveCall({ fn: "", args: "stale ignored arguments", data: "0xdeadbeef" }), /not both/);
  assert.throws(() => resolveCall({ fn: "approve(address,uint256)", args: `${A}, 1`, data: "0xdeadbeef" }), /not both/);
  assert.throws(() => resolveCall({ fn: "", args: "", data: "" }), /Enter the function/);
  assert.throws(() => resolveCall({ fn: "", args: "", data: "0xdead" }), /at least four bytes/);
  assert.deepEqual(resolveCall({ fn: " ", args: "", data: "  0xDEADBEEF  " }), { data: "0xdeadbeef" });
  const typed = resolveCall({ fn: "approve(address,uint256)", args: `${B}, 5`, data: "" });
  assert.equal(typed.data, callData("approve(address,uint256)", `${B}, 5`));
  assert.match(typed.typed!, /approve\(address,uint256\) with 0x2222.*, 5/);
});

// Second review, finding 3: the last thing shown before the wallet opens says what is approved.
test("the prompt for a call names the contract, the QOR, the spender, the amount and the calldata", () => {
  const max = (1n << 256n) - 1n, data = callData("approve(address,uint256)", `${B}, ${max}`);
  const text = describeCall({ target: T, value: 10n ** 18n, data, typed: `approve(address,uint256) with ${B}, ${max}` }).join(" ");
  assert.match(text, /call the contract 0x3333333333333333333333333333333333333333, sending 1 QOR \(1000000000000000000 wei\)/);
  assert.match(text, /lets 0x2222222222222222222222222222222222222222 take an unlimited amount/i);
  assert.ok(text.includes(`Full calldata: ${data}`));
  const small = describeCall({ target: T, value: 0n, data: callData("approve(address,uint256)", `${B}, 7`) }).join(" ");
  assert.match(small, /take up to 7 base units/i);
  assert.match(small, /sending 0 QOR \(0 wei\)/);
  const raw = describeCall({ target: T, value: 0n, data: "0xdeadbeef" }).join(" ");
  assert.ok(raw.includes("Full calldata: 0xdeadbeef"));
});

test("a new key cannot be enrolled until its own backup file has been read back", () => {
  const p: PendingKey = { treasury: T, seed: `0x${"11".repeat(32)}`, hash: `0x${"22".repeat(32)}`, readBack: false };
  assert.throws(() => requireReadBack(p), /load the new key's backup file first/);
  assert.equal(isPendingKey(p, { treasury: T, pqSeed: `0x${"33".repeat(32)}`, pqKeyHash: p.hash }), false);
  assert.equal(isPendingKey(p, { treasury: A, pqSeed: p.seed, pqKeyHash: p.hash }), false);
  assert.equal(isPendingKey(p, { pqSeed: p.seed, pqKeyHash: p.hash }), false);
  assert.equal(isPendingKey(p, { treasury: T.toUpperCase().replace("0X", "0x"), pqSeed: p.seed, pqKeyHash: p.hash }), true);
  p.readBack = true;
  requireReadBack(p);
});

test("an account switch keeps an open treasury in both directions and drops an uncreated draft", () => {
  assert.equal(keepOpen({ treasury: T }, A), true);
  assert.equal(keepOpen({ treasury: T }, B), true);
  assert.equal(keepOpen({}, B), false);
  assert.equal(keepOpen(undefined, A), false);
  assert.equal(keepOpen({ treasury: T }, undefined), false);
});

test("a cancel after the wallet was given the request says so and points at the leftover wallet window", () => {
  assert.match(cancelText(false), /^Cancelled: .*Nothing was sent/);
  assert.match(cancelText(true), /^Cancelled: .*still open, reject or close it there/);
  assert.doesNotMatch(cancelText(true), /rejected in the wallet/);
});

test("a request left with the wallet stays open until its approval is used, voided or expired", () => {
  const o: OpenRequest = { label: "Pay", account: A, to: T, data: "0x12345678", from: 1n, pq: { treasury: T, nonce: 4n, deadline: 5000n } };
  assert.equal(openState(o, { nonce: 4n, time: 5000n }), "open");
  assert.equal(openState(o, {}), "open"); // a failed read never unlocks
  assert.equal(openState(o, { nonce: 5n, time: 10n }), "spent");
  assert.equal(openState(o, { nonce: 4n, time: 5001n }), "expired");
  assert.equal(openState(o, { nonce: 4n, time: 10n, seen: true }), "sent");
  // without a post-quantum approval there is nothing to expire: only the transaction itself settles it
  assert.equal(openState({ ...o, pq: undefined }, { nonce: 9n, time: 9999n }), "open");
});

test("keys loaded under another account are named, and the account that loaded them is not", () => {
  const under = new Map([["0xaa", A], ["0xbb", B]]);
  assert.deepEqual(loadedElsewhere(["0xAA", "0xbb"], under, B), [A.toLowerCase()]);
  assert.deepEqual(loadedElsewhere(["0xaa"], under, A.toUpperCase().replace("0X", "0x")), []);
  assert.deepEqual(loadedElsewhere([], under, B), []);
});

test("a rejection is reported as the wallet's answer and both notices say an open window would still act", () => {
  assert.match(rejectedText("Pay"), /^Pay: the wallet answered that the request was rejected, and this page sent nothing\./);
  assert.match(rejectedText("Pay"), /approving it would still carry out the action/);
  assert.match(cancelText(true), /approving it would still carry out the action/);
});

test("calls that hand over control, permits and calls the page cannot decode are labelled", () => {
  const say = (data: `0x${string}`) => describeCall({ target: T, value: 0n, data }).join(" ");
  assert.match(say(callData("transferOwnership(address)", B)), new RegExp(`hands control of that contract to ${B}`, "i"));
  assert.match(say(callData("renounceOwnership()", "")), /not reversible/);
  assert.match(say(callData("permit(address,address,uint256,uint256,uint8,bytes32,bytes32)", `${A}, ${B}, 7, 9, 27, 0x${"11".repeat(32)}, 0x${"22".repeat(32)}`)), /signed permit that lets .* take up to 7 base units/);
  assert.match(say("0xdeadbeef"), /Unknown call: .*0xdeadbeef.*may not be reversible/);
  assert.doesNotMatch(say(callData("approve(address,uint256)", `${B}, 7`)), /Unknown call/);
});

test("a kept lock is read back whole, deposits included, and one out of range is doubted rather than waited on", () => {
  const o: OpenRequest = { label: "Pay", account: A, to: T, data: "0x12", from: 7n, pq: { treasury: T, nonce: 4n, deadline: 4600n } };
  assert.deepEqual(readLock(storeLock(o), T), o);
  const deposit: OpenRequest = { ...o, pq: undefined };
  assert.deepEqual(readLock(storeLock(deposit), T), deposit);
  assert.equal(readLock("{\"label\":1}", T), undefined);
  assert.equal(readLock("not json", T), undefined);
  assert.equal(readLock(JSON.stringify({ label: "x", account: A, to: T, data: "0x", from: "1", pq: { nonce: "0" } }), T), undefined);
  // The deadline is judged against the chain's clock only. An honest lock, or one from an older version with no saved time, stands.
  assert.equal(cappedDeadline(o, 1000n), undefined);
  assert.equal(cappedDeadline(o, 700n), undefined); // a node a few minutes behind does not cut an honest lock
  assert.equal(cappedDeadline(deposit, 1000n), undefined);
  assert.equal(cappedDeadline({ ...o, pq: { ...o.pq!, deadline: 99999999n } }, 1000n), 4600n);
  assert.equal(walletBusy([-32002], ""), true);
  assert.equal(walletBusy([undefined], "Request of type 'eth_sendTransaction' already pending"), true);
  assert.equal(walletBusy([], "An unknown RPC error occurred."), false);
});

test("a wallet that locked itself is not reported as an account switch", () => {
  assert.match(lockedText("Void"), /^Void: the wallet stopped naming an account/);
  assert.match(lockedText("Void"), /may or may not have taken this request/);
  assert.match(lockedText("Void"), /approving it there still carries out the action/);
  assert.doesNotMatch(lockedText("Void"), /Cancelled|account or network changed/);
});
