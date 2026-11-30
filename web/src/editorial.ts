import { h, link, sectionHeading, type Child } from "./dom";
import { onRobState, refusedText } from "./rob";
import { formatEther } from "viem";

export const docsHome = "/docs/";
const qor = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString("en", { maximumFractionDigits: 4 })} QOR`;
/** One plain sentence, then the same thing for a developer. */
const tech = (...kids: Child[]) => h("p", { class: "tech" }, h("span", { class: "tech-label" }, "Under the hood"), ...kids);

export function introduction() {
  const fig = (label: string, id: string, note: string, signature = false) =>
    h("div", { class: `live-fig${signature ? " is-signature" : ""}` },
      h("span", { class: "live-k" }, label), h("b", { id, class: "live-v" }, "…"), h("span", { class: "live-n" }, note));
  const strip = h("div", { class: "live-strip", role: "status", "aria-live": "polite", "aria-label": "The demo treasury, live from QoreChain testnet" },
    fig("Treasury balance", "live-balance", "reading the chain…"),
    fig("Everyday key", "live-key", "posted on this page"),
    fig("Spendable today", "live-left", "daily limit"),
    fig("Theft attempts blocked", "live-refused", "rejected by the contract", true));
  onRobState((s) => {
    const set = (id: string, text: string, note?: string) => {
      const v = strip.querySelector<HTMLElement>(`#${id}`); if (v) v.textContent = text;
      const n = v?.nextElementSibling; if (n && note !== undefined) n.textContent = note;
    };
    if (s instanceof Error) {
      strip.dataset.state = "error";
      set("live-balance", "–", "testnet unreachable"); set("live-left", "–"); set("live-refused", "–"); set("live-key", "Public");
      return;
    }
    strip.dataset.state = "ok";
    set("live-balance", qor(s.balance), "live from QoreChain testnet");
    set("live-key", "Public", "anyone can sign with it");
    set("live-left", qor(s.remaining), s.frozen ? "frozen, nothing can leave" : s.remaining === 0n ? `today’s ${qor(s.cap)} limit is used up` : `of a ${qor(s.cap)} daily limit`);
    set("live-refused", refusedText(s), "rejected by the contract");
  });
  return h("section", { class: "intro", "aria-labelledby": "intro-title" },
    h("div", { class: "hero" },
      h("div", { class: "hero-copy" },
        h("p", { class: "kicker" }, "Treasury protection for teams · QoreChain"),
        h("h1", { id: "intro-title" }, h("span", {}, "They can steal the key."), " ", h("span", {}, "Not the treasury.")),
        h("p", { class: "intro-deck" }, "Your everyday wallet key keeps paying bills, up to a daily limit. Anything bigger needs a second, quantum-safe key. A thief with the everyday key gets one day’s allowance. Never the treasury."),
        h("div", { class: "intro-actions" },
          h("a", { class: "example-link", href: "#rob" }, "Try to steal it", h("span", { "aria-hidden": "true" }, "↓")),
          h("a", { class: "second-link", href: "#how" }, "How it works")),
        h("p", { class: "intro-note" }, "A live treasury on QoreChain testnet. Its key is public. No wallet needed.")),
      h("div", { class: "hero-art", "aria-hidden": "true" },
        h("img", { class: "hero-key quantum", src: "./engraved-separate.svg", alt: "", width: 420, height: 250 }),
        h("img", { class: "hero-key everyday", src: "./engraved-everyday.svg", alt: "", width: 420, height: 250 }),
        h("span", { class: "hero-tag tag-everyday" }, h("b", {}, "Everyday key"), "pays up to the daily limit"),
        h("span", { class: "hero-tag tag-quantum" }, h("b", {}, "Quantum-safe key"), "signs everything else")),
      h("ul", { class: "hero-legend" },
        h("li", {}, h("span", { class: "sw copper", "aria-hidden": "true" }), h("span", {}, h("b", {}, "Everyday key "), "pays up to the daily limit")),
        h("li", {}, h("span", { class: "sw green", "aria-hidden": "true" }), h("span", {}, h("b", {}, "Quantum-safe key "), "signs everything else")))),
    h("div", { class: "hero-proof" }, strip,
      h("p", { class: "intro-tech" }, "Quantum-safe signatures are ML-DSA-87, checked inside the contract by QoreChain’s pqcVerify precompile.")));
}

