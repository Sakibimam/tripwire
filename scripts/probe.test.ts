import { strict as assert } from "node:assert";
import { test } from "node:test";
import { failedEvmTxs, toQor1, topHeight } from "./probe";

test("converts an EVM address to its qor1 account", () => {
  // The Rob demo key, as recorded in deployments/drain-demo.json.
  assert.equal(toQor1("0x6f74198cDCAD98a9d0bD1716aD1080Fd5F60f533"), "qor1da6pnrxu4kv2n59azut26yyql40kpafntr227c");
  assert.equal(toQor1("0x326d18aA814546447f66fDaDce9013Ca3034aE50"), "qor1xfk3325pg4ryglmxlkkuayqnegcrftjs0q7y7q");
});

test("keeps only failed EVM transactions above the last height, oldest first", () => {
  const evm = (hash: string, failed: boolean) => ({ type: "ethereum_tx", attributes: [
    { key: "ethereumTxHash", value: hash }, ...(failed ? [{ key: "ethereumTxFailed", value: "execution reverted" }] : []),
  ] });
  const page = { result: { txs: [
    { hash: "C", height: "30", tx_result: { code: 0, events: [evm("0xc", true)] } },
    { hash: "B", height: "20", tx_result: { code: 0, events: [evm("0xb", false)] } },
    { hash: "A", height: "10", tx_result: { code: 0, events: [evm("0xa", true)] } },
    { hash: "N", height: "40", tx_result: { code: 0, events: [{ type: "message", attributes: [] }] } },
    { hash: "W", height: "50", tx_result: { code: 7, events: [evm("0xw", true)] } },
  ] } };
  assert.deepEqual(failedEvmTxs(page, 0).map((p) => p.evmHash), ["0xa", "0xc"]);
  assert.deepEqual(failedEvmTxs(page, 10).map((p) => p.evmHash), ["0xc"]);
  assert.equal(topHeight(page), 50);
});
