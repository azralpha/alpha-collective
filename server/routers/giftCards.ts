import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { ENV } from "../_core/env";
import { protectedProcedure, router } from "../_core/trpc";
import { extractClientIp } from "../referralFraud";
import { GIFT_CARD_AMOUNTS, getGiftCardPurchaseStatus, initiateGiftCardPurchase, redeemGiftCard } from "../giftCards";

export const giftCardsRouter = router({
  initiatePurchase: protectedProcedure.input(z.object({
    amount: z.number().int().refine(value => GIFT_CARD_AMOUNTS.includes(value as typeof GIFT_CARD_AMOUNTS[number]), "Choose a supported gift-card amount."),
    recipientEmail: z.string().trim().email().max(320),
  })).mutation(async ({ ctx, input }) => {
    if (!ctx.user.email) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Your account does not have a verified email address." });
    return initiateGiftCardPurchase({
      userId: ctx.user.id,
      amount: input.amount,
      purchaserEmail: ctx.user.email,
      recipientEmail: input.recipientEmail,
      purchaserIp: extractClientIp(ctx.req) ?? "unknown",
      returnUrlBase: ENV.publicAppUrl,
    });
  }),
  purchaseStatus: protectedProcedure.input(z.object({
    reference: z.string().min(1).max(80),
  })).query(async ({ ctx, input }) => {
    const purchase = await getGiftCardPurchaseStatus({ reference: input.reference, userId: ctx.user.id });
    if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "Gift-card purchase not found." });
    return purchase;
  }),
  redeem: protectedProcedure.input(z.object({
    code: z.string().trim().min(10).max(24),
    turnstileToken: z.string().max(4096).optional(),
  })).mutation(({ ctx, input }) => redeemGiftCard({
    userId: ctx.user.id,
    code: input.code,
    ip: extractClientIp(ctx.req) ?? "unknown",
    turnstileToken: input.turnstileToken,
  })),
});
