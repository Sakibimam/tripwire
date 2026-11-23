import { h, sectionHeading } from "./dom";
import { examplePolicy, type Condition } from "./example-policy";
import "./spending-example.css";

const cases: Record<Condition, string> = {
  routine: "I’m paying a bill",
  quiet: "Someone copied my key",
  proof: "A break has been proven",
};

export function spendingExample(boundDetails: HTMLDetailsElement) {
  const situation = h("select", { id: "example-condition" }, ...Object.entries(cases).map(
    ([value, label]) => h("option", { value }, label)));
  const amount = h("select", { id: "example-payment" }, ...[0.5, 2].map(
    n => h("option", { value: n }, `${n} QOR`)));
  const headline = h("h3"), note = h("p");
  const result = h("div", { class: "example-answer", id: "example-result", "aria-live": "polite", "aria-atomic": "true" }, headline, note);

  function update() {
    const condition = situation.value as Condition, payment = Number(amount.value);
    const { permitted, cap } = examplePolicy(condition, payment);
    const key = condition === "quiet" ? "The copied key" : "Your everyday key";
    headline.textContent = permitted ? `${key} can pay ${payment} QOR.` : "This payment needs the second key.";
    if (condition === "proof") {
      note.textContent = "The vault’s registry accepted public proof that a special warning key was broken. The everyday key can now spend 0 QOR. The separate post-quantum key still works. Earlier payments aren’t reversed.";
    } else if (condition === "quiet") {
      note.textContent = `Tripwire can’t tell who used the key. The thief gets the same ${cap} QOR allowance, and another each period until you intervene. There’s no theft alert.`;
    } else {
      note.textContent = permitted ? `That fits within the ${cap} QOR allowance. No second key is needed.`
        : `That is more than the ${cap} QOR allowance. The everyday key alone can’t pay it.`;
    }
  }
  situation.addEventListener("change", update);
  amount.addEventListener("change", update);
  update();
  return h("section", { id: "loss", class: "example-section", tabindex: "-1" },
    sectionHeading("Try a payment", "Imagine a vault with 10 test coins (QOR). The everyday key has 1 QOR to spend in a fresh 24-hour period."),
    h("div", { class: "example-form" },
      h("div", { class: "example-fields" },
        h("div", {}, h("label", { for: situation.id }, "Situation"), situation),
        h("div", {}, h("label", { for: amount.id }, "Payment amount"), amount)),
      result),
    h("p", { class: "example-footnote" }, "Each choice starts fresh. No wallet needed. No money moves."),
    boundDetails);
}
