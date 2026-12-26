"use client";

// src/app/business/PricingCard.js
//
// Shared between the public marketing page (business/pricing/page.js) and
// the in-app "Change plan" switcher inside the authenticated Workspace
// (business/page.js's BillingView) — one card component, one place to keep
// the visual design consistent, rather than two divergent copies.
// Content itself (price/limits/features) comes from src/lib/orgPlans.js
// via each caller's API response — this file only knows how to render it.

import { ELITE, formatMoney } from "../../lib/regionalPricing";

const COLOR_STYLES = {
  green: {
    ring: "border-emerald-400/30",
    ringPopular: "border-emerald-400/60",
    iconBg: "bg-emerald-400/15",
    iconText: "text-emerald-400",
    name: "text-emerald-400",
    check: "text-emerald-400",
    button: "bg-gradient-to-r from-emerald-500 to-emerald-400 text-black",
  },
  blue: {
    ring: "border-[#4facfe]/30",
    ringPopular: "border-[#4facfe]/70",
    iconBg: "bg-[#4facfe]/15",
    iconText: "text-[#4facfe]",
    name: "text-[#4facfe]",
    check: "text-[#4facfe]",
    button: "bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black",
  },
  purple: {
    ring: "border-violet-400/30",
    ringPopular: "border-violet-400/60",
    iconBg: "bg-violet-400/15",
    iconText: "text-violet-400",
    name: "text-violet-400",
    check: "text-violet-400",
    button: "bg-gradient-to-r from-violet-500 to-violet-400 text-white",
  },
  gold: {
    ring: "border-amber-400/30",
    ringPopular: "border-amber-400/60",
    iconBg: "bg-amber-400/15",
    iconText: "text-amber-400",
    name: "text-amber-400",
    check: "text-amber-400",
    button: "bg-gradient-to-r from-amber-500 to-amber-400 text-black",
  },
  cyan: {
    ring: "border-[#00f2fe]/30",
    ringPopular: "border-[#00f2fe]/60",
    iconBg: "bg-[#00f2fe]/15",
    iconText: "text-[#00f2fe]",
    name: "text-[#00f2fe]",
    check: "text-[#00f2fe]",
    button: "bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black",
  },
};

const pkr = (n) => `PKR ${Math.round(n).toLocaleString("en-US")}`;

const PLAN_ICON_GLYPH = { starter: "🌱", professional: "💼", business: "🏢", business_erp: "🏭", enterprise: "🛡️", elite: "👑" };

