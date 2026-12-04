import { describe, expect, it } from "vitest";
import { MARKETPLACE_PRODUCTS, type MarketplaceProduct } from "@shared/marketplace";
import { selectFlashFinds } from "./flashFinds";

const liveProduct = (id: string): MarketplaceProduct => ({
  id: `official-${id}`,
  title: `Published listing ${id}`,
  vendor: "Alpha Collective Official",
  category: "Gadgets",
  price: 12_000,
  imageUrl: `https://cdn.example.com/${id}.webp`,
  description: "An active published marketplace listing.",
  detail: "An active published marketplace listing.",
});

describe("Flash Finds catalog selection", () => {
  it("uses only supplied published products and labels them as Flash finds", () => {
    const selected = selectFlashFinds([liveProduct("a"), liveProduct("b")]);

    expect(selected.map(product => product.id)).toEqual(["official-a", "official-b"]);
    expect(selected.every(product => product.badge === "Flash find")).toBe(true);
    expect(selected.some(product => MARKETPLACE_PRODUCTS.some(mock => mock.id === product.id))).toBe(false);
  });

  it("does not fall back to static showcase products when live data is missing or empty", () => {
    expect(selectFlashFinds(undefined)).toEqual([]);
    expect(selectFlashFinds([])).toEqual([]);
  });

  it("limits the section to eight live products", () => {
    expect(selectFlashFinds(Array.from({ length: 10 }, (_, index) => liveProduct(String(index))))).toHaveLength(8);
  });
});
