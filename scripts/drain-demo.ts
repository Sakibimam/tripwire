import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import {
  createWalletClient, decodeErrorResult, decodeEventLog, encodeAbiParameters, encodeFunctionData, formatEther, http,
  keccak256, parseAbi, parseEther, parseGwei, stringToBytes, toHex, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { StargateClient } from "@cosmjs/stargate";
import { evmWindowStatus } from "@qorechain/evm";
import {
  bank, EthNativeSigner, generatePqcKeypair, generatePqcRecoveryCode, getNetwork, unifiedAccountFromSeed,
} from "@qorechain/sdk";
import { REST, diana, pub, signDigest, unified, wallet } from "./lib.js";

const AUTH = "(uint256 deadline, bytes[] pubkeys, bytes[] sigs)";
const abi = parseAbi([
  `function createTreasury(address registry, uint128 capNormal, uint128 capDrill, uint256 period, bool rehearsal, bytes pqPubkey, bytes possessionSig) payable returns (address)`,
  "function canonicalRegistry() view returns (address)",
  "function nonce() view returns (uint256)",
  "function currentCap(address token) view returns (uint256)",
  "function remainingAllowance(address token) view returns (uint256)",
  "function period() view returns (uint256)",
  "function windows(address token) view returns (uint64 start, uint192 spent)",
  "function frozen() view returns (bool)",
  "function level() view returns (uint8)",
  "function guardian() view returns (address)",
  "function isPqKey(bytes32 pqKeyHash) view returns (bool)",
  "function setGuardianDigest(address newGuardian, uint256 nonce_, uint256 deadline) view returns (bytes32)",
  `function setGuardianPQ(address newGuardian, ${AUTH} auth)`,
  `function setOwnerPQ(address newOwner, ${AUTH} auth)`,
  `function setCapPQ(address token, uint128 capNormal, uint128 capDrill, ${AUTH} auth)`,
  `function unfreezePQ(${AUTH} auth)`,
  "function unfreezeDigest(uint256 nonce_, uint256 deadline) view returns (bytes32)",
  "function spend(address token, address to, uint256 amount)",
  "event TreasuryCreated(address indexed owner, address indexed treasury, address indexed registry, bool rehearsal)",
  "error NotOwner()", "error NotOwnerOrGuardian()", "error OwnerKeyFrozen()",
  "error WrongPqKey()", "error TooFewSignatures()", "error BadPqSignature()",
  "error OverCap(uint256 requested, uint256 remaining)", "error BadConfig()",
]);

const CHAIN_ID = 9800n;
const NATIVE: Hex = "0x0000000000000000000000000000000000000000";
const DEAD: Hex = "0x000000000000000000000000000000000000dEaD";
const FEE = parseGwei("150");
const DEMO_FEE = parseGwei("110");
/** The base fee plus a quarter, never below DEMO_FEE: a fixed fee fails once the base fee passes it. */
async function liveFee() {
  try { const base = (await pub.getBlock()).baseFeePerGas ?? 0n; const fee = base + base / 4n; return fee > DEMO_FEE ? fee : DEMO_FEE; }
  catch { return DEMO_FEE; }
}
const PAGE_GAS_BUDGET_UQOR = (150_000n * DEMO_FEE + 999_999_999_999n) / 1_000_000_000_000n;
const UNFREEZE_GAS = 800_000n;
const UNFREEZE_GAS_BUDGET_UQOR = (UNFREEZE_GAS * DEMO_FEE + 999_999_999_999n) / 1_000_000_000_000n;
const SECRETS_DIR = `${homedir()}/.tripwire-secrets`;
const SECRETS_PATH = `${SECRETS_DIR}/drain-demo.json`;
const DEPLOYMENT_PATH = "deployments/drain-demo.json";
const FACTORY_PATH = "deployments/treasury-factory.json";
const REGISTRY_PATH = "deployments/diana.json";
const PERIOD = 86_400n;
const CAP = parseEther("0.1");
const TWO_QOR = parseEther("2");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 3600);
const call = (functionName: string, args: unknown[] = []) =>
  encodeFunctionData({ abi, functionName, args } as never);
