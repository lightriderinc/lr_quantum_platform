import { describe, expect, test } from "vitest";
import { formatCredits, formatPrice } from "./formatCredits";

describe("formatCredits: the one price format", () => {
  test("N Light Rider credits, singular for 1, thousands separated, never dollars", () => {
    expect(formatCredits(175)).toBe("175 Light Rider credits");
    expect(formatCredits(1)).toBe("1 Light Rider credit");
    expect(formatCredits(0)).toBe("0 Light Rider credits");
    expect(formatCredits(3353)).toBe("3,353 Light Rider credits");
    expect(formatCredits(1_234_567)).toBe("1,234,567 Light Rider credits");
    for (const n of [0, 1, 175, 1_234_567]) expect(formatCredits(n)).not.toMatch(/\$/);
  });

  test("prices: Free at zero, otherwise the same format", () => {
    expect(formatPrice(0)).toBe("Free");
    expect(formatPrice(200)).toBe("200 Light Rider credits");
  });
});
