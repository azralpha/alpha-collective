import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { giftCardPurchases, giftCards, kycProfiles, wallets, walletTransactions } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { ensureWalletForUser, getDb } from "./db";
import { initializeFlutterwavePayment, verifyFlutterwaveTransaction } from "./flutterwave";
import { FixedWindowRateLimiter } from "./performanceControls";
import { GIFT_CARD_TURNSTILE_ACTION } from "@shared/const";
import { isTurnstileConfigured, verifyTurnstileTokenForIp } from "./turnstile";

export const GIFT_CARD_AMOUNTS = [1_000, 2_000, 5_000, 10_000, 20_000, 50_000] as const;
export const MIN_GIFT_CARD_AMOUNT = 1_000;
export const MAX_GIFT_CARD_AMOUNT = 50_000;
export function isValidGiftCardAmount(amount: number) {
  return Number.isSafeInteger(amount) && amount >= MIN_GIFT_CARD_AMOUNT && amount <= MAX_GIFT_CARD_AMOUNT;
}
const failedRedemptionLimiter = new FixedWindowRateLimiter();
const failedRedemptionCounts = new Map<string, { count: number; expiresAt: number }>();
const GIFT_CARD_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

type GiftCardDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function requireDb(): Promise<GiftCardDb> {
  return getDb().then(db => {
    if (!db) throw new Error("The marketplace database is not available.");
    return db;
  });
}

function normalizeCode(code: string) {
  return code.trim().toUpperCase().replace(/\s+/g, "");
}

export function hashGiftCardCode(code: string) {
  return createHash("sha256").update(normalizeCode(code)).digest("hex");
}

/**
 * Derive one stable bearer code per payment reference. Only its SHA-256 hash is stored,
 * while webhook retries can safely resend the same code without storing it in plaintext.
 */
export function generateGiftCardCode(reference: string, secret = process.env.JWT_SECRET?.trim() || ENV.cookieSecret) {
  if (!secret || secret.length < 32) throw new Error("Gift-card code signing is not configured securely.");
  const digest = createHmac("sha256", secret).update(`alpha-market-gift-card:${reference}`).digest();
  const raw = Array.from(digest.subarray(0, 12), byte => GIFT_CARD_CODE_ALPHABET[byte % GIFT_CARD_CODE_ALPHABET.length]).join("");
  return `ALPHA-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

export function isGiftCardEmailDeliveryConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim() && (process.env.RESEND_GIFT_CARD_FROM_EMAIL?.trim() || process.env.RESEND_FROM_EMAIL?.trim()));
}

function requireGiftCardEmailConfig() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_GIFT_CARD_FROM_EMAIL?.trim() || process.env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) throw new Error("Gift-card email delivery requires RESEND_API_KEY and a verified RESEND_GIFT_CARD_FROM_EMAIL sender. No payment has been started; please try again later.");
  return { apiKey, from };
}

function recordFailedAttempt(ip: string) {
  const now = Date.now();
  const current = failedRedemptionCounts.get(ip);
  const next = current && current.expiresAt > now ? { count: current.count + 1, expiresAt: current.expiresAt } : { count: 1, expiresAt: now + 3_600_000 };
  failedRedemptionCounts.set(ip, next);
  return next.count;
}

export function failedRedemptionCount(ip: string) {
  const item = failedRedemptionCounts.get(ip);
  return item && item.expiresAt > Date.now() ? item.count : 0;
}

export function checkGiftCardRedemptionRate(ip: string) {
  return failedRedemptionLimiter.consume({ key: `gift-card-redemption:ip:${ip}`, limit: 3, windowMs: 3_600_000 });
}

export async function initiateGiftCardPurchase(input: {
  userId: number;
  amount: number;
  purchaserEmail: string;
  recipientEmail: string;
  purchaserIp: string;
  returnUrlBase: string;
}) {
  if (!isValidGiftCardAmount(input.amount)) throw new Error("Enter a whole Naira amount from ₦1,000 to ₦50,000.");
  // Do not take a payment we cannot deliver to the intended recipient.
  requireGiftCardEmailConfig();
  const db = await requireDb();
  const [kyc] = await db.select({ status: kycProfiles.status }).from(kycProfiles).where(eq(kycProfiles.userId, input.userId)).limit(1);
  if (kyc?.status !== "verified") throw new Error("Gift-card purchases require a verified account.");

  const since = new Date(Date.now() - 86_400_000);
  const recent = await db.select({ count: sql<number>`count(*)` }).from(giftCardPurchases).where(and(
    sql`(${giftCardPurchases.purchaserUserId} = ${input.userId} OR ${giftCardPurchases.purchaserIp} = ${input.purchaserIp})`,
    gte(giftCardPurchases.createdAt, since),
    sql`${giftCardPurchases.status} <> 'FAILED'`,
  ));
  if (Number(recent[0]?.count ?? 0) >= 3) throw new Error("You can purchase up to 3 gift cards in a 24-hour period.");

  const reference = `ALPHA-GC-${Date.now()}-${randomBytes(4).toString("hex").toUpperCase()}`;
  const purchaserEmail = input.purchaserEmail.trim().toLowerCase();
  const recipientEmail = input.recipientEmail.trim().toLowerCase();
  await db.insert(giftCardPurchases).values({ reference, purchaserUserId: input.userId, purchaserIp: input.purchaserIp, amount: input.amount, purchaserEmail, recipientEmail });
  try {
    const returnUrl = new URL("/gift-cards", `${input.returnUrlBase.replace(/\/+$/, "")}/`);
    returnUrl.searchParams.set("giftCardRef", reference);
    return await initializeFlutterwavePayment({ email: purchaserEmail, reference, amountNaira: input.amount, redirectUrl: returnUrl.toString(), title: "Alpha Market Gift Card" });
  } catch (error) {
    await db.update(giftCardPurchases).set({ status: "FAILED" }).where(and(eq(giftCardPurchases.reference, reference), eq(giftCardPurchases.status, "PENDING")));
    throw error;
  }
}

async function sendGiftCardEmail(input: { recipientEmail: string; code: string; amount: number; reference: string }) {
  const { apiKey, from } = requireGiftCardEmailConfig();
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [input.recipientEmail],
      subject: `Your Alpha Market ${input.amount.toLocaleString("en-NG")} gift card`,
      text: `Your Alpha Market gift card is ready.\n\nCode: ${input.code}\nValue: ₦${input.amount.toLocaleString("en-NG")}\nReference: ${input.reference}\n\nRedeem your code at https://alphamarket.name.ng/gift-cards/redeem. The value is credited to Alpha Wallet Shopping Bonus, is non-refundable for cash, and may only be used as Alpha Market store credit.`,
    }),
  });
  if (!response.ok) throw new Error("Gift-card email delivery failed; the payment will remain pending until delivery can be retried.");
}