const read = <T>(address: Hex, functionName: string, args: unknown[] = []) =>
  pub.readContract({ address, abi, functionName, args } as never) as Promise<T>;

type PqKey = { publicKey: Uint8Array; secretKey: Uint8Array };
type DemoSecrets = { privateKey: Hex; recoveryCode: string; treasuryPqKey: { publicKey: string; secretKey: string } };
type Attempt = {
  status: "accepted" | "reverted on chain" | "refused before inclusion";
  hash?: Hex;
  block?: number;
  reason?: string;
};
type DemoRecord = {
  chainId: number;
  demoAccount: { address: Hex; qor1: string; privateKey: Hex };
  treasury: Hex;
  cap: string;
  period: number;
  guardian: Hex;
  transactions: Record<string, unknown>;
  safetyCheck?: Attempt & { amount: string };
  window: { allowedTargets: Hex[]; blocks: number; maxTxs: number; maxValue: number; openTx?: string };
  proofs?: Record<string, Attempt>;
  setupComplete?: boolean;
};

function loadSecrets(): DemoSecrets {
  if (!existsSync(SECRETS_PATH)) {
    mkdirSync(SECRETS_DIR, { recursive: true, mode: 0o700 });
    chmodSync(SECRETS_DIR, 0o700);
    const privateKey = generatePrivateKey();
    const recoveryCode = generatePqcRecoveryCode();
    const key = generatePqcKeypair();
    const value: DemoSecrets = {
      privateKey,
      recoveryCode,
      treasuryPqKey: {
        publicKey: Buffer.from(key.publicKey).toString("hex"),
        secretKey: Buffer.from(key.secretKey).toString("hex"),
      },
    };
    writeFileSync(SECRETS_PATH, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    chmodSync(SECRETS_PATH, 0o600);
  }
  chmodSync(SECRETS_DIR, 0o700);
  chmodSync(SECRETS_PATH, 0o600);
  return JSON.parse(readFileSync(SECRETS_PATH, "utf8")) as DemoSecrets;
}

function pqKey(secrets: DemoSecrets): PqKey {
  return {
    publicKey: Buffer.from(secrets.treasuryPqKey.publicKey, "hex"),
    secretKey: Buffer.from(secrets.treasuryPqKey.secretKey, "hex"),
  };
}

function writeRecord(record: DemoRecord) {
  writeFileSync(DEPLOYMENT_PATH, JSON.stringify(record, null, 2) + "\n");
}

function readRecord(): DemoRecord {
  return JSON.parse(readFileSync(DEPLOYMENT_PATH, "utf8")) as DemoRecord;
}

function formatError(error: unknown): string {
  const e = error as { walk?: (fn: (x: unknown) => boolean) => unknown; shortMessage?: string; details?: string; message?: string };
  let data: unknown;
  e?.walk?.((x) => {
    const d = (x as { data?: unknown })?.data;
    if (typeof d === "string" && d.startsWith("0x")) data = d;
    return false;
  });
  if (typeof data === "string") {
    try {
      const decoded = decodeErrorResult({ abi, data: data as Hex });
      return `${decoded.errorName}${decoded.args?.length ? `(${decoded.args.join(", ")})` : ""}`;
    } catch { /* use the node's message */ }
  }
  return String(e?.details ?? e?.shortMessage ?? e?.message ?? error).split("\n")[0];
}

async function nativeHash(evmHash: string): Promise<string | undefined> {
  try {
    const query = encodeURIComponent(`"ethereum_tx.ethereumTxHash='${evmHash}'"`);
    const response = await fetch(`https://rpc-testnet.qore.host/tx_search?query=${query}`);
    const body = await response.json() as { result?: { txs?: { hash: string }[] } };
    return body.result?.txs?.[0]?.hash;
  } catch { return undefined; }
}

async function nativeSend(
  account: Awaited<ReturnType<typeof unifiedAccountFromSeed>>,
  toAddress: string,
  amount: bigint,
  mode: "hybrid" | "classical" = "hybrid",
) {
  const network = getNetwork("testnet");
  const response = await fetch(`${process.env.QORE_REST_URL?.trim() || network.endpoints.rest}/cosmos/auth/v1beta1/accounts/${account.cosmos}`);
  if (!response.ok) throw new Error(`native account lookup failed: HTTP ${response.status}`);
  const body = await response.json() as { account?: Record<string, unknown> };
  const base = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  const transport = await StargateClient.connect(process.env.QORE_RPC_URL?.trim() || network.endpoints.rpc);
  try {
    const signer = new EthNativeSigner(account, { signMode: mode, rest: process.env.QORE_REST_URL?.trim() || network.endpoints.rest });
    return await signer.signAndBroadcast(transport, {
      chainId: network.chainId,
      accountNumber: BigInt(base.account_number ?? "0"),
      sequence: BigInt(base.sequence ?? "0"),
      fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
      messages: [bank.send({
        fromAddress: account.cosmos,
        toAddress,
        amount: [{ denom: "uqor", amount: amount.toString() }],
      })],
    });
  } finally {
    transport.disconnect();
  }
}

function runWindow(command: "register" | "open", env: NodeJS.ProcessEnv, extra: Record<string, string> = {}) {
  return execFileSync("npx", ["tsx", "scripts/window.ts", command], {
    env: { ...env, ...extra, QORE_NETWORK: "testnet" },
    encoding: "utf8",
  }).trim();
}

function openedHash(output: string): string | undefined {
  return output.match(/opened: ([0-9A-Fa-f]{64})/)?.[1];
}

function createdTreasury(receipt: Awaited<ReturnType<typeof pub.waitForTransactionReceipt>>, factory: Hex, owner: Hex): Hex {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== factory.toLowerCase()) continue;
    try {
      const event = decodeEventLog({ abi, data: log.data, topics: log.topics });
      if (event.eventName === "TreasuryCreated" && event.args.owner.toLowerCase() === owner.toLowerCase() && !event.args.rehearsal) {
        return event.args.treasury;
      }
    } catch { /* unrelated log */ }
  }
  throw new Error("factory receipt has no matching production TreasuryCreated event");
}

