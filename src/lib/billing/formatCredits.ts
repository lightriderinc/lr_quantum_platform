// The one format for credit prices and balances in the UI: "175 Light Rider credits",
// "1 Light Rider credit". Every price, total, minimum, balance line and
// not-enough-credits message goes through here, so they can't drift apart.
// Credits only: no dollar amounts.

/** 1750 -> "1,750 Light Rider credits"; 1 -> "1 Light Rider credit". */
export function formatCredits(credits: number): string {
  return `${credits.toLocaleString("en-US")} Light Rider ${credits === 1 ? "credit" : "credits"}`;
}

/** A price: "Free" when it costs nothing, otherwise formatCredits. */
export function formatPrice(credits: number): string {
  return credits === 0 ? "Free" : formatCredits(credits);
}