/**
 * Verify payment with Flutterwave and perform the card insert, delivery, and purchase
 * state change under a row lock. If email delivery fails, the transaction rolls back;
 * a webhook retry derives the same code from the reference and safely retries delivery.
 */
export async function issueGiftCardFromFlutterwave(input: { transactionId: string }) {
  const verified = await verifyFlutterwaveTransaction(input.transactionId);
  if (verified.status !== "successful" || verified.currency !== "NGN") {
    throw new Error("Gift-card payment verification did not confirm a successful Naira payment.");
  }
  const db = await requireDb();
  return db.transaction(async tx => {
    const [purchase] = await tx.select().from(giftCardPurchases)
      .where(eq(giftCardPurchases.reference, verified.reference))
      .for("update")
      .limit(1);
    if (!purchase) return null;
    if (verified.amountNaira !== purchase.amount) throw new Error("Gift-card payment amount did not match the stored purchase.");
    if (purchase.status === "PAID") {
      if (purchase.providerTransactionId !== verified.id) throw new Error("A second Flutterwave transaction was submitted for an already-paid gift-card purchase.");
      return null;
    }
    if (purchase.providerTransactionId && purchase.providerTransactionId !== verified.id) {
      throw new Error("A different Flutterwave transaction is already linked to this gift-card purchase.");
    }

    const code = generateGiftCardCode(purchase.reference);
    const codeHash = hashGiftCardCode(code);
    let cardId = purchase.giftCardId;
    if (!cardId) {
      const [existingCard] = await tx.select({ id: giftCards.id }).from(giftCards).where(eq(giftCards.codeHash, codeHash)).limit(1);
      if (existingCard) {
        cardId = existingCard.id;
      } else {
        const [inserted] = await tx.insert(giftCards).values({
          codeHash,
          initialBalance: purchase.amount,
          currentBalance: purchase.amount,
          purchaserEmail: purchase.purchaserEmail,
          recipientEmail: purchase.recipientEmail,
        }).$returningId();
        cardId = Number(inserted?.id);
      }
    }
    if (!Number.isSafeInteger(cardId) || cardId <= 0) throw new Error("Gift-card issuance could not be recorded.");

    // Sending while the purchase row is locked makes concurrent duplicate webhooks wait.
    // The deterministic code means a retry after a transaction failure still sends the same code.
    await sendGiftCardEmail({ recipientEmail: purchase.recipientEmail, code, amount: purchase.amount, reference: purchase.reference });
    await tx.update(giftCardPurchases).set({ status: "PAID", providerTransactionId: verified.id, giftCardId: cardId, paidAt: new Date() })
      .where(and(eq(giftCardPurchases.reference, purchase.reference), eq(giftCardPurchases.status, purchase.status)));
    return { reference: purchase.reference, amount: purchase.amount };
  });
}

