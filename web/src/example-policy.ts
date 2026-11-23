export type Condition = "routine" | "quiet" | "proof";

// A fresh 24-hour window, with no prior spending and more balance than either sample payment.
export function examplePolicy(condition: Condition, payment: number) {
  const cap = condition === "proof" ? 0 : 1;
  return { cap, permitted: payment > 0 && payment <= cap };
}
