import type { MarketplaceProduct } from "@shared/marketplace";

const FLASH_FINDS_LIMIT = 8;

/** Use only published marketplace listings; never fall back to static showcase/demo products. */
export function selectFlashFinds(products: readonly MarketplaceProduct[] | undefined): MarketplaceProduct[] {
  return (products ?? []).slice(0, FLASH_FINDS_LIMIT).map(product => ({
    ...product,
    badge: "Flash find",
  }));
}
