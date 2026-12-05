import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  ensureWalletForUser: vi.fn(),
  initializeFlutterwavePayment: vi.fn(),
  verifyFlutterwaveTransaction: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: mocks.getDb, ensureWalletForUser: mocks.ensureWalletForUser }));
vi.mock("./flutterwave", () => ({
  initializeFlutterwavePayment: mocks.initializeFlutterwavePayment,
  verifyFlutterwaveTransaction: mocks.verifyFlutterwaveTransaction,
}));

import { giftCardPurchases, giftCards } from "../drizzle/schema";
import { generateGiftCardCode, GIFT_CARD_AMOUNTS, hashGiftCardCode, initiateGiftCardPurchase, isValidGiftCardAmount, issueGiftCardFromFlutterwave } from "./giftCards";

const purchaseInput = (amount: number) => ({
  userId: 42,
  amount,
  purchaserEmail: "buyer@example.test",
  recipientEmail: "recipient@example.test",
  purchaserIp: "198.51.100.88",
  returnUrlBase: "https://alphamarket.name.ng",
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "test-signing-secret-that-is-more-than-32-characters");
  vi.stubEnv("RESEND_API_KEY", "resend-test-key");
  vi.stubEnv("RESEND_FROM_EMAIL", "Alpha Market <giftcards@example.test>");
  vi.stubEnv("RESEND_GIFT_CARD_FROM_EMAIL", "Alpha Market Team <team@alphamarket.name.ng>");
  mocks.initializeFlutterwavePayment.mockImplementation(async (input: { reference: string }) => ({ authorizationUrl: "https://checkout.flutterwave.test/pay", reference: input.reference }));
  mocks.verifyFlutterwaveTransaction.mockResolvedValue({ id: "fw-tx-901", reference: "ALPHA-GC-100-ABCD1234", status: "successful", amountNaira: 10_000, currency: "NGN" });
});

function makePurchase(overrides: Partial<typeof purchaseFixture> = {}) {
  return { ...purchaseFixture, ...overrides };
}
const purchaseFixture = {
  id: 1,
  reference: "ALPHA-GC-100-ABCD1234",
  purchaserUserId: 42,
  purchaserIp: "198.51.100.88",
  amount: 10_000,
  purchaserEmail: "buyer@example.test",
  recipientEmail: "recipient@example.test",
  status: "PENDING" as const,
  providerTransactionId: null as string | null,
  giftCardId: null as number | null,
  createdAt: new Date("2026-12-03T00:00:00.000Z"),
  paidAt: null as Date | null,
};

function installPurchaseDatabase() {
  const selectionResults: unknown[][] = [[{ status: "verified" }], [{ count: 0 }]];
  const insertedPurchaseValues: unknown[] = [];
  const database = {
    select: vi.fn(() => {
      const result = selectionResults.shift() ?? [];
      const query: Record<string, unknown> = {};
      query.from = vi.fn(() => query);
      query.where = vi.fn(() => query);
      query.limit = vi.fn().mockResolvedValue(result);
      return query;
    }),
    insert: vi.fn(() => ({ values: vi.fn((values: unknown) => { insertedPurchaseValues.push(values); return Promise.resolve([]); }) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue([]) })) })),
  };
  mocks.getDb.mockResolvedValue(database);
  return { database, insertedPurchaseValues };
}

function installIssuanceDatabase(purchase: ReturnType<typeof makePurchase>) {
  const insertedCards: unknown[] = [];
  const updates: Array<{ table: unknown; values: unknown }> = [];
  const tx = {
    select: vi.fn(() => {
      let table: unknown;
      const query: Record<string, unknown> = {};
      query.from = vi.fn((value: unknown) => { table = value; return query; });
      query.where = vi.fn(() => query);
      query.for = vi.fn(() => query);
      query.limit = vi.fn().mockImplementation(() => Promise.resolve(table === giftCardPurchases ? [purchase] : []));
      return query;
    }),
    insert: vi.fn((table: unknown) => ({ values: vi.fn((values: unknown) => {
      insertedCards.push({ table, values });
      return { $returningId: vi.fn().mockResolvedValue([{ id: 55 }]) };
    }) })),
    update: vi.fn((table: unknown) => ({ set: vi.fn((values: unknown) => {
      updates.push({ table, values });
      return { where: vi.fn().mockResolvedValue([]) };
    }) })),
  };
  const database = { transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)) };
  mocks.getDb.mockResolvedValue(database);
  return { database, tx, insertedCards, updates };
}

describe("gift-card amount validation", () => {
  it("accepts the six selectable amounts and whole-Naira custom values from ₦1,000 to ₦50,000", () => {
    expect(GIFT_CARD_AMOUNTS).toEqual([1_000, 2_000, 5_000, 10_000, 20_000, 50_000]);
    for (const amount of GIFT_CARD_AMOUNTS) expect(isValidGiftCardAmount(amount)).toBe(true);
    expect(isValidGiftCardAmount(1_001)).toBe(true);
    expect(isValidGiftCardAmount(17_500)).toBe(true);
    expect(isValidGiftCardAmount(1_000)).toBe(true);
    expect(isValidGiftCardAmount(50_000)).toBe(true);
  });

  it.each([999, 50_001, 1_000.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])("rejects invalid amount %s", amount => {
    expect(isValidGiftCardAmount(amount)).toBe(false);
  });
});