export function howItWorks() {
  const step = (n: string, title: string, text: string, under: Child[]) =>
    h("li", { class: "how-card" }, h("span", { class: "how-n", "aria-hidden": "true" }, n), h("h3", {}, title), h("p", {}, text), tech(...under));
  return h("section", { id: "how", class: "how-section" },
    sectionHeading("How it works", "Two keys and a freeze button. The contract enforces every rule."),
    h("ol", { class: "how-grid" },
      step("1", "The everyday key pays bills", "Your team keeps the wallet key it already uses. Each coin, QOR or any token, gets its own daily limit, or any period you choose. Over the limit, the contract says no.",
        ["A secp256k1 key. Each asset has its own cap per period; ", h("code", {}, "spend()"), " reverts with ", h("code", {}, "OverCap"), " above it."]),
      step("2", "A second key signs the rest", "Big payments, new limits, a new owner, new keys, calls to other apps. All of it needs the quantum-safe (post-quantum) key, whose signature is built to resist quantum computers.",
        ["ML-DSA-87 (NIST FIPS 204), verified on chain by QoreChain’s ", h("code", {}, "pqcVerify"), " precompile. Several keys with an M-of-N threshold (up to 16 signers), so a second key can be a backup."]),
      step("3", "One button stops a theft", "Seen something odd? You, or a guardian you name, freeze the everyday key in one transaction. Only the quantum-safe key can lift it.",
        [h("code", {}, "freeze()"), " by owner or guardian; ", h("code", {}, "unfreezePQ()"), " needs ML-DSA-87. A watcher script can alert on Telegram and freeze as the guardian."])),
    h("div", { class: "tripwire-card" },
      h("h3", {}, "The tripwire: an alarm for the day wallet keys break"),
      h("p", {}, "Tripwire watches a public key that nobody holds. If anyone ever signs with it, that’s proof today’s wallet keys can be broken, by a quantum computer or anything else. When that proof lands on chain, every Tripwire treasury shuts off its everyday key on its own. From then on only the quantum-safe key moves money. Nobody has to be awake for it."),
      tech("CanaryRegistry holds a secp256k1 public key derived from a published phrase (", h("code", {}, "verifyDerivation()"), " re-checks it on chain). ",
        h("code", {}, "proveSecp256k1Break()"), " moves ", h("code", {}, "level()"), " to 2, and every treasury reading it drops the everyday cap to zero. Levels only go up; there is no admin.")));
}

export function worstCase() {
  const row = (what: string, result: string, under: string) => h("tr", {}, h("th", { scope: "row" }, what), h("td", {}, result, h("span", { class: "tech-inline" }, under)));
  return h("section", { id: "worst-case", class: "worst-section" },
    sectionHeading("The worst case, in plain numbers", "Every way it can go wrong, and the most each one can cost you"),
    h("div", { class: "tablewrap", tabindex: "0", role: "region", "aria-label": "Worst case for each situation" }, h("table", { class: "worst-table" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "If this happens"), h("th", { scope: "col" }, "This is the most you lose"))),
      h("tbody", {},
        row("Your everyday key is stolen and nobody notices", "Up to two days’ limit in the first 24 hours, then one limit a day, until you move the rest with the quantum-safe key.", "Fixed windows: a spend just before and just after a reset. Proven in test/BoundedLoss.t.sol."),
        row("You notice and press freeze", "Nothing more. Spending stops the moment the freeze lands.", "freeze() needs no quantum-safe key, so it is instant."),
        row("The thief tries to change the owner, the limit or the keys", "Nothing. Every one of those needs the quantum-safe key.", "setOwnerPQ, setCapPQ, addKeyPQ and the other *PQ functions revert with TooFewSignatures without ML-DSA-87 signatures."),
        row("Someone proves today’s wallet keys are broken", "Nothing from the everyday key. Its limit drops to zero everywhere.", "CanaryRegistry level 2."),
        row("You lose every quantum-safe key", "Everything above the daily limit can never move again. Keep a second key as a backup (1 of 2).", "There is no admin and no recovery path, on purpose: nobody else can move your funds either.")))),
    h("p", { class: "note worst-note" }, "Pick the limit like a petty-cash float: enough for a day of bills, small enough to lose. A balance below the limit can be taken in full."));
}

export function limits(repo: string) {
  const item = (title: string, text: string) => h("li", {}, h("b", {}, title), " ", text);
  return h("section", { id: "limits", class: "limits-section" },
    sectionHeading("What Tripwire doesn’t do", "Straight answers, before you rely on it"),
    h("ul", { class: "limits-list" },
      item("It doesn’t spot a quiet theft.", "It limits what a stolen key can take. The watcher script can alert you, but only while someone keeps it running."),
      item("It can’t bring back lost keys.", "If every quantum-safe key is gone, the funds above the limit stay locked forever."),
      item("It is testnet only.", "Everything runs on QoreChain’s Diana testnet with free test coins."),
      item("It has no human audit.", "It has had an AI attack review, with every finding replayed as a test. No person has audited it.")),
    h("p", { class: "note" }, link(`${repo}/blob/main/docs/AUDIT.md`, "Read the security review"), " · ", h("a", { href: docsHome }, "Read the docs")));
}

export function pageIndex() {
  return h("nav", { class: "page-index", "aria-label": "Testnet tools" },
    ...[["Live vault", "#vault"],
      ["Read-only tests", "#try"], ["Open a vault", "#real-vault"], ["Sandbox", "#sandbox"]].map(
      ([title, href]) => h("a", { href }, title)));
}
