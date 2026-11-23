// Amounts decoded from the spend and spendPQ calldata; outcomes are EVM receipts.
export const payments = [
  { hash: "0xdaee06f4e59934b45875973da924dfd2556a3c9f00fd88a96a21f88be09adf95", amount: "0.001", key: "Everyday key", block: 10580483 },
  { hash: "0x14cf6d1cac51d27e1976acb23b19aca633cd97e340243b569c70d16782c9ec8f", amount: "1.5", key: "Post-quantum key (ML-DSA-87)", block: 10580486 },
] as const;
