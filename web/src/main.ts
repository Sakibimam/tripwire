import { mldsa87 } from "@qorechain/pqc";
import {
  createWalletClient, custom, decodeEventLog, encodeFunctionData, hexToBytes, keccak256, parseEther, toHex,
  type EIP1193Provider, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
import { abi, addr, addrUrl, diana, digests, nativeHash, proofSteps, pub, qor, reason, txUrl } from "./chain";
import { breakDrill } from "./drill";
import { realVault } from "./vault";
import { h, link, sectionHeading, type Child } from "./dom";
import { docsHome, howItWorks, introduction, limits, pageIndex, worstCase } from "./editorial";
import { payments } from "./payment-records";
import { treasuryReceiptCount, treasuryReceipts, treasurySection } from "./treasury";
import { ownTreasury } from "./treasury-own";
import { robDemoSection } from "./rob";
import robRecord from "../../deployments/drain-demo.json";

const short = (x: string) => `${x.slice(0, 8)}…${x.slice(-6)}`;
const read = <T>(address: Hex, functionName: string, args: unknown[] = []) =>
  pub.readContract({ address, abi, functionName, args } as never) as Promise<T>;
const DEAD: Hex = "0x000000000000000000000000000000000000dEaD";
const REPO = "https://github.com/Sakibimam/tripwire";

function result(kind: "ok" | "no" | "info", ...kids: Child[]) { return h("div", { class: `result ${kind}` }, ...kids); }
const liveBox = () => h("div", { role: "status", "aria-live": "polite" });
/// One card, several buttons: only the latest click may write, and each answer names its button.
function latest(out: HTMLElement) {
  let turn = 0;
  return () => { const mine = ++turn; return (el: HTMLElement) => { if (mine === turn) setResult(out, el); }; };
}
function setResult(box: HTMLElement, el: HTMLElement) { box.replaceChildren(el); }
async function busy(btn: HTMLButtonElement, f: () => Promise<void>, out?: HTMLElement) {
  // aria-disabled, not disabled: a disabled button drops keyboard focus to the page body.
  if (btn.getAttribute("aria-disabled") === "true") return;
  btn.setAttribute("aria-disabled", "true");
  try { await f(); }
  catch (e) { if (out) setResult(out, result("no", h("b", {}, "Could not finish. "), `${reason(e).replace(/\.+$/, "")}. Nothing was sent; try again.`)); else throw e; }
  finally { btn.removeAttribute("aria-disabled"); }
}

// ---------------------------------------------------------------- live status
const liveStatus = h("div");
const statusBox = h("div", {}, liveStatus,
  h("p", { class: "note" }, "Read live from Diana (chain 9800). Vault ", link(addrUrl(addr.vault), short(addr.vault)), ", registry ", link(addrUrl(addr.registry), short(addr.registry)), "."));
const levelNames = [
  ["Normal", "No break proof has been accepted. The ordinary key can spend within its configured cap."],
  ["Drill curve broken", "Rehearsal registries only: someone revealed the 40-bit drill key. The ordinary key's cap drops."],
  ["secp256k1 broken", "The key nobody holds has signed. The ordinary key is frozen; only ML-DSA-87 moves funds."],
];
function ladder(level: number) {
  return h("div", { class: "ladder" }, ...levelNames.map(([name, text], i) =>
    h("div", { class: `rung${i === level ? " on" : ""}`, "aria-current": i === level ? "true" : false },
      h("div", { class: "lv" }, `Level ${i}${i === level ? " · current" : ""}`), h("b", {}, name), h("span", {}, text))));
}
const stat = (k: string, v: string, n = "") => h("div", { class: "card stat" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v), h("div", { class: "n" }, n));

let vaultOwner: Hex | undefined;
async function refreshStatus() {
  try {
    const [level, bal, cap, left, keyHash, nonce, owner, derived] = await Promise.all([
      read<number>(addr.registry, "level"), pub.getBalance({ address: addr.vault }), read<bigint>(addr.vault, "currentCap"),
      read<bigint>(addr.vault, "remainingAllowance"), read<Hex>(addr.vault, "pqKeyHash"), read<bigint>(addr.vault, "nonce"),
      read<Hex>(addr.vault, "owner"), read<boolean>(addr.registry, "verifyDerivation"),
    ]);
    vaultOwner = owner;
    liveStatus.replaceChildren(
      ladder(level),
      h("div", { class: "grid" },
        stat("Vault balance", qor(bal), "held by the contract"),
        stat("Ordinary-key cap", qor(cap), `${qor(left)} left this period`),
        stat("Post-quantum key", BigInt(keyHash) ? "Enrolled" : "Not enrolled", BigInt(keyHash) ? `ML-DSA-87 · ${nonce} signature${nonce === 1n ? "" : "s"} used` : ""),
        stat("Canary keys", derived ? "Verified" : "Mismatch", "re-derived on chain from public phrases")));
  } catch (e) {
    liveStatus.replaceChildren(result("no", `Could not reach the Diana testnet: ${reason(e)}`));
  }
}

// ---------------------------------------------------------------- no-wallet simulations
async function simulate(to: Hex, from: Hex, data: Hex): Promise<string | null> {
  try { await pub.call({ to, account: from, data }); return null; } catch (e) { return reason(e); }
}

function tryClassical() {
  const amount = h("input", { id: "sim-amount", value: "0.5", inputmode: "decimal" });
  const out = liveBox();
  const claim = latest(out);
  const run = async (as: "owner" | "stranger", btn: HTMLButtonElement) => busy(btn, async () => {
    const show = claim();
    const who = h("b", {}, as === "owner" ? "As the owner: " : "As a stranger: ");
    out.replaceChildren();
    const text = amount.value.trim();
    if (!/^\d{1,12}(\.\d{1,18})?$/.test(text) || parseEther(text) === 0n) {
      return show(result("no", who, "not asked. Enter a positive amount in QOR, like 0.5."));
    }
    const wei = parseEther(text);
    const from = as === "owner" ? vaultOwner ?? (await read<Hex>(addr.vault, "owner")) : DEAD;
    const why = await simulate(addr.vault, from, encodeFunctionData({ abi, functionName: "spend", args: [DEAD, wei] }));
    show(why ? result("no", who, "refused. ", why) : result("ok", who, `would be accepted. ${qor(wei)} is inside what the ordinary key may spend right now. This was only a question to the vault: nothing was sent or spent.`));
  }, out);
  return h("div", { class: "card" }, h("h3", {}, "Spend with the ordinary key"),
    h("p", {}, "Ask the live vault whether its owner's ordinary (secp256k1) key could spend this much right now. A read-only question: nothing is spent."),
    h("div", { class: "row" }, h("div", {}, h("label", { for: "sim-amount" }, "Amount (QOR)"), amount),
      h("button", { onclick: (e: Event) => run("owner", e.currentTarget as HTMLButtonElement) }, "As the owner"),
      h("button", { class: "ghost", onclick: (e: Event) => run("stranger", e.currentTarget as HTMLButtonElement) }, "As a stranger")), out);
}

function tryForge() {
  const out = liveBox();
  const claim = latest(out);
  const run = (btn: HTMLButtonElement, mode: "own-key" | "enrolled-key") => busy(btn, async () => {
    const show = claim();
    const who = h("b", {}, mode === "own-key" ? "Attacker's own key: " : "Vault's public key, attacker's signature: ");
    show(result("info", "Generating an ML-DSA-87 key in your browser and signing…"));
    await new Promise((r) => setTimeout(r, 30));
    const kp = mldsa87.keygen();
    const [nonce, block] = await Promise.all([read<bigint>(addr.vault, "nonce"), pub.getBlock()]);
    const deadline = block.timestamp + 3600n, amount = parseEther("2");
    const sig = toHex(mldsa87.sign(kp.secretKey, hexToBytes(digests.spend(addr.vault, nonce, deadline, DEAD, amount))));
    let pubkey = toHex(kp.publicKey);
    if (mode === "enrolled-key") {
      // The enrolled public key is public: it is in the calldata of the enrollment transaction.
      const enrollTx = proofSteps.find((s) => s.part === "A" && s.what.includes("enrolls"));
      const tx = await pub.getTransaction({ hash: enrollTx!.tx as Hex });
      pubkey = (`0x${tx.input.slice(2 + 8 + 64 * 3, 2 + 8 + 64 * 3 + 2592 * 2)}`) as Hex;
    }
    const why = await simulate(addr.vault, DEAD, encodeFunctionData({ abi, functionName: "spendPQ", args: [DEAD, amount, deadline, pubkey, sig] }));
    show(why ? result("ok", who, "refused, as it should be. ", why) : result("no", who, "accepted. That should not happen: please report it."));
  }, out);
  return h("div", { class: "card" }, h("h3", {}, "Forge a post-quantum spend"),
    h("p", {}, "Play the attacker. Your browser makes a fresh ML-DSA-87 key and signs a 2 QOR withdrawal from the live vault. Present it under that key, or under the vault's real public key (which is public). The vault should refuse both."),
    h("div", { class: "row" },
      h("button", { onclick: (e: Event) => run(e.currentTarget as HTMLButtonElement, "own-key") }, "Present my own key"),
      h("button", { class: "ghost", onclick: (e: Event) => run(e.currentTarget as HTMLButtonElement, "enrolled-key") }, "Present the vault's key")), out);
}

function savedDrillKey(): bigint | undefined {
  const v = localStorage.getItem("tripwire.drillKey");
  if (v && /^\d{1,13}$/.test(v)) return BigInt(v);
  if (v) localStorage.removeItem("tripwire.drillKey");
  return undefined;
}
let drillKey: bigint | undefined = savedDrillKey();
function tryDrill() {
  const out = liveBox();
  const run = (btn: HTMLButtonElement) => busy(btn, async () => {
    const bar = h("progress", { max: "1", value: "0", "aria-label": "Drill curve search progress" });
    setResult(out, result("info", "Searching about 1.6 million curve points…", bar));
    const t = performance.now();
    drillKey = await breakDrill((f) => (bar.value = f));
    localStorage.setItem("tripwire.drillKey", String(drillKey));
    const secs = ((performance.now() - t) / 1000).toFixed(1);
    const why = await simulate(addr.registry, DEAD, encodeFunctionData({ abi, functionName: "proveDrillBreak", args: [drillKey] }));
    setResult(out, result(why ? "info" : "ok", h("b", {}, `Found in ${secs}s: `), h("code", {}, String(drillKey)), h("br"),
      why ? `That is the right key, and the live registry refuses it (${why.split(":")[0]}). The key is public, so a rung anyone can trip for free must never touch a real vault: the live registry is built without the drill rung. Sandbox registries have it; send the key to one of your own below.`
        : "The live registry accepted this key in a dry run. That should not happen: please report it."));
    renderSandbox();
  }, out);
  return h("div", { class: "card" }, h("h3", {}, "Break the drill curve"),
    h("p", {}, "Rung 1 is a 40-bit elliptic curve, weak on purpose. Your browser recovers its private key in seconds by ordinary search (baby-step giant-step). A real curve would need a quantum computer; this rung exists only in sandbox registries, so the alarm can be rehearsed for real."),
    h("button", { onclick: (e: Event) => run(e.currentTarget as HTMLButtonElement) }, "Break it in my browser"), out);
}

// ---------------------------------------------------------------- wallet + sandbox
type Sandbox = { owner: Hex; factory?: Hex; vault: Hex; registry: Hex; canaryKey: Hex; pqSeed: Hex };
let account: Hex | undefined;
let provider: EIP1193Provider | undefined;
const ownVault = realVault(() => ({ account, provider }));
// QoreX does not set window.ethereum: it announces itself over EIP-6963 and exposes window.qorex.evm.
const announced: { rdns: string; provider: EIP1193Provider }[] = [];
window.addEventListener("eip6963:announceProvider", (e) => {
  const d = (e as CustomEvent).detail as { info?: { rdns?: string }; provider?: EIP1193Provider };
  if (d?.provider) announced.push({ rdns: d.info?.rdns ?? "", provider: d.provider });
});
window.dispatchEvent(new Event("eip6963:requestProvider"));
function findProvider(): EIP1193Provider | undefined {
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  const w = window as unknown as { ethereum?: EIP1193Provider; qorex?: { evm?: EIP1193Provider } };
  return announced.find((a) => a.rdns === "network.qore.qorex")?.provider ?? w.qorex?.evm ?? announced[0]?.provider ?? w.ethereum;
}
let sandbox: Sandbox | undefined = JSON.parse(localStorage.getItem("tripwire.sandbox") || "null") || undefined;
/** Moves the saved sandbox to an archive, never erasing it: its keys are the only way to its balance. Throws, leaving it in place, if the archive cannot be written. */
function archiveSandbox() {
  const old = localStorage.getItem("tripwire.sandbox");
  if (!old) return;
  let kept: unknown[] = [];
  try { kept = JSON.parse(localStorage.getItem("tripwire.sandbox.archive") || "[]"); } catch { /* start a new archive */ }
  if (!Array.isArray(kept)) kept = [];
  kept.push(old);
  try { localStorage.setItem("tripwire.sandbox.archive", JSON.stringify(kept)); }
  catch { throw new Error("This browser would not store the earlier sandbox's keys, so it was left in place."); }
  localStorage.removeItem("tripwire.sandbox");
}
const log: HTMLElement[] = [];
const walletStatus = liveBox();
const sandboxWalletStatus = liveBox();
const walletBtn = h("button", { class: "ghost", onclick: () => requestConnection(walletStatus) }, "Connect wallet");
const sandboxWalletBtn = h("button", { onclick: () => requestConnection(sandboxWalletStatus) }, "Connect wallet");
const sandboxBox = h("div");
// The navbar's wallet: the same connection as the tools below, shown as a connected-wallet chip.
const navStatus = h("div", { class: "nav-status", role: "status", "aria-live": "polite" });
const navWalletText = h("span", { class: "nav-wallet-addr" }, "Connect", h("span", { class: "nav-wallet-word" }, " wallet"));
const navWallet = h("button", { class: "nav-wallet", type: "button", onclick: () => requestConnection(navStatus) },
  h("span", { class: "nav-net" }, h("span", { class: "nav-dot", "aria-hidden": "true" }), "Diana testnet"), navWalletText);
function setNavWallet(a?: Hex) {
  navWallet.classList.toggle("is-connected", !!a);
  navWalletText.replaceChildren(...(a ? [short(a)] : ["Connect", h("span", { class: "nav-wallet-word" }, " wallet")]));
  navWallet.setAttribute("aria-label", a ? `Wallet ${a} on Diana testnet` : "Connect a wallet on Diana testnet");
  if (a) setTimeout(() => navStatus.replaceChildren(), 4000);
}
const myTreasury = ownTreasury(() => ({ account, provider }), requestConnection);

async function requestConnection(out: HTMLElement) {
  if (walletBtn.getAttribute("aria-disabled") === "true") return;
  sandboxWalletBtn.setAttribute("aria-disabled", "true");
  try { await busy(walletBtn, () => connect(out), out); }
  finally { sandboxWalletBtn.removeAttribute("aria-disabled"); }
}

/** When the wallet switches account or network, drop what was drawn for the old one. */
const watched = new WeakSet<object>();
function watchWallet(p: EIP1193Provider) {
  if (watched.has(p) || typeof p.on !== "function") return;
  watched.add(p);
  const changed = async (next?: Hex) => {
    if (next?.toLowerCase() === account?.toLowerCase()) return;
    account = next;
    walletBtn.textContent = next ? short(next) : "Connect wallet";
    setNavWallet(next);
    if (sandbox && sandbox.owner.toLowerCase() !== next?.toLowerCase()) sandbox = undefined;
    try { await myTreasury.refresh(); } catch { /* redrawn on the next connection */ }
    try { if (next) await ownVault.refresh(); } catch { /* redrawn on the next connection */ }
    renderSandbox();
  };
  p.on("accountsChanged", (accounts: readonly Hex[]) => void changed(accounts[0]));
  p.on("chainChanged", (id: string) => { if (Number(id) !== diana.id) void changed(undefined); });
}

async function connect(out: HTMLElement) {
  setResult(out, result("info", "Waiting for your wallet. Unlock QoreX or your EVM wallet, then approve the connection request there."));
  provider = findProvider();
  if (!provider) throw new Error("No wallet found. Install QoreX or another EVM wallet, then reload.");
  watchWallet(provider);
  const [a] = (await provider.request({ method: "eth_requestAccounts" })) as Hex[];
  if (!a) throw new Error("The wallet returned no account. Unlock it and approve the connection request.");
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: toHex(diana.id) }] });
  } catch {
    await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: toHex(diana.id), chainName: diana.name,
      nativeCurrency: diana.nativeCurrency, rpcUrls: [...diana.rpcUrls.default.http], blockExplorerUrls: [diana.blockExplorers.default.url] }] });
  }
  account = a;
  await ownVault.refresh();
  await myTreasury.refresh();
  walletBtn.textContent = short(a);
  setNavWallet(a);
  setResult(out, result("ok", "Wallet connected on Diana testnet."));
  // A saved sandbox counts only for this account and the factory this page talks to.
  if (sandbox && (sandbox.owner.toLowerCase() !== a.toLowerCase() || sandbox.factory?.toLowerCase() !== addr.factory.toLowerCase())) sandbox = undefined;
  renderSandbox();
}

