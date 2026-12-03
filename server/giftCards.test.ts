import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  ensureWalletForUser: vi.fn(),
  isTurnstileConfigured: vi.fn(),
  verifyTurnstileTokenForIp: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: mocks.getDb, ensureWalletForUser: mocks.ensureWalletForUser }));
vi.mock("./turnstile", () => ({
  isTurnstileConfigured: mocks.isTurnstileConfigured,
  verifyTurnstileTokenForIp: mocks.verifyTurnstileTokenForIp,
}));

import { GIFT_CARD_TURNSTILE_ACTION } from "@shared/const";
import { generateGiftCardCode, hashGiftCardCode, redeemGiftCard } from "./giftCards";

type DbFixture = { db: { transaction: ReturnType<typeof vi.fn> }; tx: { select: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; insert: ReturnType<typeof vi.fn> } };

function installDatabase(selectionResults: unknown[][]): DbFixture {
  let selectionIndex = 0;
  const tx = {
    select: vi.fn(() => {
      const result = selectionResults[selectionIndex++] ?? [];
      const query: Record<string, unknown> = {};
      query.from = vi.fn(() => query);
      query.where = vi.fn(() => query);
      query.for = vi.fn(() => query);
      query.limit = vi.fn().mockResolvedValue(result);
      return query;
    }),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue([]) })) })),
    insert: vi.fn(() => ({ values: vi.fn().mockResolvedValue([]) })),
  };
  const db = { transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)) };
  mocks.getDb.mockResolvedValue(db);
  mocks.ensureWalletForUser.mockResolvedValue({ id: 5, userId: 42, bonusBalance: 700 });
  return { db, tx };
}

const invalidCode = "ALPHA-0000-0000-0000";
async function tryInvalidCode(ip: string, turnstileToken?: string) {
  return redeemGiftCard({ userId: 42, code: invalidCode, ip, turnstileToken });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isTurnstileConfigured.mockReturnValue(true);
  mocks.verifyTurnstileTokenForIp.mockResolvedValue(false);
});

describe("gift-card code generation", () => {
  it("derives a stable, formatted bearer code per purchase reference without storing plaintext", () => {
    const first = generateGiftCardCode("ALPHA-GC-123", "x".repeat(40));
    expect(first).toMatch(/^ALPHA-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(generateGiftCardCode("ALPHA-GC-123", "x".repeat(40))).toBe(first);
    expect(generateGiftCardCode("ALPHA-GC-124", "x".repeat(40))).not.toBe(first);
    expect(hashGiftCardCode(first)).toHaveLength(64);
    expect(() => generateGiftCardCode("ALPHA-GC-123", "short")).toThrow("not configured securely");
  });
});

describe("gift-card redemption Turnstile", () => {
  it("requires server verification only after two failed code attempts", async () => {
    const ip = "198.51.100.41";
    const database = installDatabase([[], []]);

    await expect(tryInvalidCode(ip)).rejects.toThrow("That gift-card code is invalid");
    await expect(tryInvalidCode(ip)).rejects.toThrow("Invalid or already-redeemed code. CAPTCHA is now required.");
    expect(mocks.verifyTurnstileTokenForIp).not.toHaveBeenCalled();

    await expect(tryInvalidCode(ip)).rejects.toThrow("Complete CAPTCHA verification before trying another code.");
    expect(mocks.verifyTurnstileTokenForIp).toHaveBeenCalledWith(ip, undefined, GIFT_CARD_TURNSTILE_ACTION);
    expect(database.db.transaction).toHaveBeenCalledTimes(2);
  });

  it("fails closed when the server Turnstile configuration is missing", async () => {
    const ip = "198.51.100.42";
    installDatabase([[], []]);

    await expect(tryInvalidCode(ip)).rejects.toThrow("That gift-card code is invalid");
    await expect(tryInvalidCode(ip)).rejects.toThrow("CAPTCHA is now required");
    mocks.isTurnstileConfigured.mockReturnValue(false);

    await expect(tryInvalidCode(ip, "challenge-token")).rejects.toThrow("Security verification is temporarily unavailable.");
    expect(mocks.verifyTurnstileTokenForIp).not.toHaveBeenCalled();
  });

  it("requires successful Turnstile verification, then atomically credits the full card as non-withdrawable bonus", async () => {
    const ip = "198.51.100.43";
    const code = "ALPHA-1234-5678-90AB";
    const card = { id: 9, codeHash: hashGiftCardCode(code), currentBalance: 1_500, status: "ACTIVE" };
    const wallet = { id: 5, userId: 42, bonusBalance: 700 };
    const database = installDatabase([[], [], [card], [], [wallet]]);
    mocks.verifyTurnstileTokenForIp.mockResolvedValue(true);

    await expect(tryInvalidCode(ip)).rejects.toThrow("That gift-card code is invalid");
    await expect(tryInvalidCode(ip)).rejects.toThrow("CAPTCHA is now required");

    await expect(redeemGiftCard({ userId: 42, code, ip, turnstileToken: "challenge-token" })).resolves.toEqual({
      creditedAmount: 1_500,
      bonusBalance: 2_200,
    });
    expect(mocks.verifyTurnstileTokenForIp).toHaveBeenCalledWith(ip, "challenge-token", GIFT_CARD_TURNSTILE_ACTION);
    expect(mocks.ensureWalletForUser).toHaveBeenCalledWith(42);
    expect(database.db.transaction).toHaveBeenCalledTimes(3);
    expect(database.tx.update).toHaveBeenCalledTimes(2);
    expect(database.tx.insert).toHaveBeenCalledTimes(1);
    expect(database.tx.insert.mock.results[0]?.value.values).toHaveBeenCalledWith(expect.objectContaining({
      userId: 42,
      type: "reward_bonus",
      direction: "in",
      status: "completed",
      amount: 1_500,
      balanceBucket: "bonus",
      balanceAfter: 2_200,
      reference: "gift-card-9",
      idempotencyKey: "gift-card-redemption-9",
    }));
  });

  it("returns the original success after a retry without crediting the gift card twice", async () => {
    const code = "ALPHA-ABCD-EFGH-JK23";
    const card = { id: 17, codeHash: hashGiftCardCode(code), currentBalance: 0, status: "EXHAUSTED" };
    const transaction = { id: 91, userId: 42, amount: 10_000, balanceAfter: 10_700 };
    const wallet = { id: 5, userId: 42, bonusBalance: 12_300 };
    const database = installDatabase([[card], [transaction], [wallet]]);

    await expect(redeemGiftCard({ userId: 42, code, ip: "198.51.100.44" })).resolves.toEqual({
      creditedAmount: 10_000,
      bonusBalance: 12_300,
    });
    expect(database.tx.update).not.toHaveBeenCalled();
    expect(database.tx.insert).not.toHaveBeenCalled();
  });

  it("does not disclose or re-credit a card redeemed by a different user", async () => {
    const code = "ALPHA-ABCD-EFGH-JK24";
    const card = { id: 18, codeHash: hashGiftCardCode(code), currentBalance: 0, status: "EXHAUSTED" };
    const transaction = { id: 92, userId: 777, amount: 10_000, balanceAfter: 10_000 };
    const database = installDatabase([[card], [transaction]]);

    await expect(redeemGiftCard({ userId: 42, code, ip: "198.51.100.45" })).rejects.toThrow("invalid or has already been redeemed");
    expect(database.tx.update).not.toHaveBeenCalled();
    expect(database.tx.insert).not.toHaveBeenCalled();
  });
});
