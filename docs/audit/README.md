# QCAI audit

QoreChain's QCAI auditor runs in two stages from https://dashboard.qorechain.io. Each run costs
150 QOR from the signed-in wallet. Setting: Ethereum / EVM-Solidity.

## Input

[`tripwire-flattened.sol`](tripwire-flattened.sol) is every contract in `src/` in one file, made
with `forge flatten` from an entry file that imports `TripwireFactory`, `TripwireTreasuryFactory`
and `CanaryPausedBridge` (which pull in `TripwireTreasury`, `TripwireVault`, `CanaryRegistry`,
`DrillCurve` and `ITripwire`). It compiles on its own with Solc 0.8.28. Regenerate it after any
contract change:

```sh
printf '// SPDX-License-Identifier: Apache-2.0\npragma solidity ^0.8.24;\nimport "./TripwireFactory.sol";\nimport "./TripwireTreasuryFactory.sol";\nimport "./examples/CanaryPausedBridge.sol";\n' > src/_AuditAll.sol
forge flatten src/_AuditAll.sol -o docs/audit/tripwire-flattened.sol && rm src/_AuditAll.sol
```

Context worth giving the auditor with the source:

- `pqcVerify` at `0x…0a01` is a QoreChain precompile that verifies ML-DSA-87 signatures. The
  contracts fail closed if it is missing, reverts or answers anything other than `true`.
- The everyday (secp256k1) owner key is assumed compromisable; the design bounds its spending to a
  cap per asset per period and puts every change of control behind ML-DSA-87.
- A signed post-quantum authorisation is public once submitted and valid until its deadline (at
  most 7 days) or `cancelPQ`; this is by design.

## Reports

Save each report here with its date, then add the score and every finding to the status and
findings tables in [`../AUDIT.md`](../AUDIT.md), each with the test or change that answers it.

| Stage | Date | Score | Report |
|---|---|---|---|
| 1 | | | |
| 2 | | | |
