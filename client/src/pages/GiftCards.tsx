import MarketplaceShell from "@/components/MarketplaceShell";
import GiftCardSection from "@/components/GiftCardSection";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { formatNaira } from "@shared/marketplace";
import { ArrowRight, CheckCircle2, Clock3, Gift, ShieldCheck, XCircle } from "lucide-react";
import { Link, useLocation } from "wouter";

export default function GiftCards() {
  const { isAuthenticated, loading } = useAuth();
  const [location] = useLocation();
  const kyc = trpc.marketplace.kyc.status.useQuery(undefined, { enabled: isAuthenticated });
  const reference = new URLSearchParams(location.split("?")[1] ?? "").get("giftCardRef")?.trim() ?? "";
  const status = trpc.giftCards.purchaseStatus.useQuery({ reference }, { enabled: isAuthenticated && Boolean(reference), refetchInterval: query => query.state.data?.status === "PENDING" ? 4500 : false });
  return <MarketplaceShell><div className="page-shell">
    <section className="kyc-hero"><span className="eyebrow"><Gift size={15} /> Digital gifting</span><h1 className="page-title">Alpha Market Gift Cards.</h1><p>Send a thoughtful gift in minutes. Choose a value, pay securely, and we’ll email the gift card to its recipient.</p><div className="mt-4 flex flex-wrap gap-3"><Link href="/gift-cards/redeem" className="button button-secondary">Redeem a code <ArrowRight size={16} /></Link></div></section>
    {reference ? <section className="summary-card mt-5" aria-live="polite"><span className="eyebrow">Payment confirmation</span>{loading ? <p className="loading-line">Checking your payment status…</p> : !isAuthenticated ? <div><h2>Sign in to view this payment.</h2><p>Payment details are only available to the signed-in purchaser.</p><button className="button button-primary" onClick={() => startLogin()}>Sign in <ArrowRight size={16} /></button></div> : status.isLoading ? <p className="loading-line">Checking your payment status…</p> : status.error ? <p className="form-error">We couldn’t verify this payment reference for your account.</p> : status.data?.status === "PENDING" ? <div className="flex items-center gap-3"><Clock3 /><div><h2>Payment is processing.</h2><p>We’ll refresh this status automatically. No additional payment is being started.</p></div></div> : status.data?.status === "PAID" ? <div className="flex items-center gap-3"><CheckCircle2 className="text-emerald-700" /><div><h2>Gift card payment confirmed.</h2><p>{formatNaira(status.data.amount)} gift card for {status.data.recipientEmail} is paid. Delivery will be sent to the recipient by email.</p></div></div> : status.data?.status === "FAILED" ? <div className="flex items-center gap-3"><XCircle className="text-rose-700" /><div><h2>Payment was not completed.</h2><p>No gift card was issued. You can try again when ready.</p></div></div> : null}</section> : null}
    {loading ? <p className="loading-line mt-5">Checking your account…</p> : !isAuthenticated ? <section className="sign-in-card mt-5"><ShieldCheck size={30} /><h2>Sign in to buy a gift card.</h2><p>Purchases are linked to your Alpha Market account so payment status can be securely confirmed.</p><button className="button button-primary" onClick={() => startLogin()}>Sign in to continue</button></section> : kyc.isLoading ? <p className="loading-line mt-5">Checking purchase eligibility…</p> : kyc.data?.status !== "verified" ? <section className="sign-in-card mt-5"><ShieldCheck size={30} /><h2>Verify your account before purchasing.</h2><p>Gift-card purchases require a KYC-verified Alpha Market account.</p><Link className="button button-primary" href="/kyc">Continue to KYC verification <ArrowRight size={16} /></Link></section> : <GiftCardSection mode="purchase" />}
    <p className="mt-5 text-sm text-slate-600">Already have a gift-card code? <Link className="text-link" href="/gift-cards/redeem">Redeem it for Shopping Bonus <ArrowRight size={14} /></Link></p>
  </div></MarketplaceShell>;
}
