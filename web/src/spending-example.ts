import { h, sectionHeading } from "./dom";
import { examplePolicy, type Condition } from "./example-policy";
import "./spending-example.css";

const cases: { value: Condition; label: string; hint: string; note: string }[] = [
  { value: "routine", label: "Routine payment", hint: "Your operator signs.", note: "The ordinary key may use the unspent portion of its cap. A larger payment needs the enrolled post-quantum key." },
  { value: "quiet", label: "Silent key theft", hint: "Someone else has the same key.", note: "The vault sees a valid signature, not a theft. A thief can take the allowance again each period until you intervene. There is no alert." },
  { value: "proof", label: "Public break proof", hint: "The registry accepts a canary proof.", note: "From the block that accepts the proof, the ordinary key cannot spend. This does not reverse earlier payments. The enrolled post-quantum key can still move the balance." },
];

export function spendingExample(boundDetails: HTMLDetailsElement) {
  let condition: Condition = "routine", payment = 0.5;
  const allowed = h("strong", { class: "allowance-value" });
  const jump = h("a", { class: "result-jump", href: "#example-result" });
  const ordinary = h("b"), why = h("span"), note = h("p", { class: "policy-note" });
  const meter = h("i", { "aria-hidden": "true" });
  const result = h("div", { id: "example-result", class: "policy-output", tabindex: "-1", "aria-live": "polite", "aria-atomic": "true" },
    h("div", { class: "instrument-label" }, "Available to the ordinary key"),
    h("p", { class: "allowance" }, allowed, h("span", {}, "QOR / window")),
    h("div", { class: "allowance-meter", "aria-hidden": "true" }, meter),
    h("dl", { class: "paths" },
      h("dt", {}, "Ordinary signature"), h("dd", {}, ordinary, why),
      h("dt", {}, "Valid ML-DSA-87 signature"), h("dd", {}, h("b", {}, "Permitted"))),
    note);
  function update() {
    const rule = examplePolicy(condition, payment);
    result.dataset.outcome = rule.permitted ? "allow" : "refuse";
    allowed.textContent = String(rule.cap);
    meter.style.transform = `scaleX(${rule.cap})`;
    ordinary.textContent = rule.permitted ? "Permitted" : "Refused";
    jump.textContent = `Ordinary key: ${rule.permitted ? "permitted" : "refused"} · Details ↓`;
    why.textContent = rule.cap === 0 ? "Key frozen" : rule.permitted ? "Within cap" : "Over cap";
    note.textContent = cases.find(c => c.value === condition)!.note;
  }
  const situations = h("fieldset", { class: "case-picker" }, h("legend", {}, "Choose a situation"));
  for (const [i, c] of cases.entries()) {
    const input = h("input", { type: "radio", name: "example-condition", value: c.value, checked: i === 0,
      onchange: () => { condition = c.value; update(); } });
    situations.append(h("label", { class: "case-option" }, input, h("span", { class: "case-number" }, `0${i + 1}`),
      h("span", {}, h("strong", {}, c.label), h("small", {}, c.hint)), h("span", { class: "case-arrow", "aria-hidden": "true" }, "→")));
  }
  const amounts = h("fieldset", { class: "amount-picker" }, h("legend", {}, "Payment size"),
    ...[0.5, 2].map(n => h("label", {}, h("input", { type: "radio", name: "example-payment", value: n, checked: n === payment,
      onchange: () => { payment = n; update(); } }), h("span", {}, `${n} QOR`))));
  update();
  return h("section", { id: "loss", class: "example-section" },
    sectionHeading("01", "SPENDING RULE", "What can the key move?", "Start with an armed vault holding 10 QOR, a 1 QOR cap per 24-hour window and nothing spent yet. Change the situation or the payment size to see which signature works."),
    h("div", { class: "example-panel" },
      h("div", { class: "example-controls" }, situations, amounts, jump),
      h("div", { class: "instrument" },
        h("div", { class: "instrument-head" }, h("span", {}, "Spending permission"), h("span", {}, "Local example")),
        result)),
    h("p", { class: "example-footnote" }, "Illustration only. Each choice starts from the same balance; no wallet, network call or transfer is involved."),
    boundDetails);
}
