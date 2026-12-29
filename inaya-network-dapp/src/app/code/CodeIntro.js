// app/code/CodeIntro.js -- the pictures on the Inaya Code sign-in page: a drawing of how a file travels, the 60-second
// video, and real screens of the product (a demo project). The sentences are the approved ones; don't reword them here.
// Picture of the desktop app is cropped so it doesn't show another plan's storage size.

const HEX = "0123456789abcdef";
const POINTS = [
  { icon: "gift", text: "1 GB free, for you or a team of up to 10 people." },
  { icon: "key", text: "We don't have your key, so we can't read your code. We also can't reset a lost key, so you save two backup files at the start." },
  { icon: "trash", text: "Delete a project and its files are removed and its key is destroyed." },
];
const SCREENS = [
  { text: "Full history, branches, comparing versions and search, with an app for Windows, Mac and Linux.", shots: [["desktop-app", 1000, 339, "The desktop app with a project that has one changed file, ready to save and send"], ["earlier-versions", 1000, 296, "A list of earlier versions, each with a button to go back to it"]] },
  { text: "Add Inaya Code Team ($79 a month) for project access, protected branches, reviews and issues, or DevOps ($199 a month) for builds on your own Linux machine and deployments a person approves. Each covers up to 10 developers.", shots: [["approval", 940, 420, "A review with one approval and a button to merge into main"], ["builds", 1000, 514, "A build whose test passed, with its log open"]] },
  { text: "Inaya Code AI ($29 a month for the whole space) answers questions about files you pick and suggests changes. It is off until you switch it on, and nothing changes until you press Apply.", shots: [["ai-suggestion", 1000, 387, "A suggested one-line fix shown as removed and added lines, with a button to apply the ticked changes"]] },
];
const PATHS = {
  gift: "M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2-4-6-4-6-1.500S9 7 12 7c3 0 6 .5 6-1.500S14 3 12 7",
  key: "M14.5 9.5a4.5 4.5 0 1 0-3.2 4.3L13 15.500h2v2h2v2h3v-3l-5.700-5.7c.1-.4.2-.9.2-1.300zM9 8.500h.01",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
};
const Icon = ({ name }) => <span className="shrink-0 grid place-items-center w-11 h-11 rounded-xl bg-[var(--inaya-accent-soft)] text-[var(--inaya-accent)]"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg></span>;
const card = "bg-[var(--inaya-surface)] text-[var(--inaya-text-primary)] border border-[var(--inaya-overlay-10)] rounded-2xl";