async function sendEvm(
  to: Hex,
  data: Hex | undefined,
  expected: "accepted" | "reverted on chain" | "refused before inclusion",
  value = 0n,
  gas = 150_000n,
  fee = DEMO_FEE,
  from = wallet(),
): Promise<Attempt> {
  let simulatedReason: string | undefined;
  if (data) {
    try { await pub.call({ account: from.account.address, to, data, value }); }
    catch (error) { simulatedReason = formatError(error); }
  }
  if (expected === "reverted on chain" && !simulatedReason) {
    throw new Error(`dry run did not refuse ${to}; no transaction was sent`);
  }
  let hash: Hex;
  try {
    hash = await from.sendTransaction({
      to, data, value, gas, maxFeePerGas: fee, maxPriorityFeePerGas: 0n,
    });
  } catch (error) {
    const result: Attempt = { status: "refused before inclusion", reason: formatError(error) };
    if (expected !== result.status) throw new Error(`expected ${expected}, got ${result.status}: ${result.reason}`);
    return result;
  }
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const result: Attempt = receipt.status === "success"
    ? { status: "accepted", hash, block: Number(receipt.blockNumber) }
    : { status: "reverted on chain", hash, block: Number(receipt.blockNumber), reason: simulatedReason ?? "transaction reverted" };
  if (result.status !== expected) throw new Error(`expected ${expected}, got ${result.status} (${hash})`);
  return result;
}

function recordNativeTx(record: DemoRecord, key: string, transactionHash: string, code: number, reason?: string) {
  record.transactions[key] = { nativeTx: transactionHash, code, ...(reason ? { reason } : {}) };
  writeRecord(record);
}

