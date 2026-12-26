// src/components/business/SecuritySection.js -- the security part of the Business OS landing page. Every sentence is something the product
// does today: the payroll hold is src/lib/payroll/store.js, the emails src/lib/securityNotice.js, sign-ins src/lib/signIns.js, the record
// src/lib/auditChain.js. Not on this page until it exists: a security score. Never write "quantum-safe" or "certified".
const STORY = [
  { time: "23:14", title: "An employee's bank account is changed", text: "Someone signed in from a device never used before.", bad: true },
  { time: "23:14", title: "The owner and the employee are told", text: "Both get an email, with who made the change." },
  { time: "09:05", title: "Payroll holds that one payment", text: "Everyone else is paid as normal." },
  { time: "09:20", title: "A second person says no", text: "The old account is back, and everyone who looks after payroll is told." },
];
const CARDS = [
  { title: "Nobody approves their own spending", text: "Orders, expenses and payroll go to a second person. Only an owner can approve their own order or expense, and that is always marked." },
  { title: "Only your people get in", text: "A second check at sign-in, an email when a new device signs in, and one button to sign out everywhere." },
  { title: "Your documents are locked before they leave your device", text: <>Hybrid post-quantum encryption, using the NIST standard <span className="whitespace-nowrap">ML-KEM-768</span>.</> },
  { title: "Attacked? Go back to a clean day", text: "Encrypted backups every night, kept in two places. We practise the restore." },
];
const soft = "text-[var(--inaya-text-muted)]"; const strong = "text-[var(--inaya-text-primary)]"; const link = "inline-flex items-center min-h-[44px] rounded-lg border border-[var(--inaya-accent)] px-4 text-sm font-bold";

export default function SecuritySection() {
  return (
    <section id="security" aria-labelledby="security-heading" className="mt-14">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-9 rounded-2xl border border-[var(--inaya-accent)] bg-[var(--inaya-surface)] p-5 sm:p-8">
        <div>
          <p className="text-sm font-bold text-[var(--inaya-accent)] mb-2">Security</p>
          <h2 id="security-heading" className={`text-2xl sm:text-3xl font-extrabold leading-tight ${strong}`}><span className="block">Stolen passwords happen.</span><span className="block">Stolen salaries shouldn&apos;t.</span></h2>
          <p className={`mt-3 text-base leading-relaxed ${soft}`}>Fraud can start with one small change that nobody notices. Inaya tells you about it, and waits for a second person before the money moves.</p>
          <p className={`mt-3 text-base leading-relaxed ${soft}`}>Important changes keep the name of the person who made them, in a record that shows if anyone tries to change it.</p>
          <div className="flex flex-wrap gap-2 mt-5"><a href="#workspace-signin" className={`${link} bg-[var(--inaya-accent)] text-[var(--inaya-on-accent,#fff)]`}>Create your company</a><a href="/security" className={`${link} text-[var(--inaya-accent)]`}>Security page</a></div>
        </div>
        <div className="rounded-xl bg-[var(--inaya-surface-2,var(--inaya-bg))] border border-[var(--inaya-border)] p-4 sm:p-5">
          <h3 className={`text-base font-bold mb-2 ${strong}`}>Example: a payroll fraud, stopped</h3>
          <ol>{STORY.map((s, i) => (
            <li key={s.title} className={`grid grid-cols-[52px_1fr] gap-3 py-3 ${i ? "border-t border-[var(--inaya-border)]" : ""}`}><span className={`text-sm pt-0.5 ${soft}`}>{s.time}</span><div><b className={`block text-[15px] font-semibold ${s.bad ? "text-[var(--inaya-danger)]" : strong}`}>{s.title}</b><span className={`text-sm ${soft}`}>{s.text}</span></div></li>
          ))}</ol>
          <p className="mt-2 rounded-lg bg-[var(--inaya-accent)] text-[var(--inaya-on-accent,#fff)] px-4 py-3 text-sm font-semibold">No money left the company.</p>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">{CARDS.map((c) => <div key={c.title} className="rounded-2xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] p-5"><h3 className={`text-base font-bold leading-snug mb-1.5 ${strong}`}>{c.title}</h3><p className={`text-sm leading-relaxed ${soft}`}>{c.text}</p></div>)}</div>
    </section>
  );
}