/** Simulate, then send. A refusal is shown first; "send anyway" records the failed receipt on chain. */
async function act(label: string, to: Hex, data: Hex, opts: { value?: bigint; gas?: bigint; force?: boolean; why?: string } = {}) {
  if (!account || !provider) throw new Error("Connect a wallet first.");
  const why = opts.force ? null : await (async () => {
    try { await pub.call({ to, account, data, value: opts.value }); return null; } catch (e) { return reason(e); }
  })();
  if (why) {
    const again = h("button", { class: "ghost", onclick: () => act(label, to, data, { ...opts, force: true, why }).catch((e) => note("no", label, reason(e))) }, "Send anyway");
    note("no", label, `Refused: ${why}. `, again);
    return undefined;
  }
  const wallet = createWalletClient({ account, chain: diana, transport: custom(provider) });
  const hash = await wallet.sendTransaction({ to, data, value: opts.value, gas: opts.gas ?? 1_500_000n });
  note("info", label, "Sent, waiting for the receipt… ", h("code", {}, short(hash)));
  const rc = await pub.waitForTransactionReceipt({ hash });
  log.shift();
  const native = await nativeHash(hash);
  note(rc.status === "success" ? "ok" : "no", label, rc.status === "success" ? "Accepted on chain. " : `Refused on chain${opts.why ? `: ${opts.why}` : ""}. `,
    native ? link(txUrl(native), "Open in the explorer (Testnet)") : h("code", {}, hash));
  return rc.status === "success" ? rc : undefined;
}
function note(kind: "ok" | "no" | "info", label: string, ...kids: Child[]) {
  log.unshift(result(kind, h("b", {}, `${label}: `), ...kids));
  renderSandbox();
}

