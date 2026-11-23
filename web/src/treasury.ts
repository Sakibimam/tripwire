// The treasury contract (TripwireTreasury): its live state on Diana and its recorded receipts.
// Read-only: nothing here sends a transaction (treasury-own.ts does that).
import { formatUnits, parseAbi, type Hex } from "viem";
import treasury from "../../deployments/treasury.json";
import production from "../../deployments/treasury-proof.json";
import rehearsal from "../../deployments/treasury-rehearsal.json";
import factoryRecord from "../../deployments/treasury-factory.json";
import { addrUrl, pub, qor, reason, txUrl } from "./chain";
import { h, link, sectionHeading } from "./dom";

type Step = { what: string; status: string; reason?: string; tx: string; nativeTx?: string };
const NATIVE: Hex = "0x0000000000000000000000000000000000000000";
const address = treasury.TripwireTreasury.address as Hex;
const token = treasury.TestToken.address as Hex;
const short = (x: string) => `${x.slice(0, 8)}…${x.slice(-6)}`;
const abi = parseAbi([
  "function level() view returns (uint8)",
  "function currentCap(address token) view returns (uint256)",
  "function remainingAllowance(address token) view returns (uint256)",
  "function keyCount() view returns (uint256)",
  "function threshold() view returns (uint256)",
  "function nonce() view returns (uint256)",
  "function frozen() view returns (bool)",
  "function guardian() view returns (address)",
  "function balanceOf(address) view returns (uint256)",
]);
const read = <T>(to: Hex, functionName: string, args: unknown[] = []) =>
  pub.readContract({ address: to, abi, functionName, args } as never) as Promise<T>;
const tokens = (n: bigint) => `${Number(formatUnits(n, 18)).toLocaleString("en", { maximumFractionDigits: 4 })} TST`;
const stat = (k: string, v: string, n = "") =>
  h("div", { class: "card stat" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v), h("div", { class: "n" }, n));

const live = h("div", { role: "status", "aria-live": "polite" }, h("p", { class: "note" }, "Reading the treasury from Diana…"));
let loaded = false;
async function refresh() {
  try {
    const [bal, cap, left, tokenBal, tokenCap, tokenLeft, keys, needed, nonce, frozen, guardian, level] = await Promise.all([
      pub.getBalance({ address }), read<bigint>(address, "currentCap", [NATIVE]), read<bigint>(address, "remainingAllowance", [NATIVE]),
      read<bigint>(token, "balanceOf", [address]), read<bigint>(address, "currentCap", [token]), read<bigint>(address, "remainingAllowance", [token]),
      read<bigint>(address, "keyCount"), read<bigint>(address, "threshold"), read<bigint>(address, "nonce"),
      read<boolean>(address, "frozen"), read<Hex>(address, "guardian"), read<number>(address, "level"),
    ]);
    live.replaceChildren(h("div", { class: "grid" },
      stat("QOR held", qor(bal), `everyday key: ${qor(cap)} a day, ${qor(left)} left`),
      stat("Test token held", tokens(tokenBal), `everyday key: ${tokens(tokenCap)} a day, ${tokens(tokenLeft)} left`),
      stat("Post-quantum approval", `${needed} of ${keys}`, `ML-DSA-87 key${keys === 1n ? "" : "s"} · ${nonce} approvals used`),
      stat("Everyday key", frozen ? "Frozen" : level >= 2 ? "Stopped" : "Active", frozen ? "frozen by the owner or guardian" : `alarm level ${level}`),
      stat("Guardian", BigInt(guardian) ? short(guardian) : "None", BigInt(guardian) ? "can freeze, cannot spend or unfreeze" : "no account named to freeze")));
  } catch (e) {
    live.replaceChildren(h("div", { class: "result no" }, `Could not reach the Diana testnet: ${reason(e)}`));
  }
}

