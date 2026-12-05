import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("native Alpha AI Support shell", () => {
  it("replaces Tawk with the reusable chat UI and clear privacy guidance", () => {
    const shell = readFileSync(new URL("../client/src/components/MarketplaceShell.tsx", import.meta.url), "utf8");
    const support = readFileSync(new URL("../client/src/components/AlphaAiSupport.tsx", import.meta.url), "utf8");
    const html = readFileSync(new URL("../client/index.html", import.meta.url), "utf8");
    expect(shell).toContain("AlphaAiSupport");
    expect(support).toContain("AIChatBox");
    expect(support).toContain("Do not share card details, PINs, passwords, bank details, or IDs.");
    expect(support).toContain("ALPHA_SUPPORT_EMAIL_HREF");
    expect(support).toContain("Need a person?");
    expect(support).toContain("temporarily unable to respond");
    expect(shell).toContain("ALPHA_SUPPORT_EMAIL_HREF");
    expect(html).not.toMatch(/tawk/i);
  });

  it("places the support email directly after the WhatsApp contact in the footer", () => {
    const shell = readFileSync(new URL("../client/src/components/MarketplaceShell.tsx", import.meta.url), "utf8");
    const footerLinks = shell.slice(shell.indexOf('<div className="footer-links">'), shell.indexOf("<NewsletterSubscribe />"));
    expect(footerLinks.indexOf("WhatsApp support")).toBeGreaterThanOrEqual(0);
    expect(footerLinks.indexOf("ALPHA_SUPPORT_EMAIL_HREF")).toBeGreaterThan(footerLinks.indexOf("WhatsApp support"));
  });
});
