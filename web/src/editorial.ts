import { h, link, sectionHeading } from "./dom";

export const docsHome = "/docs/";

export function introduction() {
  return h("section", { class: "intro", "aria-labelledby": "intro-title" },
    h("div", { class: "key-plate", "aria-hidden": "true" },
      h("img", { class: "engraving everyday", src: "./engraved-everyday.svg", alt: "", width: 420, height: 250 }),
      h("img", { class: "engraving separate", src: "./engraved-separate.svg", alt: "", width: 420, height: 250 })),
    h("div", { class: "intro-copy" },
      h("p", { class: "kicker" }, "A two-key treasury vault"),
      h("h1", { id: "intro-title" }, "Limit what a stolen key can spend."),
      h("p", { class: "intro-deck" }, "Give the key your team uses for bills a spending limit. Paying more from the same vault takes a separate, post-quantum key."),
      h("a", { class: "example-link", href: "#loss", "aria-describedby": "example-safety" }, "Try a payment", h("span", { "aria-hidden": "true" }, "↓")),
      h("small", { id: "example-safety" }, "No wallet needed. No money moves.")));
}

export function keyRules() {
  return h("section", { class: "key-rules", "aria-labelledby": "rules-title" },
    h("div", { class: "section-intro" }, h("p", { class: "kicker" }, "The spending rules"),
      h("h2", { id: "rules-title" }, "A copied key isn’t a proven break."),
      h("p", { class: "sub" }, "One is a problem for your team. The other changes which payments the vault will accept.")),
    h("dl", { class: "rule-list" },
      h("div", {}, h("dt", {}, "Someone copies your everyday key"),
        h("dd", {}, "The vault can’t tell who signed. The copied key gets the same allowance, including a fresh allowance each period until you intervene. There is no theft alert.")),
      h("div", {}, h("dt", {}, "The registry accepts a public break proof"),
        h("dd", {}, "A valid proof for the registry’s warning key freezes everyday spending. The enrolled post-quantum key can still pay. Earlier payments stay final."))));
}

export function docsEntry() {
  return h("div", { class: "docs-entry" },
    h("div", {}, h("p", { class: "kicker" }, "Documentation"),
      h("h2", {}, "Inside the vault"),
      h("p", {}, "Read how the allowance resets, what counts as a break proof, and how a post-quantum payment is verified.")),
    h("a", { href: docsHome }, "Read the docs", h("span", { "aria-hidden": "true" }, " →")));
}

export function pageIndex() {
  return h("nav", { class: "page-index", "aria-label": "Testnet tools" },
    ...[["Live vault", "#vault"],
      ["Read-only tests", "#try"], ["Open a vault", "#real-vault"], ["Sandbox", "#sandbox"]].map(
      ([title, href]) => h("a", { href }, title)));
}

export function readiness(repo: string) {
  return h("section", { id: "readiness", class: "scope-section" },
    h("div", { class: "scope-copy" },
      sectionHeading("What the testnet proves"),
      h("p", {}, "Tripwire controls native test QOR in a single-owner vault on Diana. It is not institutional custody."),
      h("dl", {},
        h("dt", {}, "Tested"), h("dd", {}, "A spending limit, a frozen everyday key, and a payment signed with ML-DSA-87 after the freeze."),
        h("dt", {}, "Missing"), h("dd", {}, "An independent human audit, multi-party approvals, and tested procedures for holding and recovering keys.")),
      link(`${repo}/blob/main/docs/AUDIT.md`, "Read the security review")));
}
