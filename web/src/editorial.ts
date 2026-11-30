import { h, link, sectionHeading, type Child } from "./dom";
import { onRobState, refusedText } from "./rob";
import { formatEther } from "viem";

export const docsHome = "/docs/";
const qor = (wei: bigint) => `${Number(formatEther(wei)).toLocaleString("en", { maximumFractionDigits: 4 })} QOR`;
/** One plain sentence, then the same thing for a developer. */
const tech = (...kids: Child[]) => h("p", { class: "tech" }, h("span", { class: "tech-label" }, "Under the hood"), ...kids);

export function introduction() {
  const row = (label: string, id: string, note: string, signature = false) =>
    h("div", { class: `ledger-row${signature ? " signature" : ""}` },
      h("dt", {}, label, h("span", { class: "ledger-n" }, note)), h("dd", { id }, "…"));
  const ledger = h("dl", { class: "ledger", role: "status", "aria-live": "polite", "aria-label": "Rob this treasury, live from the testnet" },
    row("In the treasury", "live-balance", "test QOR, read from Diana"),
    row("Its everyday key", "live-key", "published on this page"),
    row("Most a thief can take today", "live-left", "the daily limit"),
    row("Theft attempts refused", "live-refused", "each one a failed transaction", true));
  onRobState((s) => {
    const set = (id: string, text: string) => { const el = ledger.querySelector<HTMLElement>(`#${id}`); if (el) el.textContent = text; };
    if (s instanceof Error) { ledger.dataset.state = "error"; set("live-balance", "–"); set("live-left", "–"); set("live-refused", "–"); set("live-key", "Public"); return; }
    ledger.dataset.state = "ok";
    set("live-balance", qor(s.balance)); set("live-key", "Public"); set("live-left", qor(s.remaining)); set("live-refused", refusedText(s));
    const note = ledger.querySelector<HTMLElement>("#live-left")?.previousElementSibling?.querySelector<HTMLElement>(".ledger-n");
    if (note) note.textContent = s.frozen ? "frozen: nothing can leave" : s.remaining === 0n ? `today’s ${qor(s.cap)} limit is used up` : `of a ${qor(s.cap)} daily limit`;
  });
  const key = (cls: string, src: string, name: string, job: string) =>
    h("div", { class: `hero-key ${cls}` }, h("img", { src, alt: "", width: 420, height: 250 }), h("p", { class: "hero-key-label" }, h("b", {}, name), job));
  return h("section", { class: "intro", "aria-labelledby": "intro-title" },
    h("div", { class: "intro-grid" },
      h("div", { class: "intro-copy" },
        h("p", { class: "kicker" }, "A team treasury on QoreChain"),
        h("h1", { id: "intro-title" }, "A treasury a stolen key can’t empty"),
        h("p", { class: "intro-deck" }, "Your everyday key pays bills up to a daily limit. Anything bigger needs a second, quantum-safe key. If the everyday key is stolen, the thief gets the limit, not the treasury."),
        h("div", { class: "intro-actions" },
          h("a", { class: "example-link", href: "#rob" }, "Try to rob it", h("span", { "aria-hidden": "true" }, "↓")),
          h("a", { class: "second-link", href: "#how" }, "How it works"))),
      h("div", { class: "intro-visual" },
        h("div", { class: "hero-keys", "aria-hidden": "true" },
          key("everyday", "./engraved-everyday.svg", "Everyday key", "pays bills up to the limit"),
          key("separate", "./engraved-separate.svg", "Quantum-safe key", "signs everything else")),
        h("div", { class: "ledger-card" }, ledger,
          h("p", { class: "ledger-foot" }, "Live from QoreChain’s Diana testnet · ML-DSA-87 checked by pqcVerify")))));
}