export async function getGiftCardPurchaseStatus(input: { reference: string; userId: number }) {
  const db = await requireDb();
  const [purchase] = await db.select({ status: giftCardPurchases.status, amount: giftCardPurchases.amount, recipientEmail: giftCardPurchases.recipientEmail })
    .from(giftCardPurchases)
    .where(and(eq(giftCardPurchases.reference, input.reference), eq(giftCardPurchases.purchaserUserId, input.userId)))
    .limit(1);
  return purchase ?? null;
}

export async function redeemGiftCard(input: { userId: number; code: string; ip: string; turnstileToken?: string }) {
  const rate = checkGiftCardRedemptionRate(input.ip);
  if (!rate.allowed) throw new Error("Too many gift-card redemption attempts. Please try again later.");
  if (failedRedemptionCount(input.ip) >= 2) {
    if (!isTurnstileConfigured()) throw new Error("Security verification is temporarily unavailable.");
    const verified = await verifyTurnstileTokenForIp(input.ip, input.turnstileToken, GIFT_CARD_TURNSTILE_ACTION);
    if (!verified) throw new Error("Complete CAPTCHA verification before trying another code.");
  }

  const db = await requireDb();
  await ensureWalletForUser(input.userId);
  const codeHash = hashGiftCardCode(input.code);
  const result = await db.transaction(async tx => {
    const [card] = await tx.select().from(giftCards).where(eq(giftCards.codeHash, codeHash)).for("update").limit(1);
    if (!card) return { kind: "invalid" as const };

    const idempotencyKey = `gift-card-redemption-${card.id}`;
    const [existing] = await tx.select().from(walletTransactions).where(eq(walletTransactions.idempotencyKey, idempotencyKey)).limit(1);
    if (existing) {
      if (existing.userId !== input.userId) return { kind: "invalid" as const };
      const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, input.userId)).for("update").limit(1);
      return { kind: "success" as const, creditedAmount: existing.amount, bonusBalance: wallet?.bonusBalance ?? existing.balanceAfter };
    }
    if (card.status !== "ACTIVE" || card.currentBalance <= 0) return { kind: "invalid" as const };

    const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, input.userId)).for("update").limit(1);
    if (!wallet) throw new Error("Your Alpha Wallet could not be provisioned. Please try again.");
    const creditedAmount = card.currentBalance;
    const bonusBalance = wallet.bonusBalance + creditedAmount;
    if (!Number.isSafeInteger(bonusBalance) || bonusBalance > 2_147_483_647) throw new Error("Your Shopping Bonus balance is at its supported limit. Contact support before redeeming this code.");

    await tx.update(giftCards).set({ currentBalance: 0, status: "EXHAUSTED" })
      .where(and(eq(giftCards.id, card.id), eq(giftCards.status, "ACTIVE"), eq(giftCards.currentBalance, creditedAmount)));
    await tx.update(wallets).set({ bonusBalance: sql`${wallets.bonusBalance} + ${creditedAmount}` }).where(eq(wallets.id, wallet.id));
    await tx.insert(walletTransactions).values({
      walletId: wallet.id,
      userId: input.userId,
      type: "reward_bonus",
      direction: "in",
      status: "completed",
      amount: creditedAmount,
      balanceBucket: "bonus",
      balanceAfter: bonusBalance,
      reference: `gift-card-${card.id}`,
      idempotencyKey,
      description: "Gift card redeemed to Alpha Wallet Shopping Bonus",
    });
    return { kind: "success" as const, creditedAmount, bonusBalance };
  });

  if (result.kind === "invalid") {
    const attempts = recordFailedAttempt(input.ip);
    throw new Error(attempts >= 2 ? "Invalid or already-redeemed code. CAPTCHA is now required." : "That gift-card code is invalid or has already been redeemed.");
  }
  failedRedemptionCounts.delete(input.ip);
  return { creditedAmount: result.creditedAmount, bonusBalance: result.bonusBalance };
}