async function renderSandbox() {
  if (!account) {
    sandboxBox.replaceChildren(h("div", { class: "card" },
      h("p", {}, "Connect a wallet on the Diana testnet to create a registry and vault of your own and walk every level with real transactions. On QoreChain your account needs a registered post-quantum key and an open EVM window before it can send EVM transactions; the README shows the command-line way."),
      h("ol", { class: "note" },
        h("li", {}, "QoreX starts on mainnet. Open its settings, click the version number 7 times to turn on Developer mode, then choose \"Switch to testnet (diana)\"."),
        h("li", {}, "Add an EVM (Ethereum, coin type 60) account in QoreX; its default account is the native one and cannot send these transactions."),
        h("li", {}, "Get test QOR from the faucet, then open an EVM window of at least 5 QOR and 10 sends. QoreX counts each send's value plus its maximum fee against the window, so the seven steps use about 4 QOR of it while spending about 2."),
        h("li", {}, "QoreX shows each step as an \"unknown contract call\" with a high maximum fee. That is expected: it does not know Tripwire's contracts, and the fee actually paid is far lower.")),
      sandboxWalletBtn, sandboxWalletStatus));
    return;
  }
  const s = sandbox;
  let level = 0, armed = false, left = 0n, bal = 0n;
  if (s) {
    try {
      [level, armed, left, bal] = await Promise.all([read<number>(s.registry, "level"), read<Hex>(s.vault, "pqKeyHash").then((k) => BigInt(k) !== 0n),
        read<bigint>(s.vault, "remainingAllowance"), pub.getBalance({ address: s.vault })]);
    } catch (e) { log.unshift(result("no", reason(e))); }
  }
  const kp = s ? mldsa87.keygen(hexToBytes(s.pqSeed)) : undefined;
  const step = (title: string, sub: string, label: string, on: boolean, done: boolean, f: () => Promise<unknown>) =>
    h("div", { class: `step${done ? " done" : ""}` }, h("div", { class: "t" }, h("b", {}, title), h("small", {}, sub)),
      h("button", { disabled: !on, onclick: (e: Event) => busy(e.currentTarget as HTMLButtonElement, async () => { try { await f(); } catch (err) { note("no", title, reason(err)); } await renderSandbox(); }) }, label));
  const spend = (amount: string) => act(`Ordinary key spends ${amount} QOR`, s!.vault, encodeFunctionData({ abi, functionName: "spend", args: [account!, parseEther(amount)] }));

  sandboxBox.replaceChildren(
    s ? h("div", {}, ladder(level), h("p", { class: "note" }, "Your sandbox vault ", link(addrUrl(s.vault), short(s.vault)), ` holds ${qor(bal)}; the ordinary key may still spend ${qor(left)}. `,
      h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); if (bal > 0n && !confirm(`This sandbox vault still holds ${qor(bal)}. Starting over sets it aside: its keys stay in this browser, but this page will no longer show it. Start over anyway?`)) return; try { archiveSandbox(); } catch (err) { return note("no", "Start over", reason(err)); } sandbox = undefined; renderSandbox(); } }, "Start over"))) : "",
    h("div", { class: "steps" },
      step("1. Create a sandbox", "Deploys a rehearsal registry and an empty vault you own. Cap 0.5 QOR, 0.05 QOR after the drill.", "Create", !s, !!s, async () => {
        const canaryKey = generatePrivateKey(), pqSeed = toHex(crypto.getRandomValues(new Uint8Array(32)));
        const rc = await act("Create sandbox", addr.factory, encodeFunctionData({ abi, functionName: "createSandbox",
          args: [privateKeyToAccount(canaryKey).address, parseEther("0.5"), parseEther("0.05"), 86400n] }), { gas: 4_000_000n });
        if (!rc) return;
        for (const l of rc.logs) {
          try {
            const ev = decodeEventLog({ abi, data: l.data, topics: l.topics });
            if (ev.eventName === "VaultCreated") sandbox = { owner: account!, factory: addr.factory, vault: ev.args.vault, registry: ev.args.registry, canaryKey, pqSeed };
          } catch { /* not ours */ }
        }
        // Only now, with the new vault on chain and still empty, does an earlier saved sandbox move to the archive.
        if (!sandbox) return;
        try { archiveSandbox(); } catch (err) { sandbox = undefined; throw err; }
        localStorage.setItem("tripwire.sandbox", JSON.stringify(sandbox));
      }),
      step("2. Enroll a post-quantum key", "Your browser makes an ML-DSA-87 key; the chain checks you hold it. The vault takes no deposit before this, so 1 QOR goes in with it.", "Enroll", !!s && !armed, armed, async () => {
        const hash = keccak256(kp!.publicKey);
        await act("Enroll ML-DSA-87 key", s!.vault, encodeFunctionData({ abi, functionName: "enroll",
          args: [toHex(kp!.publicKey), toHex(mldsa87.sign(kp!.secretKey, hexToBytes(digests.enroll(s!.vault, hash))))] }), { value: parseEther("1") });
      }),
      step("3. Spend 0.02 QOR with the ordinary key", "Inside the cap at level 0 and at level 1. At level 2 the button stays on so you can watch the vault refuse it.", "Spend 0.02", !!s && armed, false, () => spend("0.02")),
      step("4. Break the drill curve", drillKey ? "Sends the key your browser found. Level 0 → 1." : "Break the curve in the section above first.", "Reveal key", !!s && armed && level === 0 && !!drillKey, level >= 1, () =>
        act("Reveal the drill key", s!.registry, encodeFunctionData({ abi, functionName: "proveDrillBreak", args: [drillKey!] }))),
      step("5. Try 0.1 QOR with the ordinary key", "Goes through at level 0. At level 1 the cap is 0.05 QOR per day, so the vault refuses it (OverCap); at level 2 it refuses any ordinary spend.", "Try 0.1", !!s && armed, false, () => spend("0.1")),
      step("6. Trip the secp256k1 rung", "In a sandbox you hold the rung-2 canary key, so you can rehearse the real alarm. Level 1 → 2.", "Sign with canary", !!s && armed && level === 1, level >= 2, async () => {
        const sg = await sign({ hash: await read<Hex>(s!.registry, "breakProofDigest", [account]), privateKey: s!.canaryKey });
        await act("Canary key signs", s!.registry, encodeFunctionData({ abi, functionName: "proveSecp256k1Break", args: [sg.yParity ? 28 : 27, sg.r, sg.s] }));
      }),
      step("7. Spend 0.3 QOR with the post-quantum key", "Works at every level, above any cap. At level 2 it is the only way out.", "Spend with ML-DSA-87", !!s && armed, false, async () => {
        const [nonce, block] = await Promise.all([read<bigint>(s!.vault, "nonce"), pub.getBlock()]);
        const deadline = block.timestamp + 3600n, amount = parseEther("0.3");
        await act("ML-DSA-87 spends 0.3 QOR", s!.vault, encodeFunctionData({ abi, functionName: "spendPQ",
          args: [account!, amount, deadline, toHex(kp!.publicKey), toHex(mldsa87.sign(kp!.secretKey, hexToBytes(digests.spend(s!.vault, nonce, deadline, account!, amount))))] }));
      })),
    h("div", { class: "log", "aria-live": "polite" }, ...log.slice(0, 8)));
}

