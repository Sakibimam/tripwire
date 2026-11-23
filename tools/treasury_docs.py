#!/usr/bin/env python3
"""Add the treasury pages to the docs site under web/public/docs.

The docs pages are static HTML. This script writes four pages about TripwireTreasury, its
factory, the watcher and the recorded receipts, and adds them to the navigation and search
index of every page. It takes its page frame from an existing page and can be run again:
    python3 tools/treasury_docs.py
"""
import html, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "web/public/docs"
dep = json.loads((ROOT / "deployments/treasury.json").read_text())
prod = json.loads((ROOT / "deployments/treasury-proof.json").read_text())
reh = json.loads((ROOT / "deployments/treasury-rehearsal.json").read_text())
fac = json.loads((ROOT / "deployments/treasury-factory.json").read_text())
EXPLORER = dep["explorer"]
e = html.escape

GROUP = ('<div class="nav-group"><p>Treasury</p><a href="{b}treasury.html" {t}>The treasury</a>'
         '<a href="{b}watcher.html" {w}>Watcher &amp; guardian</a>'
         '<a href="{b}reference/treasury.html" {r}>TripwireTreasury &amp; factory</a>'
         '<a href="{b}treasury-proof.html" {p}>Treasury proof ledger</a></div>')
MARK = '<div class="nav-group"><p>Contract reference</p>'


def nav_group(base, current=""):
    cur = lambda k: 'aria-current="page"' if k == current else ""
    return GROUP.format(b=base, t=cur("t"), w=cur("w"), r=cur("r"), p=cur("p"))


def strip_group(s):
    return re.sub(r'<div class="nav-group"><p>Treasury</p>.*?</div>', "", s, flags=re.S)


def addr(a):
    return f'<a href="{EXPLORER}/address/{a}"><code>{a}</code></a>'


def table(head, rows):
    label = e(", ".join(head)) + " table"
    return ('<div class="table-wrap" tabindex="0" role="region" aria-label="' + label + '"><table><thead><tr>'
            + "".join(f'<th scope="col">{e(x)}</th>' for x in head) + "</tr></thead><tbody>"
            + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows) + "</tbody></table></div>")


def section(id_, title, body):
    return f'<section><h2 id="{id_}">{e(title)}</h2>{body}</section>'


def callout(text, title="Technical note"):
    return f'<aside class="callout "><strong>{e(title)}</strong><p>{text}</p></aside>'


def api(name, sig, caller, behavior, reverts, badge="STATE CHANGE"):
    return (f'<div class="api"><h3 id="{name.lower()}">{name} <span class="badge">{badge}</span></h3><pre><code>{e(sig)}</code></pre>'
            f"<dl><dt>Caller</dt><dd>{caller}</dd><dt>Behavior</dt><dd>{behavior}</dd><dt>Reverts</dt><dd>{reverts}</dd></dl></div>")


def ledger(steps):
    rows = []
    for i, s in enumerate(steps, 1):
        result = "Accepted" if s["status"] == "success" else f'<strong>Refused</strong> <code>{e(s.get("reason", "").split("(")[0])}</code>'
        rows.append([str(i), e(s["what"]), result,
                     f'<a href="{EXPLORER}/tx/{s["nativeTx"]}">Explorer record</a><code class="hash">{s["tx"]}</code>'])
    return table(["#", "What happened", "Result", "Receipt"], rows)


count = lambda steps, st: sum(1 for s in steps if s["status"] == st)
T = dep["TripwireTreasury"]["address"]

