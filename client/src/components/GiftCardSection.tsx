import { trpc } from "@/lib/trpc";
import { formatNaira } from "@shared/marketplace";
import { GIFT_CARD_TURNSTILE_ACTION } from "@shared/const";
import CloudflareTurnstile from "@/components/CloudflareTurnstile";
import PremiumGiftCard from "@/components/PremiumGiftCard";
import { Gift, LockKeyhole, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const cards = [{ amount: 1_000 }, { amount: 10_000 }, { amount: 50_000 }];
type GiftCardMode = "all" | "purchase" | "redeem";

export default function GiftCardSection({ mode = "all" }: { mode?: GiftCardMode }) {
  const [recipientEmail, setRecipientEmail] = useState("");
  const [selectedAmount, setSelectedAmount] = useState(10_000);
  const [showPurchase, setShowPurchase] = useState(false);
  const [showRedeem, setShowRedeem] = useState(false);
  const [code, setCode] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [challengeVersion, setChallengeVersion] = useState(0);
  const utils = trpc.useUtils();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim());
  const resetRedeem = () => { setCode(""); setTurnstileToken(null); setCaptchaRequired(false); setChallengeVersion(version => version + 1); };
  const closeRedeemDialog = () => { setShowRedeem(false); resetRedeem(); };

  const purchase = trpc.giftCards.initiatePurchase.useMutation({ onSuccess: result => window.location.assign(result.authorizationUrl), onError: error => toast.error(error.message) });
  const redeem = trpc.giftCards.redeem.useMutation({
    onSuccess: async result => {
      setShowRedeem(false);
      resetRedeem();
      await utils.marketplace.wallet.dashboard.invalidate();
      toast.success(`${formatNaira(result.creditedAmount)} added to Shopping Bonus. New balance: ${formatNaira(result.bonusBalance)}.`);
    },
    onError: error => {
      if (/captcha|security verification/i.test(error.message)) { setCaptchaRequired(true); setTurnstileToken(null); setChallengeVersion(version => version + 1); }
      toast.error(error.message);
    },
  });
  const showPurchaseContent = mode !== "redeem";
  const showRedeemContent = mode !== "purchase";

  return <section className="mt-5 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-amber-50 p-5 shadow-sm">
    <div className="flex items-start justify-between gap-3"><div><span className="eyebrow text-emerald-800">Digital gifting</span><h2 className="mt-1 text-lg font-extrabold text-emerald-950">{mode === "redeem" ? "Redeem a gift card." : "Make a moment feel personal."}</h2><p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">{mode === "redeem" ? "Redeem your code to add Shopping Bonus to your Alpha Wallet. Spend it at checkout; it is not withdrawable." : "Choose an Alpha Market gift-card value. After secure payment, the card is delivered to the recipient by email."}</p></div><Gift className="text-amber-700" size={24} /></div>
    {showPurchaseContent ? <>
      <div className="gift-card-carousel" aria-label="Gift card amounts">{cards.map(card => <button type="button" key={card.amount} onClick={() => setSelectedAmount(card.amount)} aria-pressed={selectedAmount === card.amount} className={`rounded-2xl ${selectedAmount === card.amount ? "ring-2 ring-emerald-600 ring-offset-2" : ""}`}><PremiumGiftCard amount={card.amount} /></button>)}</div>
      <div className="mt-3 flex flex-wrap gap-2"><button className="button button-primary" type="button" onClick={() => setShowPurchase(true)}>Buy Gift Card</button>{mode === "all" ? <button className="button button-secondary" type="button" onClick={() => setShowRedeem(true)}>Redeem Code</button> : null}</div>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500"><LockKeyhole size={13} /> Gift-card redemption adds non-withdrawable Shopping Bonus to the recipient’s Alpha Wallet.</p>
    </> : null}
    {showRedeemContent && mode === "redeem" ? <div className="mt-4"><button className="button button-primary" type="button" onClick={() => setShowRedeem(true)}>Redeem Gift Card Code</button></div> : null}
    {showPurchase && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="gift-card-purchase-title"><div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"><div className="flex items-start justify-between"><div><span className="eyebrow">Secure checkout</span><h3 id="gift-card-purchase-title" className="mt-1 text-lg font-extrabold">Buy a {formatNaira(selectedAmount)} gift card</h3></div><button className="icon-only-button" aria-label="Close purchase dialog" onClick={() => setShowPurchase(false)}><X size={18} /></button></div><label className="mt-5 block text-sm font-semibold text-slate-800">Recipient email<input className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3" type="email" value={recipientEmail} onChange={event => setRecipientEmail(event.target.value)} placeholder="recipient@example.com" required /></label><p className="mt-3 text-xs leading-5 text-slate-500">You must be signed in to a KYC-verified account to purchase. Flutterwave may request 3D Secure bank authentication before payment completes.</p><button className="button button-primary mt-4 w-full" disabled={purchase.isPending || !validEmail} onClick={() => purchase.mutate({ amount: selectedAmount, recipientEmail: recipientEmail.trim() })}>{purchase.isPending ? "Opening secure checkout…" : "Continue to Flutterwave"}</button></div></div>}
    {showRedeem && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="gift-card-redeem-title"><div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"><div className="flex items-start justify-between"><div><span className="eyebrow">Shopping Bonus</span><h3 id="gift-card-redeem-title" className="mt-1 text-lg font-extrabold">Redeem your code</h3></div><button className="icon-only-button" aria-label="Close redeem dialog" onClick={closeRedeemDialog}><X size={18} /></button></div><p className="mt-2 text-sm text-slate-600">Successful redemption credits Shopping Bonus to your Alpha Wallet. Spend it via Alpha Wallet at checkout. Shopping Bonus is not withdrawable.</p><label className="mt-5 block text-sm font-semibold text-slate-800">Gift-card code<input className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3 uppercase" value={code} onChange={event => setCode(event.target.value)} placeholder="ALPHA-9821-K89X-3300" required /></label>{captchaRequired ? <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><p className="font-semibold">Security check</p><div className="mt-2"><CloudflareTurnstile action={GIFT_CARD_TURNSTILE_ACTION} onToken={setTurnstileToken} resetKey={challengeVersion} /></div><small className="mt-1 block text-xs">A security check is required after two failed code attempts.</small></div> : null}<button className="button button-primary mt-4 w-full" disabled={redeem.isPending || !code.trim() || (captchaRequired && !turnstileToken)} onClick={() => redeem.mutate({ code: code.trim(), turnstileToken: captchaRequired ? turnstileToken ?? undefined : undefined })}>{redeem.isPending ? "Checking code…" : "Redeem to Alpha Wallet"}</button></div></div>}
  </section>;
}
