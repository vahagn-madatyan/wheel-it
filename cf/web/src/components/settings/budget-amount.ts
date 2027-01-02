export type BudgetInput = { value: number } | { error: string };

const PLAIN = /^(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?$/;

/** Reads a typed dollar amount such as `10,000.50`. Anything unclear is refused, never guessed. */
export function parseBudget(text: string): BudgetInput {
  const typed = text.trim().replace(/^\$\s*/, "");
  if (!typed) return { error: "Enter a budget." };
  if (/^[-\u2212]/.test(typed)) return { error: "Enter an amount above $0." };
  if (!/^[\d.,]+$/.test(typed)) return { error: "Use numbers only, such as 10,000 or 10,000.50." };
  if (!PLAIN.test(typed)) {
    return { error: "Check the commas and decimal point. For example, 10,000.50." };
  }
  if (/\.\d{3,}$/.test(typed)) return { error: "Use no more than 2 decimal places." };
  const value = Number(typed.replaceAll(",", ""));
  if (value === 0) return { error: "Enter an amount above $0." };
  // Past this size a number can no longer hold exact cents.
  if (!Number.isSafeInteger(Math.round(value * 100))) return { error: "Enter a smaller amount." };
  return { value };
}

/** An amount as it is typed: `10,000`, or `10,000.50` when there are cents. */
export function budgetText(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}