async function setup() {
  const secrets = loadSecrets();
  const demoAccount = privateKeyToAccount(secrets.privateKey);
  const demoWallet = createWalletClient({ account: demoAccount, chain: diana, transport: http() });
  const demoUnified = unifiedAccountFromSeed(
    Uint8Array.from(Buffer.from(secrets.privateKey.slice(2), "hex")),
    { recoveryCode: secrets.recoveryCode },
  );
  const deployer = wallet();
  const deployerUnified = await unified();
  const treasuryKey = pqKey(secrets);
  const keyPublic = toHex(treasuryKey.publicKey);
  const keyHash = keccak256(keyPublic);
  const canonical = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")).CanaryRegistry.address as Hex;
  const factoryRecord = JSON.parse(readFileSync(FACTORY_PATH, "utf8"));
  const factory = factoryRecord.TripwireTreasuryFactory.address as Hex;
  if (await pub.getChainId() !== Number(CHAIN_ID)) throw new Error("connected EVM client is not Diana testnet");
  if ((await read<Hex>(factory, "canonicalRegistry")).toLowerCase() !== canonical.toLowerCase()) {
    throw new Error("factory canonical registry does not match deployments/diana.json");
  }
  const initialRecord = {
    chainId: 9800,
    demoAccount: { address: demoAccount.address, qor1: demoUnified.cosmos, privateKey: secrets.privateKey },
    treasury: "0x0000000000000000000000000000000000000000" as Hex,
    cap: "100000000000000000",
    period: 86400,
    guardian: deployer.account.address,
    transactions: {},
    window: { allowedTargets: [] as Hex[], blocks: 17280, maxTxs: 200, maxValue: 300000 },
  } satisfies DemoRecord;
  let record: DemoRecord = existsSync(DEPLOYMENT_PATH) ? readRecord() : initialRecord;
  if (!record.demoAccount.privateKey && BigInt(record.treasury) === 0n) record = initialRecord;

  if (record.setupComplete) {
    console.log(`setup already complete: ${record.treasury}`);
    return;
  }
  if (record.demoAccount.address.toLowerCase() !== demoAccount.address.toLowerCase()) {
    throw new Error("the saved demo secrets do not match the deployment record; refusing to continue");
  }

  if (!record.transactions.initialFunding) {
    const sent = await nativeSend(deployerUnified, demoUnified.cosmos, 500_000n);
    recordNativeTx(record, "initialFunding", sent.transactionHash, sent.code, sent.code ? sent.rawLog : undefined);
    if (sent.code !== 0) throw new Error(`initial native funding failed: ${sent.rawLog ?? sent.code}`);
    await sleep(3000);
  }

  if (!record.transactions.registration) {
    const output = runWindow("register", {
      ...process.env,
      PRIVATE_KEY: secrets.privateKey,
      QORE_PQC_RECOVERY_CODE: secrets.recoveryCode,
    });
    const tx = output.match(/registered: ([0-9A-Fa-f]{64})/)?.[1];
    record.transactions.registration = { output, ...(tx ? { nativeTx: tx } : {}) };
    writeRecord(record);
    await sleep(3000);
  }

  if (!record.safetyCheck) {
    let safety: Attempt & { amount: string };
    try {
      const sent = await nativeSend(demoUnified, deployerUnified.cosmos, 10_000n, "classical");
      safety = {
        status: sent.code === 0 ? "accepted" : "reverted on chain",
        hash: sent.transactionHash as Hex,
        reason: sent.code ? (sent.rawLog || `native transaction code ${sent.code}`) : undefined,
        amount: "0.01 QOR",
      };
    } catch (error) {
      safety = { status: "refused before inclusion", reason: formatError(error), amount: "0.01 QOR" };
    }
    record.safetyCheck = safety;
    record.transactions.nativeSafetyCheck = safety.hash ? { nativeTx: safety.hash, status: safety.status, reason: safety.reason } : { status: safety.status, reason: safety.reason };
    writeRecord(record);
    if (safety.status === "accepted") {
      throw new Error("SAFETY STOP: the classical-only native send was accepted; no further funds or treasury were sent");
    }
    if (safety.status !== "refused before inclusion" && safety.status !== "reverted on chain") {
      throw new Error(`unexpected native safety result: ${safety.status}`);
    }
  } else if (record.safetyCheck.status === "accepted") {
    throw new Error("SAFETY STOP: the recorded classical-only native send was accepted");
  }

  if (!record.treasury || BigInt(record.treasury) === 0n) {
    if (!record.transactions.creationFunding) {
      const sent = await nativeSend(deployerUnified, demoUnified.cosmos, 2_700_000n);
      recordNativeTx(record, "creationFunding", sent.transactionHash, sent.code, sent.code ? sent.rawLog : undefined);
      if (sent.code !== 0) throw new Error(`treasury creation funding failed: ${sent.rawLog ?? sent.code}`);
      await sleep(3000);
    }

    const typehash = keccak256(stringToBytes("TripwireTreasuryCreate(uint256 chainId,address registry,address owner,uint256 capNormal,uint256 capDrill,uint256 period,bool rehearsal,bytes32 pqKeyHash)"));
    const digest = keccak256(encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "bool" }, { type: "bytes32" }],
      [typehash, CHAIN_ID, canonical, demoAccount.address, CAP, CAP, PERIOD, false, keyHash],
    ));
    const possession = signDigest(treasuryKey.secretKey, digest);
    const data = encodeFunctionData({
      abi,
      functionName: "createTreasury",
      args: [canonical, CAP, CAP, PERIOD, false, keyPublic, possession],
    });
    const openOutput = runWindow("open", {
      ...process.env,
      PRIVATE_KEY: secrets.privateKey,
      QORE_PQC_RECOVERY_CODE: secrets.recoveryCode,
    }, {
      QORE_WINDOW_TARGETS: factory,
      QORE_WINDOW_BLOCKS: "17280",
      QORE_WINDOW_TXS: "1",
      QORE_WINDOW_MAX_UQOR: "4000000",
    });
    const openTx = openedHash(openOutput);
    record.transactions.demoFactoryWindow = { nativeTx: openTx, output: openOutput };
    writeRecord(record);
    await sleep(5000);

    let simulation: unknown;
    try { await pub.call({ account: demoAccount.address, to: factory, data, value: TWO_QOR }); }
    catch (error) { simulation = error; }
    if (simulation) throw new Error(`factory creation dry run failed: ${formatError(simulation)}`);
    const hash = await demoWallet.sendTransaction({
      to: factory, data, value: TWO_QOR, gas: 4_500_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n,
    });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`treasury creation reverted: ${hash}`);
    record.treasury = createdTreasury(receipt, factory, demoAccount.address);
    record.transactions.treasuryCreation = { evmTx: hash, nativeTx: await nativeHash(hash), block: Number(receipt.blockNumber), deposit: "2 QOR" };
    writeRecord(record);
    await sleep(4000);
  }

  const treasury = record.treasury;
  if (!record.transactions.guardian) {
    const output = runWindow("open", {
      ...process.env,
      PRIVATE_KEY: secrets.privateKey,
      QORE_PQC_RECOVERY_CODE: secrets.recoveryCode,
    }, {
      QORE_WINDOW_TARGETS: treasury,
      QORE_WINDOW_BLOCKS: "500",
      QORE_WINDOW_TXS: "1",
      QORE_WINDOW_MAX_UQOR: "1000000",
    });
    record.transactions.demoGuardianWindow = { nativeTx: openedHash(output), output };
    writeRecord(record);
    await sleep(5000);
    const dl = deadline();
    const n = await read<bigint>(treasury, "nonce");
    const signature = signDigest(treasuryKey.secretKey, await read<Hex>(treasury, "setGuardianDigest", [deployer.account.address, n, dl]));
    const data = call("setGuardianPQ", [deployer.account.address, { deadline: dl, pubkeys: [keyPublic], sigs: [signature] }]);
    const hash = await demoWallet.sendTransaction({
      to: treasury, data, gas: 800_000n, maxFeePerGas: FEE, maxPriorityFeePerGas: 0n,
    });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success" || (await read<Hex>(treasury, "guardian")).toLowerCase() !== deployer.account.address.toLowerCase()) {
      throw new Error(`setting the guardian failed: ${hash}`);
    }
    record.transactions.guardian = { evmTx: hash, nativeTx: await nativeHash(hash), block: Number(receipt.blockNumber) };
    writeRecord(record);
    await sleep(4000);
  }

  if (!record.transactions.gasFunding) {
    const sent = await nativeSend(deployerUnified, demoUnified.cosmos, 9_500_000n);
    recordNativeTx(record, "gasFunding", sent.transactionHash, sent.code, sent.code ? sent.rawLog : undefined);
    if (sent.code !== 0) throw new Error(`demo gas funding failed: ${sent.rawLog ?? sent.code}`);
    await sleep(3000);
  }

  const currentWindow = await evmWindowStatus({ rest: REST, address: demoUnified.cosmos });
  if (!record.transactions.demoWindow || !currentWindow.found || Number(currentWindow.remainingBlocks) < 2000) {
    const windowOutput = runWindow("open", {
      ...process.env,
      PRIVATE_KEY: secrets.privateKey,
      QORE_PQC_RECOVERY_CODE: secrets.recoveryCode,
    }, {
      QORE_WINDOW_TARGETS: treasury,
      QORE_WINDOW_BLOCKS: "17280",
      QORE_WINDOW_TXS: "200",
      QORE_WINDOW_MAX_UQOR: "300000",
    });
    const demoOpenTx = openedHash(windowOutput);
    record.window = { allowedTargets: [treasury], blocks: 17280, maxTxs: 200, maxValue: 300000, openTx: demoOpenTx };
    record.transactions.demoWindow = { nativeTx: demoOpenTx, output: windowOutput };
    writeRecord(record);
    await sleep(7000);
  }

  const proofs: Record<string, Attempt> = record.proofs ?? {};
  if (!proofs.spendWithinCap) {
    proofs.spendWithinCap = await sendEvm(treasury, call("spend", [NATIVE, DEAD, parseEther("0.05")]), "accepted", 0n, 150_000n, DEMO_FEE, demoWallet);
    record.proofs = proofs;
    record.transactions.proofSpend = { ...proofs.spendWithinCap, nativeTx: proofs.spendWithinCap.hash ? await nativeHash(proofs.spendWithinCap.hash) : undefined };
    writeRecord(record);
    await sleep(3000);
  }
  if (!proofs.overCap) {
    const reason = await sendEvm(treasury, call("spend", [NATIVE, DEAD, parseEther("1")]), "reverted on chain", 0n, 150_000n, DEMO_FEE, demoWallet);
    if (!reason.reason?.startsWith("OverCap")) throw new Error(`expected OverCap, got ${reason.reason ?? "unknown revert"}`);
    proofs.overCap = reason;
    record.proofs = proofs;
    record.transactions.proofOverCap = { ...reason, nativeTx: reason.hash ? await nativeHash(reason.hash) : undefined };
    writeRecord(record);
    await sleep(3000);
  }
  if (!proofs.forgedOwner) {
    const emptyAuth = { deadline: deadline(), pubkeys: [] as Hex[], sigs: [] as Hex[] };
    const result = await sendEvm(treasury, call("setOwnerPQ", [demoAccount.address, emptyAuth]), "reverted on chain", 0n, 150_000n, DEMO_FEE, demoWallet);
    if (!result.reason?.startsWith("TooFewSignatures")) throw new Error(`expected TooFewSignatures, got ${result.reason ?? "unknown revert"}`);
    proofs.forgedOwner = result;
    record.proofs = proofs;
    record.transactions.proofForgedOwner = { ...result, nativeTx: result.hash ? await nativeHash(result.hash) : undefined };
    writeRecord(record);
    await sleep(3000);
  }
  if (!proofs.outsideTransfer) {
    const result = await sendEvm(deployer.account.address, undefined, "refused before inclusion", parseEther("0.01"), 150_000n, DEMO_FEE, demoWallet);
    proofs.outsideTransfer = result;
    record.proofs = proofs;
    record.transactions.proofOutsideTransfer = result;
    writeRecord(record);
  }

  record.setupComplete = true;
  writeRecord(record);
  console.log(`setup complete: ${record.treasury}; safety check ${record.safetyCheck?.status}; proofs recorded`);
}