export function PricingCard({ plan, current = false, loading = false, onSelect, ctaLabelOverride, compact = false }) {
  const c = COLOR_STYLES[plan.color] || COLOR_STYLES.cyan;
  // PKR packages (src/lib/pkPricing.js) are paid by bank transfer, so they are requested, not bought.
  const isPkr = plan.currency === "PKR";
  // EUR / GBP packages (src/lib/regionalPricing.js): requested and invoiced in that currency, paid by bank transfer.
  const intl = plan.currency === "EUR" || plan.currency === "GBP"; const setup = intl ? plan.setupFee : plan.setupFeeUsd;
  // Every package is requested (NayaPay or bank transfer), never bought by card (15 Nov 2026).
  const ctaLabel = ctaLabelOverride || (current ? "Current plan" : "Request activation");

  return (
    <div
      className={`relative flex flex-col rounded-2xl border bg-[#090d16]/80 ${compact ? "p-4" : "p-6"} ${
        plan.popular ? c.ringPopular : c.ring
      } ${current ? "ring-2 ring-offset-0 ring-white/20" : ""}`}
    >
      {plan.popular && !compact && (
        <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap bg-[#4facfe] text-black text-[12px] font-extrabold uppercase tracking-wide px-3 py-1 rounded-full">
          Most Popular
        </span>
      )}

      <div className={`flex flex-col items-center text-center ${compact ? "mb-3" : "mb-5"}`}>
        <div className={`${compact ? "w-9 h-9 text-base" : "w-14 h-14 text-2xl"} rounded-full ${c.iconBg} flex items-center justify-center mb-2`}>
          <span>{PLAN_ICON_GLYPH[plan.id] || "✦"}</span>
        </div>
        <h3 className={`${compact ? "text-sm" : "text-xl"} font-extrabold ${c.name}`}>{plan.name}</h3>
        {!compact && <p className="text-[#94a3b8] text-xs mt-1">{plan.tagline}</p>}
      </div>

      <div className={`text-center ${compact ? "mb-3" : "mb-5"}`}>
        {plan.priceOnRequest ? (
          <>
            <p className={`${compact ? "text-xl" : "text-3xl"} font-extrabold text-white pricing-price`}>On request</p>
            <p className="text-[#94a3b8] text-[12px] mt-1">We send you a quote in rupees</p>
          </>
        ) : isPkr ? (
          <>
            <p className={`${compact ? "text-2xl" : "text-3xl"} font-extrabold text-white pricing-price`}>
              {pkr(plan.priceMonthly)}
              <span className="text-[#94a3b8] text-xs font-medium">/month</span>
            </p>
            <p className="text-[#94a3b8] text-[12px] font-mono mt-1">
              {pkr(plan.priceYearly)}/year · 2 months free
            </p>
            {!compact && plan.pilotMonthly && (
              <p className="text-emerald-400 text-[12px] font-bold mt-2">
                Pilot: {pkr(plan.pilotMonthly)}/month for {plan.pilotMonths} months ({plan.pilotDiscountPercent}% off)
              </p>
            )}
          </>
        ) : (
          <>
            <p className={`${compact ? "text-2xl" : "text-4xl"} font-extrabold text-white pricing-price`}>
              {formatMoney(plan.currency || "USD", plan.priceMonthly)}
              <span className="text-[#94a3b8] text-xs font-medium">/month</span>
            </p>
            <p className="text-[#94a3b8] text-[12px] font-mono mt-1">
              {formatMoney(plan.currency || "USD", plan.priceYearly)}/year · save 17% with yearly billing
            </p>
          </>
        )}
      </div>

      {plan.tiers && !compact && (
        <table className="w-full text-xs mb-5">
          <caption className="sr-only">Examples of the monthly price by number of users</caption>
          <tbody>
            {plan.tiers.map((t) => (
              <tr key={t.users} className="border-b border-white/10">
                <th scope="row" className="py-1.5 text-left font-medium text-slate-300 pricing-feature">{t.users} users</th>
                <td className="py-1.5 text-right font-bold text-white pricing-price">{formatMoney(plan.currency || "USD", t.monthly)}<span className="text-[#94a3b8] font-medium">/month</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {!compact && (
        <ul className="space-y-2 mb-6 flex-1">
          {plan.features.map((f) => (
            <li key={f} className="flex items-start gap-2 text-xs text-slate-300 pricing-feature">
              <span className={`${c.check} mt-0.5`}>✓</span>
              <span>{f}</span>
            </li>
          ))}
        </ul>
      )}

      {isPkr && !plan.priceOnRequest && !compact && (
        <p className="text-[#94a3b8] text-[11px] mb-3 text-center">Paid by NayaPay or bank transfer. One-time setup {pkr(plan.setupFee)} ({pkr(plan.pilotSetupFee)} for pilot companies).</p>
      )}
      {!isPkr && !compact && (
        <p className="text-[#94a3b8] text-[11px] mb-3 text-center">{intl ? `Paid by bank transfer in ${plan.currency}, invoiced in ${plan.currency}. No card needed. Prices exclude VAT.` : "Paid by NayaPay or bank transfer. No card needed."}{setup ? ` One-time setup ${formatMoney(plan.currency || "USD", setup)}${plan.id === "elite" ? ` up to 100 users, ${formatMoney(plan.currency || "USD", ELITE.largeSetup[plan.currency || "USD"])} up to 250` : ""}${plan.id === "enterprise" ? " (data migration and configuration; dedicated onboarding included)" : " (data import, configuration and training)"}.` : ""}</p>
      )}
      {plan.priceOnRequest ? (
        <a href="mailto:contact@inayanetwork.com?subject=Elite%20package%3A%20please%20send%20me%20a%20quote" className={`block text-center w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide ${c.button}`}>Ask for a quote</a>
      ) : <button
        onClick={onSelect}
        disabled={current || loading}
        className={`w-full py-2.5 rounded-xl text-xs font-bold uppercase tracking-wide disabled:opacity-50 ${
          current ? "bg-white/5 border border-white/10 text-slate-300" : c.button
        }`}
      >
        {loading ? "Working…" : ctaLabel}
      </button>}
    </div>
  );
}