// ---------------------------------------------------------------- recorded proof
function proofTable(part: string) {
  return h("div", { class: "tablewrap", tabindex: "0", role: "region", "aria-label": `Recorded transactions: ${part}` }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "What happened"), h("th", {}, "Result"), h("th", {}, "Receipt"))),
    h("tbody", {}, ...proofSteps.filter((s) => s.part === part).map((s) => h("tr", {},
      h("td", {}, s.what),
      h("td", {}, h("span", { class: `pill ${s.status === "success" ? "ok" : "no"}` }, s.status === "success" ? "Accepted" : "Refused"), s.reason ? h("div", { class: "note mono" }, s.reason.split("(")[0]) : null),
      h("td", {}, s.nativeTx ? link(txUrl(s.nativeTx), "Open receipt · select Testnet") : "", h("div", { class: "note mono", title: s.tx }, short(s.tx))))))));
}

function keyReceipts() {
  return h("section", { id: "two-receipts", class: "receipts-section" },
    h("div", { class: "receipt-intro" }, h("p", { class: "kicker" }, "Testnet receipts"),
      sectionHeading("Two payments after the freeze.", "These are recorded transactions, not examples. After a public break proof in one Diana sandbox vault, the everyday key couldn’t send even a small payment. The separate key still could.")),
    h("ul", { class: "payments" }, ...payments.map(p => {
      const s = proofSteps.find(step => step.tx === p.hash)!;
      const title = (accepted: boolean) => `${p.amount} QOR ${accepted ? "sent" : "refused"}`;
      const outcome = s.nativeTx ? link(txUrl(s.nativeTx), title(s.status === "success")) : h("span", {}, title(s.status === "success"));
      const status = h("span", { role: "status" });
      function show(accepted: boolean, source: string) {
        outcome.textContent = title(accepted);
        status.textContent = `EVM status ${accepted ? "1 · accepted" : "0 · refused"} · ${source}`;
      }
      show(s.status === "success", "recorded");
      void pub.getTransactionReceipt({ hash: p.hash }).then(r => show(r.status === "success", "live from Diana")).catch(() => {});
      return h("li", { class: "payment" }, h("div", {}, h("h3", {}, outcome), h("p", {}, p.key)),
        h("div", { class: "payment-block" }, h("p", {}, `Block ${p.block.toLocaleString("en-US")}`), status),
        h("details", {}, h("summary", {}, "Transaction hash"), h("code", {}, p.hash)));
    })),
    h("p", { class: "sub" }, "Select Testnet in the explorer. Its native transaction can say “success” even when the vault refuses a payment. The EVM status is the payment result."));
}

