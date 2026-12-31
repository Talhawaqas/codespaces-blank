"use client";

// src/app/business/ActivationRequestModal.js
//
// The package activation request form (founder decision, 15 Nov 2026): no card checkout. A company
// owner/admin picks a package, fills in how to reach them and how they will pay (NayaPay or bank
// transfer, for USD and PKR alike), and POSTs /api/orgs/billing/activation-request. The team is
// emailed (filed into the contact@ mailbox's Customers folder) and contacts the company.

import { useEffect, useState } from "react";
import { ELITE, eliteSetupFee, formatMoney } from "../../lib/regionalPricing";

// Taking one level puts the other one back, and extras go with the level they belong to.
const SWAP = { codeTeam: ["codeDevops", "codeDevopsDevs"], codeDevops: ["codeTeam", "codeTeamDevs"] };
function pickAddOn(all, id, on) { const next = { ...all, [id]: on }; for (const k of on ? SWAP[id] || [] : id in SWAP ? [`${id}Devs`] : []) delete next[k]; return next; }

const field = "w-full bg-[var(--inaya-input,transparent)] border border-[var(--inaya-overlay-15)] rounded-xl px-3 py-2 text-sm text-[var(--inaya-text-primary)] placeholder-[#8a96ab]";

export default function ActivationRequestModal({ orgId, plan, extraUsers: askedExtra = 0, pilot = false, onClose, onDone, initialMessage = "", addOns: askedAddOns = null, commerce = null, interval: askedInterval = "month", quoteRef = null }) {
  const [form, setForm] = useState({ name: "", phone: "", companySize: "", preferredContact: "whatsapp", paymentMethod: "bank_transfer", message: initialMessage || "", referralCode: "" });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const isPkr = plan.currency === "PKR";
  // Elite: the company says how many users it needs, and sees the price and setup fee for that number.
  const isElite = plan.id === "elite"; const [users, setUsers] = useState(String(ELITE.users + askedExtra));
  const usersOk = !isElite || (/^\d+$/.test(users) && Number(users) >= ELITE.users && Number(users) <= ELITE.maxUsers);
  const extraUsers = isElite ? (usersOk ? Number(users) - ELITE.users : 0) : askedExtra;
  const extraPrice = isElite ? (plan.tiers[1].monthly - plan.tiers[0].monthly) / (plan.tiers[1].users - plan.tiers[0].users) : 0;
  // Companies in Pakistan choose monthly or yearly here; the pilot offer is for a first yearly payment (src/lib/pkPricing.js).
  const [interval, setBilling] = useState(askedInterval === "year" ? "year" : "month");
  const yearly = isPkr && interval === "year"; const inPilot = yearly && pilot && !!plan.pilotYearly;
  const price = yearly
    ? `${formatMoney("PKR", inPilot ? plan.pilotYearly : plan.priceYearly)} ${inPilot ? "for the first year" : "/ year"}`
    : `${formatMoney(plan.currency || "USD", plan.priceMonthly)} / month`;

  // Add-ons sold on this package (src/lib/addOns.js: Professional, and Power BI on Business): catalogue in the company's currency, pre-filled with what it already has.
  const base = plan.base || plan.id; const sellsAddOns = ["professional", "business", "enterprise"].includes(base); // Business ERP sells the add-ons of Business
  const [catalogue, setCatalogue] = useState(null); const [businessMonthly, setBusinessMonthly] = useState(null); const [addOns, setAddOns] = useState({});
  useEffect(() => {
    if (!sellsAddOns) return;
    // Both answers first, then the list appears: what the company already has used to arrive late and wipe out the ticks made in the meantime.
    let gone = false; const read = (url) => fetch(url, { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([read(`/api/orgs/billing/plans${orgId ? `?orgId=${orgId}` : ""}`), orgId ? read(`/api/orgs/billing?orgId=${orgId}`) : null]).then(([d, mine]) => {
      if (gone) return; setAddOns(askedAddOns && Object.keys(askedAddOns).length ? askedAddOns : mine?.plan?.id === base && mine.plan.addOns ? mine.plan.addOns : {});
      setCatalogue((d?.addOns?.items || []).filter((a) => (a.plans || ["professional"]).includes(base) && (!a.only || a.only === plan.id))); setBusinessMonthly(d?.plans?.find((p) => p.id === "business")?.priceMonthly ?? null);
    });
    return () => { gone = true; };
  }, [plan.id, base, sellsAddOns, orgId]);
  const money = (n) => formatMoney(plan.currency || "USD", n);
  const addOnTotal = (catalogue || []).reduce((sum, a) => sum + (a.perUnit ? Number(addOns[a.id] || 0) : addOns[a.id] ? 1 : 0) * a.priceMonthly, 0);
  const total = plan.priceMonthly + addOnTotal + extraUsers * extraPrice;
  // Yearly in rupees: 10 months for the package, extra users and add-ons; the pilot offer takes 30% off the package and extra users.
  const usersYear = extraUsers * (plan.extraUserMonthly || 0) * 10;
  const totalYear = (inPilot ? plan.pilotYearly + (usersYear * (100 - plan.pilotDiscountPercent)) / 100 : plan.priceYearly + usersYear) + addOnTotal * 10;
  const showUpgrade = plan.id === "professional" && businessMonthly && addOnTotal > 0 && total >= businessMonthly * 0.85;

  async function submit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/orgs/billing/activation-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgId, planId: plan.id, interval: interval === "year" ? "year" : "month", extraUsers, pilot, commerce: commerce?.on ? commerce : null, quoteRef, paymentMethod: form.paymentMethod, addOns: sellsAddOns ? addOns : {},
          ...(form.referralCode.trim() ? { referralCode: form.referralCode.trim().toUpperCase() } : {}),
          contact: { name: form.name, phone: form.phone, companySize: form.companySize || null, preferredContact: form.preferredContact, message: form.message },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not send your request.");
      setDone(true);
      onDone?.(plan);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Request activation">
      <div className="w-full max-w-md bg-[var(--inaya-surface)] border border-[var(--inaya-border)] rounded-2xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
        {done ? (
          <div className="text-center py-4">
            <p className="text-3xl mb-2" aria-hidden>✅</p>
            <p className="text-[var(--inaya-text-primary)] text-lg font-extrabold">Request sent</p>
            <p className="text-[var(--inaya-text-muted)] text-sm mt-2">Thank you. Our team will contact you within one working day with the payment details. We also emailed you a confirmation. Your workspace opens as soon as the payment arrives and your package is activated.</p>
            <button onClick={onClose} className="mt-5 px-5 py-2.5 rounded-xl text-sm font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)]">Done</button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[var(--inaya-text-primary)] text-lg font-extrabold">Request activation</p>
                <p className="text-[var(--inaya-text-muted)] text-xs mt-0.5">
                  {plan.name}{isElite ? ` from ${price}` : `${extraUsers ? ` + ${extraUsers} extra users` : ""} · ${price}`}{inPilot ? ` (${plan.pilotDiscountPercent}% off, pilot offer)` : ""}
                </p>
                {(quoteRef || askedInterval === "year" || commerce?.on) && <p className="text-[var(--inaya-accent)] text-xs mt-0.5">From your price calculation{quoteRef ? ` (${quoteRef})` : ""}: {interval === "year" ? "billed yearly" : "billed monthly"}{commerce?.on ? ", with Inaya Commerce" : ""}. We confirm the exact total with you.</p>}
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="text-[var(--inaya-text-muted)] hover:text-[var(--inaya-text-primary)] text-lg leading-none">✕</button>
            </div>
            <p className="text-[var(--inaya-text-muted)] text-xs">Fill in your details and our team will contact you to complete the payment. No card needed.</p>

            {isPkr && (
              <div>
                <p className="text-[var(--inaya-text-muted)] text-[11px] font-bold uppercase tracking-wide mb-1">Billing</p>
                <div className="flex gap-2">
                  {[["month", "Monthly"], ["year", "Yearly (2 months free)"]].map(([v, l]) => (
                    <label key={v} className={`flex-1 text-center cursor-pointer rounded-xl border px-3 py-2 text-sm ${interval === v ? "border-[var(--inaya-accent)] text-[var(--inaya-accent)] bg-[var(--inaya-accent-soft)]" : "border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)]"}`}>
                      <input type="radio" name="billing" value={v} checked={interval === v} onChange={() => setBilling(v)} className="sr-only" />
                      {l}
                    </label>
                  ))}
                </div>
                {pilot && plan.pilotYearly && (
                  <p className="text-[12px] text-[var(--inaya-text-muted)] mt-2" role="status">{inPilot
                    ? `Pilot offer: free setup and ${plan.pilotDiscountPercent}% off your first year. From the second year, ${money(plan.priceYearly)} a year. The offer is for the first ${plan.pilotPlaces} yearly customers.`
                    : `Pay yearly and get the pilot offer: ${money(plan.pilotYearly)} for the first year (${plan.pilotDiscountPercent}% off) and free setup, for the first ${plan.pilotPlaces} yearly customers.`}</p>
                )}
              </div>
            )}

            {isElite && (
              <div className="border border-[var(--inaya-overlay-15)] rounded-xl p-3">
                <label className="flex items-center justify-between gap-3 text-sm text-[var(--inaya-text-primary)] font-bold">How many users?
                  <input required type="number" inputMode="numeric" min={ELITE.users} max={ELITE.maxUsers} value={users} onChange={(e) => setUsers(e.target.value)} className={`${field} w-28`} style={{ width: 112 }} />
                </label>
                {usersOk
                  ? <p className="text-[12px] text-[var(--inaya-text-muted)] mt-2" role="status"><b className="text-[var(--inaya-text-primary)]">{money(total)} a month</b> for {users} users{addOnTotal > 0 ? " with your add-ons" : ""}. Setup {money(eliteSetupFee(plan.currency || "USD", Number(users), plan.setupFee ?? plan.setupFeeUsd))}, paid once with your first package.</p>
                  : <p className="text-[12px] text-amber-500 mt-2" role="status">Elite is for {ELITE.users} to {ELITE.maxUsers} users. For more, write to contact@inayanetwork.com: we test the system at your size first.</p>}
              </div>
            )}

            {catalogue && catalogue.length > 0 && (
              <fieldset className="border border-[var(--inaya-overlay-15)] rounded-xl p-3 space-y-1.5">
                <legend className="text-[var(--inaya-text-muted)] text-[11px] font-bold uppercase tracking-wide px-1">Add-ons (optional)</legend>
                {catalogue.filter((a) => !a.needs || addOns[a.needs]).map((a) => a.perUnit ? (
                  <label key={a.id} className="flex items-center justify-between gap-2 text-[13px] text-[var(--inaya-text-primary)]">
                    <span>{a.name} <span className="text-[var(--inaya-text-muted)]">{money(a.priceMonthly)} {a.unit === "TB" ? "per TB" : "each"}</span></span>
                    <select value={addOns[a.id] || 0} onChange={(e) => setAddOns((x) => ({ ...x, [a.id]: Number(e.target.value) }))} className="bg-transparent border border-[var(--inaya-overlay-15)] rounded-lg px-2 py-1 text-xs" aria-label={a.name}>
                      {Array.from({ length: a.max + 1 }, (_, n) => <option key={n} value={n}>{n ? `+${n}${a.unit === "TB" ? " TB" : ""}` : "None"}</option>)}
                    </select>
                  </label>
                ) : (
                  <label key={a.id} className="flex items-center justify-between gap-2 text-[13px] text-[var(--inaya-text-primary)] cursor-pointer">
                    <span className="flex items-center gap-2"><input type="checkbox" checked={!!addOns[a.id]} onChange={(e) => setAddOns((x) => pickAddOn(x, a.id, e.target.checked))} />{a.name}</span>
                    <span className="text-[var(--inaya-text-muted)] whitespace-nowrap">{money(a.priceMonthly)}/mo</span>
                  </label>
                ))}
                {addOnTotal > 0 && !isElite && <p className="text-[12px] text-[var(--inaya-text-primary)] pt-1 font-bold">Total: {yearly ? `${money(totalYear)} ${inPilot ? "for the first year" : "/ year"}` : `${money(total)} / month`}</p>}
                {showUpgrade && <p className="text-[12px] text-amber-500" role="status">{total >= businessMonthly ? `Business is ${money(businessMonthly)} a month and includes all of these, plus 5 TB, 10 users and the admin features.` : `For ${money(businessMonthly - total)} more a month, Business includes all of these, plus 5 TB, 10 users and the admin features.`}</p>}
              </fieldset>
            )}

            <input required value={form.name} onChange={set("name")} placeholder="Your name" className={field} maxLength={120} />
            <input required value={form.phone} onChange={set("phone")} placeholder="Phone / WhatsApp number" className={field} maxLength={40} inputMode="tel" />
            <select value={form.companySize} onChange={set("companySize")} className={field} aria-label="Company size">
              <option value="">Company size (optional)</option>
              {["1-5", "6-20", "21-50", "51-200", "200+"].map((s) => <option key={s} value={s}>{s} people</option>)}
            </select>
            <div>
              <p className="text-[var(--inaya-text-muted)] text-[11px] font-bold uppercase tracking-wide mb-1">Payment method</p>
              <div className="flex gap-2">
                {[["bank_transfer", "Bank transfer"], ...(plan.currency === "EUR" || plan.currency === "GBP" ? [] : [["nayapay", "NayaPay"]])].map(([v, l]) => (
                  <label key={v} className={`flex-1 text-center cursor-pointer rounded-xl border px-3 py-2 text-sm ${form.paymentMethod === v ? "border-[var(--inaya-accent)] text-[var(--inaya-accent)] bg-[var(--inaya-accent-soft)]" : "border-[var(--inaya-overlay-15)] text-[var(--inaya-text-primary)]"}`}>
                    <input type="radio" name="paymentMethod" value={v} checked={form.paymentMethod === v} onChange={set("paymentMethod")} className="sr-only" />
                    {l}
                  </label>
                ))}
              </div>
            </div>
            <select value={form.preferredContact} onChange={set("preferredContact")} className={field} aria-label="How should we contact you?">
              <option value="whatsapp">Contact me on WhatsApp</option>
              <option value="phone">Call me</option>
              <option value="email">Email me</option>
            </select>
            <input value={form.referralCode} onChange={set("referralCode")} placeholder="Referral code, if someone referred you (optional)" className={field} maxLength={12} autoCapitalize="characters" />
            <textarea value={form.message} onChange={set("message")} placeholder="Anything we should know? (optional)" rows={3} className={field} maxLength={2000} />

            {error && <p className="text-red-400 text-xs">{error}</p>}
            <button disabled={submitting} className="w-full py-2.5 rounded-xl text-sm font-bold bg-[var(--inaya-accent)] text-[var(--inaya-on-accent)] disabled:opacity-50">
              {submitting ? "Sending…" : "Send request"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