describe("gift-card purchase initialization", () => {
  it("refuses to start payment when gift-card email delivery is not configured", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const { database } = installPurchaseDatabase();
    await expect(initiateGiftCardPurchase(purchaseInput(10_000))).rejects.toThrow("No payment has been started");
    expect(database.select).not.toHaveBeenCalled();
    expect(mocks.initializeFlutterwavePayment).not.toHaveBeenCalled();
  });

  it("requires KYC and creates a Flutterwave checkout returning to the owned purchase-status route", async () => {
    const { database, insertedPurchaseValues } = installPurchaseDatabase();
    const result = await initiateGiftCardPurchase({ ...purchaseInput(10_000), purchaserEmail: " Buyer@Example.Test ", recipientEmail: " Recipient@Example.Test ", returnUrlBase: "https://alphamarket.name.ng/" });

    expect(database.select).toHaveBeenCalledTimes(2);
    expect(insertedPurchaseValues[0]).toEqual(expect.objectContaining({
      purchaserEmail: "buyer@example.test",
      recipientEmail: "recipient@example.test",
      purchaserUserId: 42,
      amount: 10_000,
    }));
    expect(result.authorizationUrl).toBe("https://checkout.flutterwave.test/pay");
    const providerInput = mocks.initializeFlutterwavePayment.mock.calls[0]?.[0] as { redirectUrl: string; reference: string; email: string; amountNaira: number };
    const returnUrl = new URL(providerInput.redirectUrl);
    expect(returnUrl.origin).toBe("https://alphamarket.name.ng");
    expect(returnUrl.pathname).toBe("/gift-cards");
    expect(returnUrl.searchParams.get("giftCardRef")).toBe(result.reference);
    expect(providerInput.email).toBe("buyer@example.test");
  });

  it("passes a custom amount unchanged into the stored purchase and Flutterwave request", async () => {
    const amount = 17_500;
    const { insertedPurchaseValues } = installPurchaseDatabase();
    await initiateGiftCardPurchase(purchaseInput(amount));

    expect(insertedPurchaseValues[0]).toEqual(expect.objectContaining({ amount }));
    expect(mocks.initializeFlutterwavePayment).toHaveBeenCalledWith(expect.objectContaining({ amountNaira: amount }));
  });

  it("rejects invalid amounts before touching the database or payment provider", async () => {
    await expect(initiateGiftCardPurchase(purchaseInput(999))).rejects.toThrow("whole Naira amount");
    await expect(initiateGiftCardPurchase(purchaseInput(50_001))).rejects.toThrow("whole Naira amount");
    await expect(initiateGiftCardPurchase(purchaseInput(1_000.5))).rejects.toThrow("whole Naira amount");
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.initializeFlutterwavePayment).not.toHaveBeenCalled();
  });
});

describe("Flutterwave gift-card issuance", () => {
  it("independently verifies payment, issues a hashed card, emails the chosen custom value, and marks paid", async () => {
    const amount = 17_500;
    const purchase = makePurchase({ amount });
    mocks.verifyFlutterwaveTransaction.mockResolvedValue({ id: "fw-tx-901", reference: purchase.reference, status: "successful", amountNaira: amount, currency: "NGN" });
    const { database, insertedCards, updates } = installIssuanceDatabase(purchase);
    const fetchMock = vi.fn().mockResolvedValue(new Response("{\"id\":\"email-1\"}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(issueGiftCardFromFlutterwave({ transactionId: "fw-tx-901" })).resolves.toEqual({ reference: purchase.reference, amount });

    expect(mocks.verifyFlutterwaveTransaction).toHaveBeenCalledWith("fw-tx-901");
    expect(database.transaction).toHaveBeenCalledTimes(1);
    expect(insertedCards).toHaveLength(1);
    const inserted = insertedCards[0] as { table: unknown; values: { codeHash: string; currentBalance: number; initialBalance: number } };
    const code = generateGiftCardCode(purchase.reference);
    expect(inserted.table).toBe(giftCards);
    expect(inserted.values).toEqual(expect.objectContaining({ codeHash: hashGiftCardCode(code), currentBalance: amount, initialBalance: amount }));
    const emailPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { from: string; to: string[]; subject: string; text: string };
    expect(emailPayload.from).toBe("Alpha Market Team <team@alphamarket.name.ng>");
    expect(emailPayload.to).toEqual(["recipient@example.test"]);
    expect(emailPayload.subject).toContain("17,500");
    expect(emailPayload.text).toContain(`Value: ₦17,500`);
    expect(emailPayload.text).toContain(`Code: ${code}`);
    expect(updates).toContainEqual({ table: giftCardPurchases, values: expect.objectContaining({ status: "PAID", providerTransactionId: "fw-tx-901", giftCardId: 55 }) });
  });

  it("does not issue a card if Flutterwave reports an amount mismatch", async () => {
    mocks.verifyFlutterwaveTransaction.mockResolvedValue({ id: "fw-tx-901", reference: purchaseFixture.reference, status: "successful", amountNaira: 9_999, currency: "NGN" });
    const { insertedCards } = installIssuanceDatabase(makePurchase());
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(issueGiftCardFromFlutterwave({ transactionId: "fw-tx-901" })).rejects.toThrow("amount did not match");
    expect(insertedCards).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not email or issue a duplicate when Flutterwave retries an already-paid purchase", async () => {
    const paid = makePurchase({ status: "PAID", providerTransactionId: "fw-tx-901", giftCardId: 55, paidAt: new Date() });
    const { insertedCards } = installIssuanceDatabase(paid);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(issueGiftCardFromFlutterwave({ transactionId: "fw-tx-901" })).resolves.toBeNull();
    expect(insertedCards).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves the purchase pending if recipient email delivery fails", async () => {
    const { insertedCards, updates } = installIssuanceDatabase(makePurchase());
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 })));

    await expect(issueGiftCardFromFlutterwave({ transactionId: "fw-tx-901" })).rejects.toThrow("payment will remain pending");
    expect(insertedCards).toHaveLength(1);
    expect(updates).toHaveLength(0);
  });
});