// ---------------------------------------------------------------- buyer loss bound
function qanaryComparison() {
  const rows = [
    ["Chain and verifier", "QoreChain's native pqcVerify precompile; ML-DSA-87, the strongest ML-DSA level.", "Arbitrum One and ApeChain; ML-DSA-44/65 and Falcon-512 with Stylus or Solidity verifier contracts."],
    ["Lowest rung", "A 40-bit drill curve your browser breaks in about a second; sandbox registries only.", "secp160r1 (160-bit)."],
    ["Scope", "One vault for native QOR with one owner key. Smaller on purpose.", "Broader: ERC-7579 account modules, Safe owner module, per-asset caps, passkeys."],
  ];
  return h("section", { class: "comparison-section" }, sectionHeading("How Tripwire differs from Qanary"),
    h("div", { class: "tablewrap", tabindex: "0", role: "region", "aria-label": "Tripwire and Qanary comparison" }, h("table", {},
      h("thead", {}, h("tr", {}, ...["", "Tripwire", "Qanary"].map((s) => h("th", {}, s)))),
      h("tbody", {}, ...rows.map((row) => h("tr", {}, ...row.map((s) => h("td", {}, s))))))),
    h("p", { class: "note" }, "What is new here is the chain's own verifier at ML-DSA-87, and an alarm anyone can rehearse end to end with real transactions in a sandbox where they hold the rung-2 key. ", link("https://github.com/RaYYeR220/qanary#readme", "Qanary"), " did the canary-vault idea first."));
}