function actionSecrets() {
  const recoveryCode = process.env.DEMO_PQC_RECOVERY_CODE?.trim();
  const serializedKey = process.env.DEMO_TREASURY_PQ_KEY?.trim();
  if (!recoveryCode || !serializedKey) throw new Error("Set DEMO_PQC_RECOVERY_CODE and DEMO_TREASURY_PQ_KEY");
  const parsed = JSON.parse(serializedKey) as { publicKey: string; secretKey: string };
  if (!parsed.publicKey || !parsed.secretKey) throw new Error("DEMO_TREASURY_PQ_KEY must contain publicKey and secretKey");
  return { recoveryCode, treasuryPqKey: { publicKey: parsed.publicKey.replace(/^0x/, ""), secretKey: parsed.secretKey.replace(/^0x/, "") } };
}

async function maintain() {
  const record = readRecord();
  const secrets = actionSecrets();
  const account = privateKeyToAccount(record.demoAccount.privateKey);
  const unifiedAccount = unifiedAccountFromSeed(
    Uint8Array.from(Buffer.from(record.demoAccount.privateKey.slice(2), "hex")),
    { recoveryCode: secrets.recoveryCode },
  );
  const key = pqKey({ ...secrets, privateKey: record.demoAccount.privateKey, recoveryCode: secrets.recoveryCode });
  const publicKey = toHex(key.publicKey);
  const keyHash = keccak256(publicKey);
  if (record.treasury === "0x0000000000000000000000000000000000000000") throw new Error("deployment record has no treasury");
  if (!(await read<boolean>(record.treasury, "isPqKey", [keyHash]))) throw new Error("the supplied PQ key is not enrolled in this treasury");
  if (account.address.toLowerCase() !== record.demoAccount.address.toLowerCase()) throw new Error("published EVM key does not match the deployment record");

  const frozen = await read<boolean>(record.treasury, "frozen");
  const window = await evmWindowStatus({ rest: REST, address: unifiedAccount.cosmos });
  const actions: string[] = [];
  const remainingBlocks = Number(window.remainingBlocks);
  const remainingValue = window.found ? BigInt(window.remainingValue) : 0n;
  const remainingTxs = window.found ? BigInt(window.remainingTxs) : 0n;
  const expiryReopen = !window.found || remainingBlocks < 2000;
  const budgetExhausted = window.found && (
    remainingTxs === 0n
    || remainingValue < PAGE_GAS_BUDGET_UQOR
    || (frozen && remainingValue < UNFREEZE_GAS_BUDGET_UQOR)
  );
  const exhaustionReopenDeferred = budgetExhausted && !expiryReopen
    && remainingBlocks > record.window.blocks - 2460;

  if (exhaustionReopenDeferred) {
    console.log("::notice::EVM window exhaustion reopen deferred until the one-hour cooldown has passed.");
  }

  if (expiryReopen || (budgetExhausted && !exhaustionReopenDeferred)) {
    const open = (maxTxs: number, maxValue: number) => runWindow("open", {
      ...process.env,
      PRIVATE_KEY: record.demoAccount.privateKey,
      QORE_PQC_RECOVERY_CODE: secrets.recoveryCode,
    }, {
      QORE_WINDOW_TARGETS: record.treasury,
      QORE_WINDOW_BLOCKS: String(record.window.blocks),
      QORE_WINDOW_TXS: String(maxTxs),
      QORE_WINDOW_MAX_UQOR: String(maxValue),
    });
    let output: string;
    // The first window (200 transactions, 300,000 uqor) is proven on Diana; fall back to it if the
    // chain refuses the larger budget in the record, so a bad setting cannot leave the demo shut.
    try { output = open(record.window.maxTxs, record.window.maxValue); }
    catch (error) {
      console.log(`::warning::opening a ${record.window.maxTxs}-transaction, ${record.window.maxValue} uqor window failed (${String((error as Error).message).split("\n")[0]}); retrying with 200 transactions and 300,000 uqor.`);
      output = open(200, 300_000);
    }
    record.transactions.maintenanceWindows = [
      ...(Array.isArray(record.transactions.maintenanceWindows) ? record.transactions.maintenanceWindows as unknown[] : []),
      { nativeTx: openedHash(output), output, at: new Date().toISOString() },
    ];
    writeRecord(record);
    actions.push(`window opened ${openedHash(output) ?? "without returned hash"}`);
  }

  if (frozen && !exhaustionReopenDeferred) {
    const dl = deadline();
    const nonce = await read<bigint>(record.treasury, "nonce");
    const digest = await read<Hex>(record.treasury, "unfreezeDigest", [nonce, dl]);
    const signature = signDigest(key.secretKey, digest);
    const data = call("unfreezePQ", [ { deadline: dl, pubkeys: [publicKey], sigs: [signature] } ]);
    const tx = await createWalletClientFor(account).sendTransaction({
      to: record.treasury, data, gas: UNFREEZE_GAS, maxFeePerGas: await liveFee(), maxPriorityFeePerGas: 0n,
    });
    const receipt = await pub.waitForTransactionReceipt({ hash: tx, timeout: 120_000 });
    if (receipt.status !== "success" || await read<boolean>(record.treasury, "frozen")) throw new Error(`unfreeze failed: ${tx}`);
    record.transactions.maintenanceUnfreeze = { evmTx: tx, nativeTx: await nativeHash(tx), block: Number(receipt.blockNumber), at: new Date().toISOString() };
    writeRecord(record);
    actions.push(`unfreeze tx ${tx}`);
  }

  const [balance, remaining, cap, level, period, usage, block, accountBalance] = await Promise.all([
    pub.getBalance({ address: record.treasury }),
    read<bigint>(record.treasury, "remainingAllowance", [NATIVE]),
    read<bigint>(record.treasury, "currentCap", [NATIVE]),
    read<number>(record.treasury, "level"),
    read<bigint>(record.treasury, "period"),
    read<readonly [bigint, bigint]>(record.treasury, "windows", [NATIVE]),
    pub.getBlock(),
    pub.getBalance({ address: account.address }),
  ]);
  const [windowStart, windowSpent] = usage;
  const spentToday = block.timestamp < windowStart + period ? windowSpent : 0n;
  const currentWindow = await evmWindowStatus({ rest: REST, address: unifiedAccount.cosmos });
  if (accountBalance < parseEther("2")) {
    console.log(`::warning::Demo account EVM balance is below 2 QOR (${formatEther(accountBalance)} QOR).`);
  }
  console.log(`${actions.length ? actions.join("; ") : "nothing to do"} | balance ${formatEther(balance)} QOR | spent today ${formatEther(spentToday)} QOR | frozen ${frozen ? "yes" : "no"} | level ${level} | allowance ${formatEther(cap)} cap / ${formatEther(remaining)} left | window ${currentWindow.found ? `${currentWindow.remainingBlocks} blocks` : "none"}`);
}

function createWalletClientFor(account: ReturnType<typeof privateKeyToAccount>) {
  return createWalletClient({ account, chain: diana, transport: http() });
}

const command = process.argv[2];
if (command === "setup") {
  void setup().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
} else if (command === "maintain") {
  void maintain().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
} else {
  console.error("Use: npx tsx scripts/drain-demo.ts setup | maintain");
  process.exitCode = 1;
}