PAGES = [
    dict(key="t", url="treasury.html", group="Treasury", title="The treasury",
         desc="A second contract for a team's funds: tokens, contract calls, shared approval and a freeze.",
         source="src/TripwireTreasury.sol",
         sections=[
             ("why", "Why a second contract", "<p>TripwireVault holds native QOR for one owner with one post-quantum key, and its limit never changes. That is enough to show the idea and too little for a team that holds other people's money. TripwireTreasury keeps the same rule, an everyday key bounded by a limit and a post-quantum key for everything else, and adds what a treasury needs. The vault, its deployment and its receipts are unchanged; the treasury is a separate contract with its own record.</p>"
              + table(["", "TripwireVault", "TripwireTreasury"], [
                  ["Assets", "Native QOR", "Native QOR and ERC-20 tokens"],
                  ["Everyday-key limit", "One, fixed at creation", "One per asset, changed with a post-quantum signature"],
                  ["Calls to other contracts", "None", "Any target and calldata, with a post-quantum signature"],
                  ["Post-quantum keys", "One, replaced by rotation", "Several, with M of N required (M at most 16)"],
                  ["Stopping the everyday key", "Only a public break proof", "Also a freeze by the owner or a guardian"],
                  ["When the post-quantum key is bound", "After creation, by the owner", "At creation, in the constructor"],
              ])),
             ("assets", "A limit for each asset", "<p>The everyday key calls <code>spend(token, to, amount)</code>, where the zero address means native QOR. Each asset has its own limit per period and its own running total. A token with no limit set has a limit of zero, so the everyday key cannot move it at all until the post-quantum keys set one with <code>setCapPQ</code>. The period itself is fixed at creation.</p><p>Tokens that take a fee on transfer are counted at the amount sent, not the amount received.</p>"),
             ("pq", "What needs the post-quantum keys", "<p>Every action below takes an authorisation: a deadline at most seven days ahead, and ML-DSA-87 public keys with one signature each over a digest that names the chain, the treasury, the action, its exact arguments and the treasury's current nonce. The chain's <code>pqcVerify</code> precompile checks each signature. Anyone may submit the transaction; the signatures are the authority.</p>"
              + table(["Action", "Function"], [
                  ["Pay any amount of any asset", "<code>spendPQ</code>"],
                  ["Call another contract (approve, stake, swap, vote)", "<code>executePQ</code>"],
                  ["Set an asset's limits", "<code>setCapPQ</code>"],
                  ["Lift a freeze", "<code>unfreezePQ</code>"],
                  ["Name or remove the guardian", "<code>setGuardianPQ</code>"],
                  ["Replace the owner", "<code>setOwnerPQ</code>"],
                  ["Add or remove a post-quantum key, set how many must sign", "<code>addKeyPQ</code>, <code>removeKeyPQ</code>, <code>setThresholdPQ</code>"],
                  ["Void a signed authorisation that has not been used", "<code>cancelPQ</code>"],
              ]) + "<p>One nonce is shared by all of them, so a used or cancelled authorisation can never be submitted again, and an authorisation signed for one treasury means nothing to another. <code>executePQ</code> refuses the treasury itself as a target, so its own settings change only through the functions written for them.</p>"),
             ("shared", "Shared approval and a backup key", "<p>The treasury starts with one key and a threshold of one. More keys are added with <code>addKeyPQ</code>; each new key signs to prove its holder has it. <code>setThresholdPQ</code> sets how many enrolled keys must sign together, from one up to the number enrolled and never more than 16, which keeps the signature checks inside one transaction. Signers are passed in ascending order of key hash, so one key cannot be counted twice.</p><p>A second key with the threshold left at one is a backup: either key can act alone, and the backup can remove a lost first key. The last remaining key cannot be removed, and a removal that would leave fewer keys than the threshold is refused.</p>"),
             ("freeze", "Freeze", "<p><code>freeze()</code> stops the everyday key at once, without waiting for any public proof. The owner can call it, and so can a guardian: one account the post-quantum keys name for that purpose. The guardian cannot spend, cannot lift the freeze and cannot change anything else. Only <code>unfreezePQ</code> lifts it, and every post-quantum action keeps working while frozen.</p>"
              + callout("A thief who holds the everyday key can also freeze, and so can a guardian gone wrong, again after every unfreeze. The remedy is to replace the owner or the guardian with a post-quantum signature first, then unfreeze.", "Known behavior")),
             ("creation", "Creation binds the key and the settings", "<p>The first ML-DSA-87 key is bound in the constructor. There is no moment at which the treasury exists without it, so tokens that arrive early are never guarded by the everyday key alone. The key signs a creation digest that covers the chain, the registry, the owner, both limits, the period, the rehearsal flag and the key itself. A copy of that signature cannot be used to create a look-alike treasury with a different registry or looser limits.</p>"),
             ("levels", "Alarm levels: production and rehearsal", "<p>The treasury reads the alarm level from its registry, like the vault. At level 2 the everyday key is stopped. Level 1 is the drill rung, which anyone can trip for free on a registry that has one, so a treasury reads it as level 0 unless it was created with <code>rehearsal = true</code>. A production treasury therefore never has its limits cut by a drill, whatever registry it points at. If the registry cannot be read, the level is taken as 2.</p>"),
             ("app", "Using it from the web app", "<p>The <a href=\"/#treasury\">treasury section of the web app</a> creates a production treasury through the factory and operates it from a wallet on Diana. Every action is simulated first, so a refusal costs nothing, and each accepted action links to its receipt.</p>"
              + table(["From the page", "How"], [
                  ["QOR and any ERC-20 token", "Enter the token's address. The page shows the balance and that token's everyday limit, sets the limit, and pays with the everyday key or the post-quantum keys. Every token is shown with its address, and before the wallet opens the page states the exact base units and the token contract."],
                  ["Calls to other contracts", "Name the contract, the function and its arguments, or paste the calldata. The post-quantum keys sign that exact call. The page first checks that the call would succeed."],
                  ["More post-quantum keys", "Make a new key (its own backup file downloads), load that file back into the page, and only then enroll it: a download that was never saved cannot leave a key on the treasury. Set how many must sign, remove a key. The page refuses to remove a key, or raise the number that must sign, unless enough of the remaining keys have had their files read back."],
                  ["A lost key", "Open the treasury with a key that is still enrolled, remove the lost one, add a replacement."],
                  ["A lost or stolen everyday key", "Connect any wallet, load the backup files and replace the owner. Everyday payments and deposits are switched off while the connected account is not the owner."],
                  ["Freeze, guardian, deposit", "As before, for QOR."],
              ])
              + "<p>Limits of the page, stated plainly:</p><ul><li>It signs only with keys whose backup files are loaded into the one browser. Co-signers on separate machines need the scripts in the repository.</li><li>A call to another contract can move everything the treasury holds. The page checks that the call would succeed, not what it does.</li><li>It does not cancel a signed approval that has not been used. That is in the contract and in the receipts.</li><li>It reads a token's name, decimals and balance from the token contract and does not vet that contract. A token that does not report its decimals can be seen but not paid, limited or deposited from the page.</li><li>A deposit is sent only if the connected account is the owner at that moment, and a drawing of the page made for one account is discarded when the wallet switches to another.</li><li>If the wallet changes account or network while an action is being prepared or signed, the action is cancelled and nothing is sent. The treasury stays open with its loaded keys, redrawn for the new account.</li><li>While an action runs the form is locked. Before the wallet opens for a call to another contract, the page shows the contract, the function and arguments, the QOR sent and the full calldata, and says so in words when the call is a token approval, including an unlimited one.</li><li>The token and the staking contract offered for trying this out are stand-ins: anyone can mint the token and the staking contract only records a balance. Neither is a real Diana asset or protocol.</li><li>If the keys you still hold are fewer than the number that must sign, the page cannot help and neither can anyone else.</li><li>A backup file someone else gives you opens a treasury whose post-quantum keys they also hold. The page says so when the treasury was created by another account.</li></ul><p>The actions above were each sent from the page on Diana; <code>docs/TREASURY_APP_RUN.md</code> lists the transactions.</p>"),
             ("limits", "What it does not do", "<ul><li>If every post-quantum key is lost, nothing above the limits can ever move and no setting can change. There is no delayed recovery path.</li><li>The period cannot change after creation.</li><li>The freeze and the limits bound the everyday key. They do not detect theft; the watcher does that, and only while someone runs it.</li><li>The contract has had an independent attack review during development and no formal audit. It is deployed on a testnet only.</li></ul>"),
         ]),
    dict(key="w", url="watcher.html", group="Treasury", title="Watcher & guardian",
         desc="A script that reads a treasury's events, raises alerts and can freeze as the guardian.",
         source="scripts/watch.ts",
         sections=[
             ("what", "What it is", "<p>The contracts emit an event for every payment and every change of control, but an event nobody reads protects nothing. <code>scripts/watch.ts</code> polls Diana for the events of one or more vaults or treasuries and of their registries, and prints one line per event with a severity, the contract, the block and a link.</p>" + callout("It is a script, not a hosted service. It runs either on a machine someone keeps up, or on a schedule as a GitHub Action (below). While neither is running, nothing is watching.", "Operational limit")),
             ("alerts", "What it reports", table(["Event", "Severity"], [
                 ["Everyday-key payment to an address on the expected list, or with no list set", "Warning"],
                 ["Everyday-key payment to an address not on the expected list", "Urgent"],
                 ["Alarm level raised on the registry", "Urgent"],
                 ["Post-quantum payment, cancelled authorisation", "Info"],
                 ["Contract call, limit change, freeze, unfreeze, owner, guardian, key or threshold change", "Warning"],
             ])),
             ("scheduled", "Running it on a schedule", "<p><code>.github/workflows/watch.yml</code> runs the watcher every 30 minutes as a GitHub Action. It reads the treasuries named in the repository variable <code>WATCH_TREASURIES</code>, and sends the alerts it finds to Telegram when the secret <code>TELEGRAM_BOT_TOKEN</code> and the variable <code>TELEGRAM_CHAT_ID</code> are set, and to the webhook in the secret <code>ALERT_WEBHOOK_URL</code> if one is set. It opens a GitHub issue only if the variable <code>WATCH_GITHUB_ISSUES</code> is 1. With no destination the run fails rather than drop an alert. It does nothing until <code>WATCH_TREASURIES</code> is set.</p><ul><li>Alerts only. The job holds no key, so it cannot freeze. An automatic freeze needs a guardian account whose EVM window is kept open, which means a machine holding that account's post-quantum key.</li><li>An alert can trail its event by the 30 minutes between runs, and GitHub starts scheduled jobs late when it is busy.</li><li>If a destination refuses an alert the run fails and the same blocks are read again next time, so an alert can arrive twice but is not skipped.</li><li>GitHub stops scheduled jobs in a repository with no activity for 60 days, and scheduled runs in a private repository use its Actions minutes.</li></ul>"
              + callout("Proved outside the Action, with the same command it runs: a real 0.01 QOR everyday-key payment on Diana was read on the next pass and delivered as a GitHub issue; and with a destination that refused, the run failed and the position did not move. The Telegram sender was run on the same real payment against a stand-in for Telegram's server: the message arrived, a refusal failed the run without moving the position, and the bot token did not appear in the output. The workflow file itself has not run on GitHub yet, and no real Telegram chat, Slack or Discord webhook has received an alert.", "What has been shown")),
             ("config", "Settings", "<pre><code>npx tsx scripts/watch.ts &lt;treasury&gt; [&lt;treasury&gt; ...]</code></pre>" + table(["Environment variable", "Meaning"], [
                 ["<code>WATCH_FROM_BLOCK</code>", "First block to read. Defaults to the current block; set it to replay history."],
                 ["<code>WATCH_ONCE=1</code>", "Read up to the current block, then exit."],
                 ["<code>WATCH_INTERVAL_MS</code>", "Poll interval, 5000 by default."],
                 ["<code>WATCH_KNOWN_TO</code>", "Comma-separated recipients the treasury expects."],
                 ["<code>WATCH_STATE_FILE</code>", "A file holding the next block to read, so a scheduled run resumes where the last one stopped. It moves forward only after every alert up to that block was delivered."],
                 ["<code>ALERT_WEBHOOK_URL</code>", "Each alert is also posted there as JSON: a <code>text</code> field for Slack and most others, <code>content</code> for a Discord webhook."],
                 ["<code>TELEGRAM_BOT_TOKEN</code>, <code>TELEGRAM_CHAT_ID</code>", "The alerts of each pass are also sent as one Telegram message from that bot to that chat. The recipient must have sent the bot <code>/start</code> first."],
                 ["<code>WATCH_REQUIRE_DELIVERY=1</code>", "Fail instead of only printing when no destination is configured."],
                 ["<code>ALERT_GITHUB_REPO</code>, <code>GITHUB_TOKEN</code>", "The alerts of each pass are also opened as one GitHub issue in that repository, which GitHub emails to its watchers."],
                 ["<code>WATCH_GUARDIAN_KEY</code>", "Key of the guardian account. On an urgent alert the watcher calls <code>freeze()</code> if that account is the treasury's guardian."],
             ])),
             ("guardian", "Freezing as the guardian", "<p>The guardian is an ordinary account named by the post-quantum keys with <code>setGuardianPQ</code>. On QoreChain it needs its own registered post-quantum key and an open EVM window before it can send anything, like every account. Its key sits on the machine that runs the watcher, which is acceptable because the most it can do is freeze: the cost of a stolen guardian key is one post-quantum signature to replace it and another to unfreeze.</p><p>This was run on Diana: the everyday key paid an address that was not on the list, the watcher raised the alert and sent <code>freeze()</code> itself, and the next everyday-key payment was refused. See the <a href=\"treasury-proof.html#rehearsal\">rehearsal receipts</a>.</p>"),
         ]),
    dict(key="r", url="reference/treasury.html", group="Contract reference", title="TripwireTreasury & factory",
         desc="Functions, events and errors of the treasury and the factory that creates it.",
         source="src/TripwireTreasury.sol",
         sections=[
             ("types", "Authorisation", "<pre><code>struct PqAuth { uint256 deadline; bytes[] pubkeys; bytes[] sigs; }</code></pre><p>Used by every function ending in PQ. Refused with <code>Expired</code> after the deadline, <code>DeadlineTooFar</code> if it is more than 7 days ahead, <code>TooFewSignatures</code> if fewer keys than the threshold are given or the lists differ in length, <code>KeysNotAscending</code> if key hashes are not strictly ascending, <code>WrongPqKey</code> for a key that is not enrolled, and <code>BadPqSignature</code> if <code>pqcVerify</code> does not return true. Each accepted authorisation uses up the nonce.</p>"),
             ("constructor", "Constructor", "<pre><code>constructor(ITripwire registry_, address owner_, uint128 capNormal_, uint128 capDrill_, uint256 period_, bool rehearsal_, bytes pqPubkey, bytes possessionSig) payable</code></pre><p>Sets the registry, owner, native limits, period and rehearsal flag, and enrolls the first ML-DSA-87 key after checking its signature over <code>createDigest</code> of those same settings. Any value sent is the first deposit.</p>"),
             ("spending", "Spending and calls",
              api("spend", "function spend(address token, address to, uint256 amount) external", "Owner", "Pays native QOR (token is the zero address) or an ERC-20 inside that asset's limit for the current period and alarm level. Emits Spent.", "NotOwner, ZeroAddress, ZeroAmount, OwnerKeyFrozen, OverCap, TransferFailed, Reentrancy.")
              + api("spendPQ", "function spendPQ(address token, address to, uint256 amount, PqAuth auth) external", "Anyone, with the signatures", "Pays any amount of any asset, at any alarm level and while frozen. Emits Spent.", "ZeroAddress, ZeroAmount, the authorisation errors, TransferFailed, Reentrancy.")
              + api("executePQ", "function executePQ(address target, uint256 value, bytes data, PqAuth auth) external returns (bytes ret)", "Anyone, with the signatures", "Calls target with value and data from the treasury. The signatures cover the exact target, value and data. Emits Executed.", "ZeroAddress, SelfCall, the authorisation errors, CallFailed, Reentrancy.")),
             ("control", "Control",
              api("freeze", "function freeze() external", "Owner or guardian", "Stops the everyday key. Emits Frozen.", "NotOwnerOrGuardian.")
              + api("unfreezePQ", "function unfreezePQ(PqAuth auth) external", "Anyone, with the signatures", "Lifts a freeze. Emits Unfrozen.", "The authorisation errors.")
              + api("setGuardianPQ", "function setGuardianPQ(address newGuardian, PqAuth auth) external", "Anyone, with the signatures", "Names the guardian, or removes it with the zero address. Emits GuardianChanged.", "The authorisation errors.")
              + api("setCapPQ", "function setCapPQ(address token, uint128 capNormal, uint128 capDrill, PqAuth auth) external", "Anyone, with the signatures", "Sets one asset's limits at level 0 and level 1. Emits CapSet.", "BadConfig if capDrill exceeds capNormal, the authorisation errors.")
              + api("setOwnerPQ", "function setOwnerPQ(address newOwner, PqAuth auth) external", "Anyone, with the signatures", "Replaces the owner. Emits OwnerChanged.", "ZeroAddress, the authorisation errors.")
              + api("cancelPQ", "function cancelPQ(PqAuth auth) external", "Anyone, with the signatures", "Uses up the current nonce, voiding every authorisation signed for it. Emits AuthorisationCancelled.", "The authorisation errors.")),
             ("keys", "Keys and threshold",
              api("addKeyPQ", "function addKeyPQ(bytes newPqPubkey, bytes newKeyPossessionSig, PqAuth auth) external", "Anyone, with the signatures", "Enrolls another ML-DSA-87 key, which must sign enrollDigest. The threshold does not change. Emits PqKeyAdded.", "KeyAlreadyEnrolled, BadPqSignature, the authorisation errors.")
              + api("removeKeyPQ", "function removeKeyPQ(bytes32 pqKeyHash, PqAuth auth) external", "Anyone, with the signatures", "Removes an enrolled key. Emits PqKeyRemoved.", "WrongPqKey, BadThreshold if fewer keys than the threshold would remain, the authorisation errors.")
              + api("setThresholdPQ", "function setThresholdPQ(uint256 threshold_, PqAuth auth) external", "Anyone, with the signatures", "Sets how many enrolled keys must sign. Emits ThresholdChanged.", "BadThreshold unless between 1 and keyCount and at most MAX_THRESHOLD (16), the authorisation errors.")),
             ("views", "Views", table(["Getter", "Returns"], [
                 ["<code>level()</code>", "0, 1 or 2. Level 1 only in a rehearsal; 2 if the registry cannot be read."],
                 ["<code>currentCap(token)</code>, <code>remainingAllowance(token)</code>", "The everyday key's limit and what is left of it now; zero while frozen."],
                 ["<code>caps(token)</code>, <code>windows(token)</code>", "The stored limits and the running total for one asset."],
                 ["<code>owner</code>, <code>guardian</code>, <code>frozen</code>, <code>rehearsal</code>, <code>period</code>, <code>registry</code>", "Current settings."],
                 ["<code>isPqKey(hash)</code>, <code>keyCount</code>, <code>threshold</code>, <code>nonce</code>", "Post-quantum keys and the shared nonce."],
                 ["<code>createDigest</code>, <code>spendDigest</code>, <code>executeDigest</code>, <code>setCapDigest</code>, <code>unfreezeDigest</code>, <code>setGuardianDigest</code>, <code>setOwnerDigest</code>, <code>cancelDigest</code>, <code>addKeyDigest</code>, <code>removeKeyDigest</code>, <code>setThresholdDigest</code>, <code>enrollDigest</code>", "What the post-quantum keys sign for each action."],
             ])),
             ("events", "Events", "<pre><code>event Deposited(address indexed from, uint256 amount);\nevent PqKeyEnrolled(bytes32 indexed pqKeyHash);\nevent PqKeyAdded(bytes32 indexed pqKeyHash, uint256 nonce);\nevent PqKeyRemoved(bytes32 indexed pqKeyHash, uint256 nonce);\nevent ThresholdChanged(uint256 threshold, uint256 nonce);\nevent OwnerChanged(address indexed oldOwner, address indexed newOwner, uint256 nonce);\nevent AuthorisationCancelled(uint256 nonce);\nevent Frozen(address indexed by);\nevent Unfrozen(uint256 nonce);\nevent GuardianChanged(address indexed oldGuardian, address indexed newGuardian, uint256 nonce);\nevent CapSet(address indexed token, uint256 capNormal, uint256 capDrill, uint256 nonce);\nevent Spent(address indexed token, address indexed to, uint256 amount, uint8 level, bool postQuantum, uint256 nonce);\nevent Executed(address indexed target, uint256 value, bytes32 dataHash, uint256 nonce);</code></pre>"),
             ("factory", "TripwireTreasuryFactory", "<p>Source: <code>src/TripwireTreasuryFactory.sol</code>. The factory holds nothing and has no authority over what it creates. It is deployed with one canonical registry address, readable as <code>canonicalRegistry</code>. A production treasury is accepted only on exactly that address, and a rehearsal only on a registry made by <code>createRehearsalRegistry</code> (<code>isRehearsalRegistry</code>). The constructor calls the registry's <code>isCanonical()</code> once, as a check when the factory is deployed. <code>createTreasury</code> never asks the registry anything: it compares addresses, so a registry that claims to be canonical is refused. A <code>TreasuryCreated</code> event is evidence of a genuine treasury only when this factory emitted it; the web app accepts a treasury on that basis alone, not on what the treasury contract says about itself. The original TripwireFactory is unchanged and still creates vaults only.</p>"
              + api("createTreasury", "function createTreasury(ITripwire registry, uint128 capNormal, uint128 capDrill, uint256 period, bool rehearsal, bytes pqPubkey, bytes possessionSig) external payable returns (TripwireTreasury treasury)", "Anyone", "Creates a treasury owned by the caller and forwards any value as its first deposit. The treasury checks the key's signature over every setting, so the factory cannot create one the key did not sign for. Emits TreasuryCreated.", "WrongRegistry when the registry is not the one allowed for that kind of treasury. Propagates the treasury constructor's errors, including BadPqSignature.")
              + api("createRehearsalRegistry", "function createRehearsalRegistry(address rehearsalCanary) external returns (CanaryRegistry registry)", "Anyone", "Creates a registry with a drill rung whose level-2 key the caller chooses, for rehearsing the alarm levels. Emits RehearsalRegistryCreated.", "Propagates ZeroCanary from the registry.")),
         ]),
    dict(key="p", url="treasury-proof.html", group="Evidence & safety", title="Treasury proof ledger",
         desc="Recorded Diana addresses and receipts for the treasury, its factory, a guardian freeze and the alarm levels.",
         source="deployments/treasury-proof.json, deployments/treasury-rehearsal.json",
         sections=[
             ("addresses", "Addresses", callout("Historical evidence, not a live status dashboard. Select Testnet in the explorer. Refusals are real failed receipts. The token and staking contracts are test stand-ins deployed for this record, not real Diana assets.")
              + table(["Contract", "Address"], [
                  ["TripwireTreasury (follows the canonical registry)", addr(T)],
                  ["Registry it follows", addr(dep["registry"])],
                  ["Test token", addr(dep["TestToken"]["address"])],
                  ["Test staking contract", addr(dep["TestStaking"]["address"])],
                  ["TripwireTreasuryFactory (current)", addr(fac["TripwireTreasuryFactory"]["address"])],
                  ["First factory, superseded. It has no registry check: do not use it or trust its events. Recorded here only because the rehearsal below was made with it", "<code>" + reh["TripwireTreasuryFactory"]["address"] + "</code>"],
                  ["Rehearsal registry (has a drill rung)", addr(reh["registry"])],
                  ["Rehearsal treasury", addr(reh["treasury"])],
                  ["Production treasury on the rehearsal registry", addr(reh["productionTreasury"])],
                  ["Guardian account", addr(reh["guardian"])],
              ])),
             ("production", "The treasury on the canonical registry", f'<p>{len(prod["steps"])} transactions, {count(prod["steps"], "success")} accepted and {count(prod["steps"], "refused")} refused, generated by <code>scripts/treasury-proof.ts</code> on {prod["generatedAt"]}.</p>' + ledger(prod["steps"])),
             ("rehearsal", "A guardian freeze and the alarm levels", f'<p>{len(reh["steps"])} transactions, {count(reh["steps"], "success")} accepted and {count(reh["steps"], "refused")} refused, generated by <code>scripts/treasury-rehearsal.ts</code> on {reh["generatedAt"]}. The alarm levels cannot be shown on the treasury above, because its registry moves only on a public break of secp256k1. These use a registry and treasury made through the factory for rehearsal, where the script holds the level-2 key.</p>' + ledger(reh["steps"])),
             ("factory", "What the current factory accepts and refuses", f'<p>{len(fac["steps"])} transactions, {count(fac["steps"], "success")} accepted and {count(fac["steps"], "refused")} refused, generated by <code>scripts/treasury-factory.ts</code> on {fac["generatedAt"]}. The rehearsal above was recorded with a first factory that did not check the registry, which is why it could create a production treasury on a rehearsal registry. The current factory refuses that.</p>' + ledger(fac["steps"])),
         ]),
]


