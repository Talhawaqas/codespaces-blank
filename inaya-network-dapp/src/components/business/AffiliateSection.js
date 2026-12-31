// src/components/business/AffiliateSection.js -- the affiliate program on the Business OS page and the pricing page.
// Wording approved by the founder, 31 Dec 2026. The percentages are AFFILIATE_RATES and AFFILIATE_MONTHLY_RATES in
// src/lib/salesPortal/affiliate.js; test/affiliate-section.test.mjs fails if they stop matching.
export default function AffiliateSection() {
  return (
    <section id="affiliates" aria-labelledby="affiliate-heading" className="mt-14 rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] p-5 sm:p-6 flex flex-col md:flex-row md:items-center gap-5 md:gap-8">
      <div className="flex-1 min-w-0">
        <h2 id="affiliate-heading" className="text-xl font-extrabold text-[var(--inaya-text-primary)]">Know a business that needs Inaya?</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--inaya-text-muted)]">Introduce businesses to Inaya Business OS and earn up to 20% of their first annual subscription, or up to 15% of their first 10 monthly payments. Free to join. Every application is reviewed by hand. Commission is subject to a successful paid subscription.</p>
      </div>
      <a href="/affiliates" className="shrink-0 inline-flex items-center justify-center min-h-[44px] rounded-lg border border-[var(--inaya-accent)] px-4 text-sm font-bold text-[var(--inaya-accent)]">Apply to be an affiliate</a>
    </section>
  );
}
