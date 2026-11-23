import { h, link, sectionHeading } from "./dom";

export function introduction() {
  return h("section", { class: "intro", "aria-labelledby": "intro-title" },
    h("img", { class: "intro-keys", src: "./two-keys.svg", alt: "", width: 256, height: 114 }),
    h("h1", { id: "intro-title" }, "Limit what a stolen key can spend."),
    h("p", {}, "Tripwire is a vault for your team’s crypto. One key approves everyday payments up to a limit each period. Spending more takes a separate key."),
    h("a", { class: "example-link", href: "#loss", "aria-describedby": "example-safety" }, "Try a payment"),
    h("small", { id: "example-safety" }, "No wallet needed. No money moves."));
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
