// src/components/InayaCodeSection.js -- Inaya Code on the main landing page: the 60-second video and where it can be used.
// Wording rules: say what is encrypted and where. Files of the dApp version are on IPFS, those of Business OS in private storage, so the two are kept apart.

const POINTS = ["Encrypted on your own device before it is sent", "Full history, with every save signed", "Bring projects from GitHub, GitLab or Bitbucket", "Apps for Windows, Mac and Linux"];

const PLACES = [
  { tag: "Inaya dApp · testnet", tagClass: "text-[#00f2fe] bg-[#00f2fe]/10 border-[#00f2fe]/20", title: "For you or a small team", desc: "1 GB free for up to 10 people, stored encrypted on IPFS. Sign in with a wallet or an email link. Add reviews and issues, builds on your own computer or GitHub account, or an AI that sees only the files you pick.", link: "Open Inaya Code", href: "/code", primary: true, dapp: true, prices: "/code/pricing" },
  { tag: "Inaya Business OS", tagClass: "text-violet-300 bg-violet-400/10 border-violet-400/20", title: "For software teams", desc: "20 GB of private storage comes with Business. Add reviews and issues, builds where a person approves every deployment, or an AI that suggests changes and leaves the decision to you.", link: "See packages", href: "/business/pricing" },
];

export default function InayaCodeSection() {
  const places = PLACES.filter((p) => !p.dapp || process.env.NEXT_PUBLIC_INAYA_CODE_DAPP === "on");
  return (
    <section aria-labelledby="inaya-code-heading" className="bg-[#090d16]/80 border border-cyan-500/20 rounded-2xl p-6 sm:p-8">
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 lg:gap-8 items-center">
        <div className="lg:col-span-2">
          <span className="inline-block text-[11px] font-bold uppercase tracking-wide text-emerald-300 bg-emerald-400/10 border border-emerald-400/20 rounded-full px-2.5 py-1 mb-3">New · Powered by Inaya Code</span>
          <h2 id="inaya-code-heading" className="text-2xl sm:text-3xl font-black text-white tracking-tight mb-3">Inaya Development OS</h2>
          <p className="text-[#94a3b8] text-sm leading-relaxed mb-4">Your code is your business. Give it a private home, from the first save to the finished release.</p>
          <ul className="space-y-2">
            {POINTS.map((p) => (
              <li key={p} className="flex items-start gap-2 text-sm text-[#cbd5e1]"><span aria-hidden="true" className="text-emerald-400 font-bold">✓</span><span>{p}</span></li>
            ))}
          </ul>
        </div>
        <div className="lg:col-span-3">
          <video className="w-full aspect-video rounded-xl border border-white/10 bg-black block" poster="/videos/inaya-code-launch-poster.jpg" controls playsInline preload="none" aria-label="Inaya Development OS in 60 seconds">
            <source src="/videos/inaya-code-launch.mp4" type="video/mp4" />
            <track kind="captions" src="/videos/inaya-code-launch.vtt" srcLang="en" label="English" />
          </video>
          <p className="text-[12px] text-[#8a96ab] mt-2">Inaya Development OS in 60 seconds. The screens show a demo project.</p>
        </div>
      </div>
      <div className={`grid grid-cols-1 gap-3 mt-6 ${places.length > 1 ? "md:grid-cols-2" : ""}`}>
        {places.map((p) => (
          <div key={p.href} className="bg-black/20 border border-white/10 rounded-xl p-5 flex flex-col gap-2">
            <span className={`self-start text-[11px] font-bold uppercase tracking-wide border rounded-full px-2.5 py-1 ${p.tagClass}`}>{p.tag}</span>
            <h3 className="text-white font-bold text-base">{p.title}</h3>
            <p className="text-[#94a3b8] text-[13px] leading-relaxed flex-1">{p.desc}</p>
            <div className="flex flex-wrap items-center gap-4 mt-1"><a href={p.href} className={`text-center text-xs font-bold px-4 py-2.5 rounded-lg ${p.primary ? "text-black bg-gradient-to-r from-[#00f2fe] to-violet-400 hover:brightness-110" : "text-slate-200 border border-white/15 hover:bg-white/5"}`}>{p.link}</a>{p.prices && <a href={p.prices} className="text-xs font-bold text-slate-200 underline">See prices</a>}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
