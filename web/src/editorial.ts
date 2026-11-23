import { h, link, sectionHeading } from "./dom";

const arrow = (text: string) => h("span", { "aria-hidden": "true" }, text);

function study(isHero: boolean) {
  const name = isHero ? "tension-study" : "section-study";
  const large = isHero ? 1440 : 1080;
  return h("figure", { class: `study ${isHero ? "hero-study" : "cut-study"}` },
    h("div", { class: "study-frame" },
      h("img", { src: `./${name}-720.webp`, srcset: `./${name}-720.webp 720w, ./${name}-${large}.webp ${large}w`,
        sizes: isHero ? "(max-width: 800px) 100vw, (min-width: 1500px) 720px, 53vw"
          : "(max-width: 800px) 100vw, (min-width: 1500px) 520px, 40vw",
        width: 720, height: 480, loading: isHero ? "eager" : "lazy", fetchpriority: isHero ? "high" : "auto",
        alt: isHero ? "Frayed steel cable held together by a single red filament." : "Cut face of a steel cable, showing a red core inside six outer bundles." }),
      h("span", { class: "plate-id", "aria-hidden": "true" }, isHero ? "TW—01" : "TW—02")),
    h("figcaption", {}, h("span", {}, isHero ? "Fig. 01" : "Fig. 02"),
      isHero ? "Tension study" : "Cross section", h("i", { "aria-hidden": "true" })));
}

export function hero() {
  return h("div", { class: "hero" },
    h("div", { class: "hero-copy" },
      h("p", { class: "edition" }, h("span", { "aria-hidden": "true" }), "Treasury controls", h("b", {}, "/"), "QoreChain"),
      h("h1", {}, "A spending limit", h("br"), h("em", {}, "for a stolen key.")),
      h("p", { class: "lede" }, "Give your treasury’s everyday key enough QOR to pay the bills. Keep larger transfers behind a separate post-quantum key, even if the everyday key is stolen."),
      h("div", { class: "hero-actions" }, h("a", { class: "button-link", href: "#loss" }, "Try the spending rule", arrow("↓")), h("a", { class: "text-link", href: "#two-receipts" }, "See the receipts", arrow("↗"))),
      h("p", { class: "hero-note" }, "Testnet prototype. No wallet needed to explore.")), study(true));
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
    study(false),
    h("div", { class: "scope-copy" },
      sectionHeading("03", "READINESS", "A treasury control, not institutional custody."),
      h("p", {}, "Tripwire is for DAO and protocol treasurers evaluating how much authority to give an everyday signing key. Today it protects native test QOR in a single-owner vault on Diana."),
      h("dl", {},
        h("dt", {}, "Demonstrated"), h("dd", {}, "On-chain spending caps, ordinary-key freeze and a working ML-DSA-87 release path in a testnet rehearsal."),
        h("dt", {}, "Before real funds"), h("dd", {}, "Independent human audit, multi-party approvals, and tested institutional key custody and recovery procedures are still needed.")),
      link(`${repo}/blob/main/docs/AUDIT.md`, "Read the security review ↗")));
}