// ---------------------------------------------------------------- page

const ownVaultHeading = ownVault.element.querySelector(":scope > h2")!;
ownVault.element.prepend(h("div", { class: "section-heading" }, ownVaultHeading));

const receiptHistory = h("details", { class: "proof-details" },
  h("summary", {}, `The first vault and the alarm ladder: ${proofSteps.length} receipts`),
  keyReceipts(),
  h("p", { class: "sub" }, `${proofSteps.length} recorded transactions on Diana. Refusals are real failed receipts, not screenshots. The explorer opens on Mainnet: click Testnet at its top once and the receipts load. The hash under each link is the EVM hash, for cast receipt or any RPC.`),
  h("h3", {}, "The vault"), proofTable("A"), h("h3", { style: "margin-top:22px" }, "The ladder, in a sandbox"), proofTable("B"));

const canaryNotes = h("section", { class: "claims-section" }, sectionHeading("What the canary can tell you"),
      h("div", { class: "grid" },
        h("div", { class: "card" }, h("h3", {}, "It needs public proof"), h("p", {}, "A valid canary proof changes the registry level. Losing an individual treasury key does not. Tripwire does not monitor wallets or send theft alerts.")),
        h("div", { class: "card" }, h("h3", {}, "The keys have public origins"), h("p", {}, "The canonical canary public keys are derived from published phrases, not chosen by an operator. The registry can verify that derivation on chain.")),
        h("div", { class: "card" }, h("h3", {}, "Any contract can read it"), h("p", {}, "The registry exposes one function, level(). The example bridge pauses operator releases at level 2 while depositors can still withdraw. ", link(addrUrl(addr.bridge), "See it"), "."))));

