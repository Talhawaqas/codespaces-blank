// app/videos/page.js
//
// Product and demo videos. Moved out of the About Us page (9 Dec 2026). The files stay in public/videos.

import { DEMO_VIDEOS } from "../../lib/siteResources.js";

export const metadata = {
  alternates: { canonical: "/videos" },
  title: "Demo Videos — Inaya Network",
  description: "Watch Inaya Business OS, the Inaya Network web app and the mobile app in action.",
};

export default function VideosPage() {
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
          DEMO VIDEOS
        </span>
        <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight mb-3">Demo videos</h1>
        <p className="text-[#94a3b8] text-base mb-10 max-w-2xl">
          Short walkthroughs of Inaya Business OS, the web app and the mobile app.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {DEMO_VIDEOS.map((v) => (
            <div key={v.src} className="bg-[#090d16]/80 border border-white/5 rounded-xl overflow-hidden">
              <video controls preload="metadata" playsInline poster={v.poster} className="w-full aspect-video bg-black block">
                <source src={v.poster ? v.src : `${v.src}#t=0.5`} type="video/mp4" />
              </video>
              <div className="p-4">
                <h2 className="text-sm font-bold text-white">{v.title}</h2>
                <p className="text-[13px] text-[#8a96ab] font-mono mt-1 leading-relaxed">{v.desc}</p>
              </div>
            </div>
          ))}
        </div>

        <p className="text-[#8a96ab] text-xs mt-10">
          More: <a href="/documents" className="text-[#00f2fe] hover:underline">Documents</a> · <a href="/business/demo" className="text-[#00f2fe] hover:underline">Business OS demo page</a> · <a href="/docs" className="text-[#00f2fe] hover:underline">Documentation</a>
        </p>
      </div>
    </div>
  );
}
