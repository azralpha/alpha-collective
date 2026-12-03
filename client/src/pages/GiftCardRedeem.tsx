import MarketplaceShell from "@/components/MarketplaceShell";
import GiftCardSection from "@/components/GiftCardSection";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { Link } from "wouter";

export default function GiftCardRedeem() {
  const { isAuthenticated, loading } = useAuth();
  return <MarketplaceShell><div className="page-shell">
    <section className="kyc-hero"><span className="eyebrow">Alpha Wallet</span><h1 className="page-title">Redeem a Gift Card.</h1><p>Enter your code to credit Shopping Bonus to your wallet. Use it through Alpha Wallet at checkout; Shopping Bonus is not withdrawable.</p><Link href="/gift-cards" className="button button-secondary mt-4">Explore gift cards <ArrowRight size={16} /></Link></section>
    {loading ? <p className="loading-line mt-5">Checking your account…</p> : !isAuthenticated ? <section className="sign-in-card mt-5"><ShieldCheck size={30} /><h2>Sign in to redeem your code.</h2><p>Shopping Bonus will be credited to the signed-in account’s Alpha Wallet.</p><button className="button button-primary" onClick={() => startLogin()}>Sign in to continue</button></section> : <GiftCardSection mode="redeem" />}
    <p className="mt-5 text-sm text-slate-600">Want to send someone a card? <Link className="text-link" href="/gift-cards">Buy a gift card <ArrowRight size={14} /></Link></p>
  </div></MarketplaceShell>;
}