const tools = h("details", { class: "proof-details", id: "tools" },
    h("summary", {}, "Try the first vault and the alarm yourself (testnet tools)"),
    h("p", { class: "sub" }, "Tripwire started as a single-owner vault for QOR. It is still live, and its sandbox lets you trip every alarm level with your own wallet."),
    pageIndex(), h("div", { class: "tools-wallet" }, walletBtn, walletStatus),
    h("section", { id: "vault", class: "vault-section" },
      sectionHeading("Live vault balance and allowance", "The Diana registry skips the drill level. It freezes everyday spending only after a valid secp256k1 canary proof."), statusBox),
    h("section", { id: "try", class: "demo-section" },
      sectionHeading("Read-only tests", "Check a payment, try a signature, or run the browser drill. None of these tests sends a transaction."),
      h("div", { class: "grid" }, tryClassical(), tryForge(), tryDrill())),
    ownVault.element,
    h("section", { id: "sandbox", class: "sandbox-section" },
      sectionHeading("Test the freeze in a sandbox", "A sandbox has its own registry and vault. Its rehearsal key lets you freeze everyday spending without affecting any other vault."), sandboxBox),
    h("details", { class: "technical-notes" }, h("summary", {}, "Technical notes and comparison"),
      qanaryComparison(), canaryNotes));