def render(frame, page, prev, nxt):
    nested = "/" in page["url"]
    base = "../" if nested else ""
    s = frame
    if nested:  # the frame is a top-level page: point its links one directory up
        s = re.sub(r'(href|src)="(?!https?:|#)([^"]+)"', lambda m: f'{m.group(1)}="../{m.group(2)}"', s)
        s = s.replace('data-base=""', 'data-base="../"')
    head_end = s.index("</head>")
    head = s[:head_end]
    head = re.sub(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{e(page["desc"])}">', head)
    head = re.sub(r"<title>.*?</title>", f'<title>{e(page["title"])} · Tripwire Docs</title>', head)
    s = head + s[head_end:]
    s = s.replace(' aria-current="page"', " ")
    s = strip_group(s).replace(MARK, nav_group(base, page["key"]) + MARK)
    a, b = s.index('<main id="content">'), s.index('<dialog class="search-dialog"')
    body = (f'<main id="content"><div class="breadcrumbs"><a href="{base}index.html">Docs</a><span>/</span>{e(page["group"])}</div>'
            f'<div class="page-title"><div class="eyebrow">{e(page["group"])}</div><h1>{e(page["title"])}</h1><p>{e(page["desc"])}</p></div>'
            f'<p class="source">Source evidence · <code>{e(page["source"])}</code></p>'
            + "".join(section(*x) for x in page["sections"])
            + '<nav class="pagination" aria-label="Adjacent pages">'
            + f'<a href="{base}{prev["url"]}"><small>← Previous</small>{e(prev["title"])}</a>'
            + f'<a href="{base}{nxt["url"]}"><small>Next →</small>{e(nxt["title"])}</a></nav>'
            + "<footer>Tripwire technical documentation · Diana testnet<br>Grounded in contract source, tests and recorded deployment evidence.</footer></main>"
            + '<aside class="toc" aria-label="On this page"><p>On this page</p>'
            + "".join(f'<a href="#{x[0]}">{e(x[1])}</a>' for x in page["sections"]) + "</aside></div>")
    return s[:a] + body + s[b:]


def main():
    frame = (DOCS / "security.html").read_text()
    new = {p["url"] for p in PAGES}
    for f in sorted(DOCS.rglob("*.html")):
        rel = f.relative_to(DOCS).as_posix()
        if rel in new:
            continue
        base = "../" if "/" in rel else ""
        s = strip_group(f.read_text())
        assert MARK in s, rel
        f.write_text(s.replace(MARK, nav_group(base) + MARK))
    intro = dict(url="index.html", title="Introduction")
    for i, p in enumerate(PAGES):
        prev = PAGES[i - 1] if i else intro
        nxt = PAGES[i + 1] if i + 1 < len(PAGES) else intro
        (DOCS / p["url"]).write_text(render(frame, p, prev, nxt))
    idx_file = DOCS / "search-index.json"
    idx = [x for x in json.loads(idx_file.read_text()) if x["url"] not in new]
    for p in PAGES:
        idx.append(dict(title=p["title"], url=p["url"], headings=[dict(id=x[0], title=x[1]) for x in p["sections"]]))
    idx_file.write_text(json.dumps(idx, indent=2, ensure_ascii=False) + "\n")
    print(f"wrote {len(PAGES)} pages; search index has {len(idx)} pages")


main()
