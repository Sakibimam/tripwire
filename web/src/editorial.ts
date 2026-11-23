import { h, link, sectionHeading } from "./dom";

function crossSection() {
  return h("figure", { class: "study cut-study" },
    h("div", { class: "study-frame" },
      h("img", { src: "./section-study-720.webp", srcset: "./section-study-720.webp 720w, ./section-study-1080.webp 1080w",
        sizes: "(max-width: 800px) 100vw, (min-width: 1500px) 520px, 40vw", width: 720, height: 480, loading: "lazy",
        alt: "A red core runs through the steel cable." })));
}

export function pageIndex() {
  return h("nav", { class: "page-index", "aria-label": "On this page" },
    ...[["Payment example", "#loss"], ["Receipts", "#two-receipts"], ["Limitations", "#readiness"], ["Live vault", "#vault"],
      ["Read-only tests", "#try"], ["Open a vault", "#real-vault"], ["Sandbox", "#sandbox"]].map(
      ([title, href]) => h("a", { href }, title)));
}

export function readiness(repo: string) {
  return h("section", { id: "readiness", class: "scope-section" },
    crossSection(),
    h("div", { class: "scope-copy" },
      sectionHeading("What the testnet proves"),
      h("p", {}, "Tripwire controls native test QOR in a single-owner vault on Diana. It is not institutional custody."),
      h("dl", {},
        h("dt", {}, "Tested"), h("dd", {}, "A spending limit, a frozen everyday key, and a payment signed with ML-DSA-87 after the freeze."),
        h("dt", {}, "Missing"), h("dd", {}, "An independent human audit, multi-party approvals, and tested procedures for holding and recovering keys.")),
      link(`${repo}/blob/main/docs/AUDIT.md`, "Read the security review")));
}