function table(label: string, steps: Step[]) {
  return h("div", { class: "tablewrap", tabindex: "0", role: "region", "aria-label": `Recorded transactions: ${label}` }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "What happened"), h("th", {}, "Result"), h("th", {}, "Receipt"))),
    h("tbody", {}, ...steps.map((s) => h("tr", {},
      h("td", {}, s.what),
      h("td", {}, h("span", { class: `pill ${s.status === "success" ? "ok" : "no"}` }, s.status === "success" ? "Accepted" : "Refused"), s.reason ? h("div", { class: "note mono" }, s.reason.split("(")[0]) : null),
      h("td", {}, s.nativeTx ? link(txUrl(s.nativeTx), "Open receipt · select Testnet") : "", h("div", { class: "note mono", title: s.tx }, short(s.tx))))))));
}

const rule = (title: string, text: string) => h("div", { class: "card" }, h("h3", {}, title), h("p", {}, text));

/** A shelf for the page's library: what the treasury adds, its live state, its receipts. */
export function treasuryShelf(docs: string, own: HTMLElement) {
  const a = production.steps as Step[], b = rehearsal.steps as Step[];
  const shelf = h("details", { class: "shelf", id: "treasury" },
    h("summary", {}, "The treasury: tokens, shared approval and a freeze"),
    h("section", { class: "vault-section treasury-section" },
      sectionHeading("A second contract for a team's funds",
        "The vault above holds QOR for one owner. The treasury holds QOR and tokens, lets several post-quantum keys share approval, and can be frozen at once."),
      live,
      h("p", { class: "note" }, "Read live from Diana (chain 9800). Treasury ", link(addrUrl(address), short(address)),
        ", created with its post-quantum key already bound. The token is a test token deployed for this record, not a real asset.")),
    h("section", {},
      h("div", { class: "grid" },
        rule("A limit for each asset", "The everyday key spends QOR and each token up to its own daily limit. A token with no limit set cannot be spent by the everyday key at all."),
        rule("Anything larger needs the other key", "A larger payment, a call to another contract, or a change of limit, owner or guardian goes through only with ML-DSA-87 signatures, checked by the chain."),
        rule("Shared approval", "Up to 16 post-quantum keys can be enrolled, with a number that must sign together. A second key at one-of-two is a backup if the first is lost."),
        rule("Freeze now, ask later", "The owner or a named guardian can stop the everyday key at once. Only the post-quantum keys can lift it, and they keep working while it is frozen."),
        rule("A watcher", "A script reads the treasury's events, posts alerts to a webhook, and can freeze as the guardian when a payment goes to an address it does not expect."),
        rule("What it does not do", "If every post-quantum key is lost there is no way back. The period cannot change after creation. It is unaudited and on a testnet."))),
    own,
    h("section", { class: "proof-section" },
      h("h3", {}, `The treasury on the canonical registry · ${a.length} receipts`), table("the treasury", a),
      h("h3", { style: "margin-top:22px" }, `A guardian freeze and the alarm levels, in a rehearsal · ${b.length} receipts`),
      h("p", { class: "sub" }, "The alarm levels cannot be shown on the treasury above: its registry moves only on a public break of secp256k1. These receipts use a rehearsal registry and treasury made by the first factory ",
        link(addrUrl(rehearsal.TripwireTreasuryFactory.address), short(rehearsal.TripwireTreasuryFactory.address)), ", where the script holds the alarm key."),
      table("the rehearsal", b),
      h("h3", { style: "margin-top:22px" }, `What the current factory accepts and refuses · ${factoryRecord.steps.length} receipts`),
      h("p", { class: "sub" }, "The rehearsal above used a first factory with no check on the registry. It is superseded: do not create anything through it, and a treasury it reports is not proof of a genuine one. The current factory ",
        link(addrUrl(factoryRecord.TripwireTreasuryFactory.address), short(factoryRecord.TripwireTreasuryFactory.address)),
        " creates a production treasury only on the canonical registry, and a rehearsal only on a registry it made itself. This page accepts a treasury only if this factory's own creation event records it."),
      table("the factory", factoryRecord.steps as Step[]),
      h("p", { class: "note" }, h("a", { href: `${docs}treasury.html` }, "Read how the treasury works in the docs"))));
  shelf.addEventListener("toggle", () => { if (shelf.open && !loaded) { loaded = true; void refresh(); } });
  return shelf;
}