/** Your device -> encrypted -> IPFS. Dots travel along the lines; they stand still for people who ask for less motion. */
export function CodeJourney() {
  const scrambled = [0, 1, 2, 3].map((r) => Array.from({ length: 9 }, (_, i) => HEX[(r * 7 + i * 5 + 3) % 16]).join(""));
  const nodes = [[610, 60], [690, 40], [740, 110], [690, 180], [610, 160], [670, 110]];
  return (
    <svg viewBox="0 0 780 240" className="ic-journey w-full h-auto block" role="img" aria-label="A file is encrypted on your own device, then stored on IPFS">
      <style>{`.ic-journey{color:var(--inaya-accent)}.ic-journey text{font-family:inherit}.ic-journey .run{stroke-dasharray:6 10;animation:ic-run 1.2s linear infinite}.ic-journey .beat{transform-box:fill-box;transform-origin:center;animation:ic-beat 2.8s ease-in-out infinite}.ic-journey .type{animation:ic-type 3.6s steps(1) infinite}@keyframes ic-run{to{stroke-dashoffset:-16}}@keyframes ic-beat{50%{transform:scale(1.180);opacity:.75}}@keyframes ic-type{0%{opacity:.25}25%{opacity:1}}@media (prefers-reduced-motion:reduce){.ic-journey *{animation:none!important}}`}</style>
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="30" y="34" width="210" height="140" rx="12" fill="var(--inaya-surface)" strokeOpacity=".7" /><path d="M10 190h250" strokeWidth="6" strokeLinecap="round" strokeOpacity=".7" />
        <path className="run" d="M252 104H330" /><path className="run" d="M462 104H585" />
        <path d="M610 60 690 40 740 110 690 180 610 160ZM670 110 610 60M670 110 690 40M670 110 740 110M670 110 690 180M670 110 610 160" strokeOpacity=".35" />
      </g>
      <g strokeWidth="7" strokeLinecap="round" stroke="var(--inaya-text-primary)">
        {[[50, 60, 70], [66, 80, 110], [66, 100, 84], [82, 120, 96], [50, 140, 50]].map(([x, y, w], i) => <path key={y} className="type" style={{ animationDelay: `${i * 0.3}s` }} d={`M${x} ${y}h${w}`} strokeOpacity={i % 2 ? 0.45 : 0.8} stroke={i === 1 ? "var(--inaya-accent)" : undefined} />)}
      </g>
      <g fontFamily="ui-monospace, monospace" fontSize="15" fill="currentColor" fillOpacity=".28">{scrambled.map((t, i) => <text key={t} x="396" y={34 + i * 47} textAnchor="middle">{t}</text>)}</g>
      <g className="beat"><circle cx="396" cy="104" r="50" fill="var(--inaya-surface)" stroke="currentColor" strokeWidth="2" /><rect x="374" y="98" width="44" height="34" rx="6" fill="currentColor" /><path d="M382 98v-10a14 14 0 0 1 28 0v10" fill="none" stroke="currentColor" strokeWidth="5" /><circle cx="396" cy="114" r="4.5" fill="var(--inaya-surface)" /></g>
      {nodes.map(([x, y], i) => <circle key={x + "-" + y} className="beat" style={{ animationDelay: `${i * 0.35}s` }} cx={x} cy={y} r={i === 5 ? 13 : 10} fill="currentColor" />)}
      <g fill="var(--inaya-text-primary)" fontSize="19" fontWeight="700" textAnchor="middle"><text x="135" y="226">Your own device</text><text x="396" y="226">Encrypted</text><text x="675" y="226">IPFS</text></g>
    </svg>
  );
}

export function CodeVideo() {
  return (
    <figure>
      <video className="w-full aspect-video rounded-2xl border border-[var(--inaya-overlay-10)] bg-black block shadow-2xl" poster="/videos/inaya-code-launch-poster.jpg" controls playsInline preload="none" aria-label="Inaya Development OS in 60 seconds">
        <source src="/videos/inaya-code-launch.mp4" type="video/mp4" /><track kind="captions" src="/videos/inaya-code-launch.vtt" srcLang="en" label="English" />
      </video>
      <figcaption className="text-xs text-[var(--inaya-text-muted)] mt-2">Inaya Development OS in 60 seconds. The screens show a demo project.</figcaption>
    </figure>
  );
}

export default function WhatYouGet() {
  return (
    <section aria-labelledby="what-you-get" className="space-y-4">
      <h2 id="what-you-get" className="text-xl md:text-2xl font-bold">What you get</h2>
      <ul className="grid gap-4 md:grid-cols-3">{POINTS.map((p) => <li key={p.icon} className={`${card} p-5 flex md:flex-col gap-3 text-sm leading-relaxed`}><Icon name={p.icon} /><span>{p.text}</span></li>)}</ul>
      {SCREENS.map((s) => { const two = s.shots.length > 1; return (
        <article key={s.text} className={`${card} p-5 md:p-6 grid gap-5 items-center ${two ? "" : "md:grid-cols-2"}`}>
          <p className="leading-relaxed max-w-3xl">{s.text}</p>
          <div className={`grid gap-4 items-center ${two ? "md:grid-cols-2" : ""}`}>{s.shots.map(([name, w, h, alt]) => <img key={name} src={`/images/inaya-code/${name}.webp`} width={w} height={h} alt={alt} loading="lazy" className="w-full h-auto rounded-xl border border-[var(--inaya-overlay-10)] shadow-lg" />)}</div>
        </article>
      ); })}
    </section>
  );
}
