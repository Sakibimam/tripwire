import { h } from "./dom";
import { previewEverydayPayment, sampleAmounts, startingBalance, type Condition, type SampleAmount } from "./example-policy";
import "./spending-example.css";

const cases: Record<Condition, string> = {
  routine: "I’m paying a bill",
  quiet: "Someone copied my key",
  proof: "The everyday key is frozen",
};

export function spendingExample(boundDetails: HTMLDetailsElement) {
  const situation = h("select", { id: "example-condition" }, ...Object.entries(cases).map(
    ([value, label]) => h("option", { value }, label)));
  let payment: SampleAmount = sampleAmounts[0];
  const amounts = h("fieldset", { class: "payment-choices" }, h("legend", {}, "Payment amount"),
    h("div", {}, ...sampleAmounts.map(n => h("label", {},
      h("input", { type: "radio", name: "example-amount", value: n, checked: payment === n,
        onchange: () => { payment = n; update(); } }), `${n} QOR`))));
  const headline = h("h3"), note = h("p");
  const balance = h("dd"), available = h("dd");
  const result = h("div", { class: "example-answer", id: "example-result", "aria-live": "polite", "aria-atomic": "true" },
    headline, note, h("dl", { class: "example-totals" },
      h("div", {}, h("dt", {}, "Left in the vault"), balance),
      h("div", {}, h("dt", {}, "Left on the everyday key"), available)));

  function update() {
    const condition = situation.value as Condition;
    const { permitted, cap, balanceLeft, allowanceLeft } = previewEverydayPayment(condition, payment);
    const key = condition === "quiet" ? "The copied key" : "Your everyday key";
    result.dataset.outcome = permitted ? "allowed" : "refused";
    headline.textContent = `${key} ${permitted ? "could pay" : "can’t pay"} ${payment} QOR.`;
    balance.textContent = `${balanceLeft} QOR`;
    available.textContent = `${allowanceLeft} QOR`;
    if (condition === "proof") {
      note.textContent = "Public proof that a special warning key was broken froze the everyday key. Your separate post-quantum key can still pay. Earlier payments aren’t reversed.";
    } else if (condition === "quiet") {
      note.textContent = `Tripwire can’t tell who used the key. The thief gets the same ${cap} QOR allowance, and another each period until you intervene. ${permitted ? "There’s no theft alert." : "Spending more still needs the separate key."}`;
    } else {
      note.textContent = permitted ? `That fits within the ${cap} QOR allowance. No second key is needed.`
        : `That is more than the ${cap} QOR allowance. The separate key could approve it instead.`;
    }
  }
  situation.addEventListener("change", update);
  update();
  return h("section", { id: "loss", class: "example-section", tabindex: "-1", "aria-labelledby": "example-title" },
    h("div", { class: "example-intro" }, h("p", { class: "kicker" }, "Payment example"),
      h("h2", { id: "example-title" }, "Can the everyday key pay?"),
      h("p", { class: "sub" }, `Start with ${startingBalance} test coins (QOR). The everyday key has a fresh allowance of 1 QOR for this 24-hour period. Try changing the amount or the situation.`),
      h("div", { class: "allowance-strip", "aria-hidden": "true" }, ...Array.from({ length: startingBalance }, () => h("i"))),
      h("p", { class: "strip-caption" }, "Starting allowance: 1 of 10 QOR")),
    h("div", { class: "example-workspace" }, h("div", { class: "example-form" },
      h("div", { class: "example-fields" },
        h("div", {}, h("label", { for: situation.id }, "What happened?"), situation), amounts),
      result),
    h("p", { class: "example-footnote" }, "Each choice is a separate example, not a second payment."),
    boundDetails));
}