export function howItWorks() {
  const step = (n: string, title: string, text: string, under: Child[]) =>
    h("li", { class: "how-card" }, h("span", { class: "how-n", "aria-hidden": "true" }, n), h("h3", {}, title), h("p", {}, text), tech(...under));
  return h("section", { id: "how", class: "how-section" },
    sectionHeading("How it works", "Two keys and a freeze button. That is the whole idea"),
    h("ol", { class: "how-grid" },
      step("1", "The everyday key pays bills", "Your normal wallet key. It can spend each coin, QOR or any token, up to a limit you set per day (or any period you pick). Above the limit it is refused.",
        ["A secp256k1 key. Each asset has its own cap per period; ", h("code", {}, "spend()"), " reverts with ", h("code", {}, "OverCap"), " above it."]),
      step("2", "The quantum-safe key does everything else", "Bigger payments, a new limit, a new owner, new keys, calls to other apps: all need this second key, also called the post-quantum key. It uses a signature built to resist quantum computers.",
        ["ML-DSA-87 (NIST FIPS 204), verified on chain by QoreChain’s ", h("code", {}, "pqcVerify"), " precompile. Several keys with an M-of-N threshold (up to 16 signers), so a second key can be a backup."]),
      step("3", "A freeze button stops it now", "The owner, or a guardian you name, can freeze the everyday key at once. Only the quantum-safe key can unfreeze it.",
        [h("code", {}, "freeze()"), " by owner or guardian; ", h("code", {}, "unfreezePQ()"), " needs ML-DSA-87. A watcher script can alert on Telegram and freeze as the guardian."])),
    h("div", { class: "tripwire-card" },
      h("h3", {}, "And the tripwire"),
      h("p", {}, "A public test key is watched that nobody holds. If anyone ever signs with it, that is public proof that today’s wallet keys can be broken, for example by a quantum computer. The moment that proof lands on chain, the everyday key of every Tripwire treasury stops by itself, and only the quantum-safe key can move money."),
      tech("CanaryRegistry holds a secp256k1 public key derived from a published phrase (", h("code", {}, "verifyDerivation()"), " re-checks it on chain). ",
        h("code", {}, "proveSecp256k1Break()"), " moves ", h("code", {}, "level()"), " to 2, and every treasury reading it drops the everyday cap to zero. Levels only go up; there is no admin.")));
}

export function worstCase() {
  const row = (what: string, result: string, under: string) => h("tr", {}, h("th", { scope: "row" }, what), h("td", {}, result, h("span", { class: "tech-inline" }, under)));
  return h("section", { id: "worst-case", class: "worst-section" },
    sectionHeading("The worst case, in plain numbers", "What a thief can do with each key, and what you can do back"),
    h("div", { class: "tablewrap", tabindex: "0", role: "region", "aria-label": "Worst case for each situation" }, h("table", { class: "worst-table" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "If this happens"), h("th", { scope: "col" }, "This is the most you lose"))),
      h("tbody", {},
        row("Your everyday key is stolen and nobody notices", "Up to 2 times the daily limit in the first day, then 1 limit a day, until you move the rest with the quantum-safe key.", "Fixed windows: a spend just before and just after a reset. Proven in test/BoundedLoss.t.sol."),
        row("You notice and press freeze", "Nothing more. Spending stops the moment the freeze lands.", "freeze() needs no quantum-safe key, so it is instant."),
        row("The thief tries to change the owner, the limit or the keys", "Nothing. Every one of those needs the quantum-safe key.", "setOwnerPQ, setCapPQ, addKeyPQ and the other *PQ functions revert with TooFewSignatures without ML-DSA-87 signatures."),
        row("Someone proves today’s wallet keys are broken", "Nothing from the everyday key. Its limit drops to zero everywhere.", "CanaryRegistry level 2."),
        row("You lose every quantum-safe key", "Everything above the daily limit can never move again. Keep a second key as a backup (1 of 2).", "There is no admin and no recovery path, on purpose: nobody else can move your funds either.")))),
    h("p", { class: "note worst-note" }, "A balance smaller than the limit can be lost entirely, so choose the limit with care"));
}

export function limits(repo: string) {
  const item = (title: string, text: string) => h("li", {}, h("b", {}, title), " ", text);
  return h("section", { id: "limits", class: "limits-section" },
    sectionHeading("What Tripwire doesn’t do"),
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
