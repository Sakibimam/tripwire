import { h, link, sectionHeading } from "./dom";

const arrow = (text: string) => h("span", { "aria-hidden": "true" }, text);

function crossSection() {
  return h("figure", { class: "study cut-study" },
    h("div", { class: "study-frame" },
      h("img", { src: "./section-study-720.webp", srcset: "./section-study-720.webp 720w, ./section-study-1080.webp 1080w",
        sizes: "(max-width: 800px) 100vw, (min-width: 1500px) 520px, 40vw", width: 720, height: 480, loading: "lazy",
        alt: "Cut face of a steel cable, showing a red core inside six outer bundles." }),
      h("span", { class: "plate-id", "aria-hidden": "true" }, "TW—02")),
    h("figcaption", {}, h("span", {}, "Fig. B"), "Cross section", h("i", { "aria-hidden": "true" })));
}

export function pageIndex() {
  return h("nav", { class: "page-index", "aria-label": "Field guide contents" },
    h("span", { class: "index-title" }, "Field guide"),
    ...[["01", "Spending rule", "#loss"], ["02", "Evidence", "#two-receipts"], ["03", "Readiness", "#readiness"], ["04", "Testnet tools", "#vault"]].map(
      ([n, title, href]) => h("a", { href }, h("span", {}, n), title, arrow("↘"))),
    h("a", { class: "mobile-tool", href: "#try" }, h("span", {}, "04.B"), "Read-only lab", arrow("↘")),
    h("a", { class: "mobile-tool", href: "#real-vault" }, h("span", {}, "04.C"), "Open a vault", arrow("↘")));
}

export function readiness(repo: string) {
  return h("section", { id: "readiness", class: "scope-section" },
    crossSection(),
    h("div", { class: "scope-copy" },
      sectionHeading("03", "READINESS", "A treasury control, not institutional custody."),
      h("p", {}, "Tripwire is for DAO and protocol treasurers evaluating how much authority to give an everyday signing key. Today it protects native test QOR in a single-owner vault on Diana."),
      h("dl", {},
        h("dt", {}, "Demonstrated"), h("dd", {}, "On-chain spending caps, ordinary-key freeze and a working ML-DSA-87 release path in a testnet rehearsal."),
        h("dt", {}, "Before real funds"), h("dd", {}, "Independent human audit, multi-party approvals, and tested institutional key custody and recovery procedures are still needed.")),
      link(`${repo}/blob/main/docs/AUDIT.md`, "Read the security review ↗")));
}
