import { describe, expect, it } from "vitest";
import { GIFT_CARD_AMOUNTS } from "../giftCards";
import { giftCardPurchaseAmountSchema } from "./giftCards";

describe("gift-card purchase API amount validation", () => {
  it("accepts the six preset amounts and custom whole-Naira amounts", () => {
    for (const amount of [...GIFT_CARD_AMOUNTS, 1_001, 17_500, 49_999]) {
      expect(giftCardPurchaseAmountSchema.safeParse(amount).success).toBe(true);
    }
  });

  it.each([999, 50_001, 1_000.5, Number.MAX_SAFE_INTEGER + 1, "10000"]) (
    "rejects invalid amount input %s",
    amount => expect(giftCardPurchaseAmountSchema.safeParse(amount).success).toBe(false),
  );
});