const robProofs = Object.values((robRecord as { proofs?: Record<string, { status: string; hash?: string; reason?: string }> }).proofs ?? {}).filter((p) => p.hash).length;
const contracts: [string, string][] = [
  ["TripwireTreasury (the team treasury)", "0x8526b5e38e2118a62bbaeb49043c4357f7845c4a"],
  ["TripwireTreasuryFactory", "0xadd0cbe91e1b1f866fa8e476ec53da9325b657c0"],
  ["Attack demo treasury", robRecord.treasury],
  ["CanaryRegistry (the tripwire)", addr.registry],
  ["TripwireVault (first version)", addr.vault],
  ["CanaryPausedBridge (example reader)", addr.bridge],
];
function proofSection() {
  const check = (title: string, text: string, ...more: Child[]) => h("div", { class: "card" }, h("h3", {}, title), h("p", {}, text), ...more);
  return h("section", { id: "proof", class: "proof-hub" },
    sectionHeading("Check every claim", "For judges and developers. Every claim on this page is a transaction on QoreChain’s Diana testnet, a test or open code. Here’s where to find each one."),
    h("div", { class: "grid proof-grid" },
      check("126 automated tests", "Unit, fuzz and invariant tests in Foundry, including three suites that replay an outside reviewer’s attacks on the treasury.", link(`${REPO}/tree/main/test`, "Read the tests")),
      check(`${treasuryReceiptCount + proofSteps.length + robProofs} recorded receipts`, "Accepted and refused transactions for every rule on this page, each with an explorer link. Plus the live count from the attack demo.", h("a", { href: "#receipts" }, "See the receipts")),
      check("QoreChain features it uses", "ML-DSA-87 checked by the pqcVerify precompile inside the contract, post-quantum key registration, hybrid ML-DSA-87 transactions, EVM windows scoped to one contract, the QoreX wallet, and @qorechain/sdk, /evm and /pqc.", link(`${REPO}#readme`, "Read the README")),
      check("Security review", "A review of every contract and independent attack reviews, with a test for each finding. QoreChain’s two-stage QCAI audit reports go in docs/audit. No human auditor has reviewed it.", link(`${REPO}/blob/main/docs/AUDIT.md`, "Read the review"))),
    h("div", { id: "receipts", class: "receipts-shelf" }, treasuryReceipts(docsHome), receiptHistory, tools),
    h("h3", { class: "contracts-title" }, "Contracts on Diana (EVM chain 9800)"),
    h("div", { class: "tablewrap", tabindex: "0", role: "region", "aria-label": "Contract addresses" }, h("table", {},
      h("tbody", {}, ...contracts.map(([name, a]) => h("tr", {}, h("th", { scope: "row" }, name), h("td", {}, link(addrUrl(a), a))))))),
    h("p", { class: "note" }, "In the explorer, choose Testnet at the top. ", link(REPO, "Source code"), " · ", h("a", { href: docsHome }, "Docs")));
}

function siteHeader() {
  const links = h("nav", { id: "site-nav", class: "top-links", "aria-label": "Site navigation" },
    h("a", { href: "#how" }, "How it works"),
    h("a", { href: "#rob", class: "nav-primary" }, "Try the attack"),
    h("a", { href: "#treasury" }, "Create a treasury"),
    h("a", { href: "#proof" }, "Proof"));
  const header = h("header", { class: "top" });
  const menu = h("button", { class: "nav-menu", type: "button", "aria-expanded": "false", "aria-controls": "site-nav", onclick: () => {
    const open = header.classList.toggle("menu-open"); menu.setAttribute("aria-expanded", String(open)); menu.textContent = open ? "Close" : "Menu";
  } }, "Menu");
  links.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("a")) { header.classList.remove("menu-open"); menu.setAttribute("aria-expanded", "false"); menu.textContent = "Menu"; } });
  header.append(
    h("a", { class: "brand", href: "#", "aria-label": "Tripwire home" }, h("img", { src: "./icon.svg", alt: "" }), "Tripwire"),
    links, h("div", { class: "nav-end" }, navWallet, menu), navStatus);
  return header;
}

document.getElementById("app")!.append(
  h("a", { class: "skip-link", href: "#main" }, "Skip to content"),
  siteHeader(),
  h("main", { id: "main" },
    introduction(), h("div", { class: "page-content" },
    howItWorks(),
    robDemoSection(),
    worstCase(),
    treasurySection(myTreasury.element),
    proofSection(),
    limits(REPO))),
  h("footer", {},
    h("p", {}, "Tripwire · QoreChain Diana testnet · testnet only"),
    h("div", {}, link(REPO, "Source code"), h("a", { href: docsHome }, "Docs"))));

function revealLinkedSection() {
  const target = document.getElementById(location.hash.slice(1));
  if (!target) return;
  let closed = target.closest<HTMLDetailsElement>("details:not([open])");
  if (!closed) return;
  while (closed) {
    closed.open = true;
    closed = closed.parentElement?.closest<HTMLDetailsElement>("details:not([open])") ?? null;
  }
  target.scrollIntoView();
}
window.addEventListener("hashchange", revealLinkedSection);
revealLinkedSection();

refreshStatus();
renderSandbox();
setInterval(refreshStatus, 20_000);
