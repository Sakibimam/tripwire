export type Condition = "routine" | "quiet" | "proof";
export const sampleAmounts = [0.5, 2] as const;
export type SampleAmount = typeof sampleAmounts[number];
export const startingBalance = 10;

// A fresh 24-hour window, with no prior spending and more balance than either sample payment.
export function examplePolicy(condition: Condition, payment: number) {
  const cap = condition === "proof" ? 0 : 1;
  return { cap, permitted: payment > 0 && payment <= cap };
}

export function previewEverydayPayment(condition: Condition, payment: SampleAmount) {
  const { cap, permitted } = examplePolicy(condition, payment);
  const spent = permitted ? payment : 0;
  return { cap, permitted, balanceLeft: startingBalance - spent, allowanceLeft: cap - spent };
}
