// app/documents/page.js
//
// Official documents, grouped by reader. Moved out of the About Us page (9 Dec 2026). The PDFs stay in public/documents and
// public/docs, so /documents/<file>.pdf links keep working alongside this page.

import { DOCUMENT_GROUPS } from "../../lib/siteResources.js";

export const metadata = {
  alternates: { canonical: "/documents" },
  title: "Documents — Inaya Network",
  description: "User guides, pilot guides, investor documents, the whitepaper and the SDK guide for Inaya Network and Inaya Business OS.",
};

export default function DocumentsPage() {
  return (
    <div className="relative min-h-screen bg-[#060913] text-[#e2e8f0] font-sans px-4 py-16 md:px-10 overflow-hidden">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#00f2fe]/10 blur-[120px]" />
        <div className="absolute -bottom-32 -right-24 w-[28rem] h-[28rem] rounded-full bg-violet-500/10 blur-[130px]" />
      </div>

      <div className="relative max-w-5xl mx-auto">
        <a href="/" className="flex w-fit items-center gap-2 text-[#8a96ab] hover:text-[#00f2fe] text-xs font-mono mb-8 transition-colors">
          ← Back to Inaya Network
        </a>

        <span className="inline-block text-[12px] font-mono font-bold tracking-widest text-[#00f2fe] bg-cyan-500/10 border border-[#00f2fe]/30 rounded-full px-3 py-1 mb-4">
          DOCUMENTS
        </span>
        <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight mb-3">Documents</h1>
        <p className="text-[#94a3b8] text-base mb-4 max-w-2xl">
          Guides, pilot material, investor documents and technical papers. Each one opens as a PDF you can read or download.
        </p>
        <nav aria-label="Document groups" className="flex flex-wrap gap-2 mb-10">
          {DOCUMENT_GROUPS.map((g) => (
            <a key={g.id} href={`#${g.id}`} className="text-xs font-mono font-bold text-[#e2e8f0] bg-white/5 border border-white/10 px-3 py-1.5 rounded-full hover:border-[#00f2fe]/50 hover:text-[#00f2fe] transition">
              {g.title}
            </a>
          ))}
          <a href="/videos" className="text-xs font-mono font-bold text-[#00f2fe] bg-cyan-500/10 border border-[#00f2fe]/30 px-3 py-1.5 rounded-full hover:brightness-110 transition">
            🎬 Demo videos →
          </a>
        </nav>

        <div className="space-y-10">
          {DOCUMENT_GROUPS.map((g) => (
            <section key={g.id} id={g.id} className="scroll-mt-8" aria-labelledby={`${g.id}-title`}>
              <h2 id={`${g.id}-title`} className="text-xl font-bold text-white mb-1">{g.title}</h2>
              <p className="text-[#8a96ab] text-sm mb-4">{g.intro}</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {g.items.map((doc) => (
                  <a
                    key={doc.href}
                    href={doc.href}
                    target={doc.href.endsWith(".pdf") ? "_blank" : undefined}
                    rel={doc.href.endsWith(".pdf") ? "noreferrer" : undefined}
                    className="group bg-[#090d16]/80 border border-white/5 hover:border-[#00f2fe]/50 p-4 rounded-xl flex items-start gap-3 transition-all hover:bg-white/[0.02]"
                  >
                    <span className="text-xl leading-none mt-0.5" aria-hidden="true">{doc.icon}</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-white group-hover:text-[#00f2fe] transition-colors">{doc.title}</div>
                      <p className="text-[13px] text-[#8a96ab] font-mono mt-1 leading-relaxed">{doc.desc}</p>
                      <span className="inline-block mt-2 text-[12px] font-mono font-bold text-[#00f2fe]">{doc.linkLabel || "VIEW / DOWNLOAD PDF →"}</span>
                    </div>
                  </a>
                ))}
              </div>
            </section>
          ))}
        </div>

        <p className="text-[#8a96ab] text-xs mt-10">
          More: <a href="/docs" className="text-[#00f2fe] hover:underline">Documentation</a> · <a href="/videos" className="text-[#00f2fe] hover:underline">Demo videos</a> · <a href="/faq" className="text-[#00f2fe] hover:underline">FAQ</a> · <a href="/download" className="text-[#00f2fe] hover:underline">Downloads</a>
        </p>
      </div>
    </div>
  );
}
