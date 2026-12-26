"use client";

// app/code/CodeClient.js -- signing in (wallet, or an email link that opens only this) and choosing a space. Everything
// after that is the same screen Business OS uses, InayaCodeView, pointed at /api/code.
import { useCallback, useEffect, useState } from "react";
import InayaCodeView from "../../components/business/InayaCodeView";
import { btn, danger, field, ghost, muted, panel } from "../../components/business/inayaCodeStyles";
import { walletMessage } from "../../lib/code/private/walletMessage.js";

async function post(action, body = {}) {
  let r; try { r = await fetch("/api/code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }); } catch { throw new Error("No connection. Check your internet and try again."); }
  const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || `Request failed (${r.status}).`), { code: d.code }); return d;
}
const short = (w) => (/^0x/.test(w) ? `${w.slice(0, 6)}...${w.slice(-4)}` : w);
const PROJECT_ID = "f4554dce07d85b0d64306778c3b15f3b"; // the dApp's public WalletConnect id (app/page.js)

/** Asks a wallet to sign the sign-in text. `phone` uses WalletConnect, for wallets that aren't in this browser. */
async function walletSignIn(phone) {
  const { ethers } = await import("ethers"); let raw = window.ethereum;
  if (phone) {
    const { EthereumProvider } = await import("@walletconnect/ethereum-provider"); const { CHAIN_IDS, getChain } = await import("../../lib/chains");
    raw = await EthereumProvider.init({ projectId: PROJECT_ID, optionalChains: [97], rpcMap: { 97: getChain(CHAIN_IDS.BSC_TESTNET).rpcUrl }, showQrModal: true, metadata: { name: "Inaya Code", description: "Private code storage", url: window.location.origin, icons: [`${window.location.origin}/favicon.ico`] } }); await raw.connect();
  }
  if (!raw) throw new Error("No wallet was found in this browser. Use a phone wallet, or sign in by email.");
  try {
    const provider = new ethers.BrowserProvider(raw); await provider.send(phone ? "eth_accounts" : "eth_requestAccounts", []); const signer = await provider.getSigner(); const address = await signer.getAddress(); const issuedAt = Date.now();
    return await post("login.wallet", { address, issuedAt, signature: await signer.signMessage(walletMessage(address, issuedAt, window.location.origin)) });
  } catch (e) { const code = e?.code === "ACTION_REJECTED" ? 4001 : e?.info?.error?.code ?? e?.code; if (code === 4001) throw new Error("You cancelled the request in your wallet."); if (code === -32002) throw new Error("Your wallet already has a request waiting. Open the wallet and answer it."); throw e; }
  finally { if (phone) raw.disconnect?.().catch(() => {}); } // only the signature was needed
}

export default function CodeClient() {
  const [me, setMe] = useState(null); const [space, setSpace] = useState(""); const [error, setError] = useState("");
  const load = useCallback(async () => { try { const s = await post("session"); setMe(s); setSpace((was) => (s.spaces?.some((x) => x.id === was) ? was : s.spaces?.[0]?.id || "")); } catch (e) { setMe({ signedIn: false }); setError(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn) => { setError(""); try { return await fn(); } catch (e) { setError(e.message); return undefined; } }; const signedOut = useCallback(() => { setMe({ signedIn: false }); }, []);
  const here = me?.spaces?.find((s) => s.id === space); const mine = me?.spaces?.some((s) => s.role === "owner");
  return (
    <main className="min-h-screen bg-[var(--inaya-bg)] text-[var(--inaya-text-primary)] font-sans px-4 py-8 md:px-10">
      <div className="max-w-4xl mx-auto space-y-5">
        <header className="flex flex-wrap items-start gap-3 justify-between">
          <div><a href="/" className="text-sm underline">Inaya Network</a><h1 className="text-2xl font-bold mt-1">Inaya Code</h1><p className="text-sm">Private storage for your code. Encrypted on your own device, then stored on IPFS.</p></div>
          {me?.signedIn && <div className="text-sm sm:text-right"><p className="break-all">{short(me.who)}</p><button type="button" className="underline" onClick={() => act(async () => { await post("logout"); setMe({ signedIn: false }); })}>Sign out</button></div>}
        </header>
        {error && <p className={danger} role="alert">{error}</p>}
        {!me ? <p className={muted}>Loading...</p>
          : !me.signedIn ? <SignIn waiting={me.linkWaiting} act={act} done={load} />
            : <>
              {me.spaces.length > 1 && <label className="text-sm block">Space <select className={field} value={space} onChange={(e) => setSpace(e.target.value)}>{me.spaces.map((s) => <option key={s.id} value={s.id}>{s.name}{s.role === "owner" ? "" : " (shared with you)"}</option>)}</select></label>}
              {here && <InayaCodeView key={space} orgId={space} endpoint="/api/code" idField="spaceId" word="team" onSignedOut={signedOut} />}
              {!mine && <NewSpace first={!here} who={me.who} act={act} done={async (id) => { await load(); setSpace(id); }} />}
            </>}
        <footer className={muted}>Need this for a company, with departments, roles and support? It is part of <a className="underline" href="/business">Inaya Business OS</a>. Questions: contact@inayanetwork.com</footer>
      </div>
    </main>
  );
}

function SignIn({ waiting, act, done }) {
  const [email, setEmail] = useState(""); const [sent, setSent] = useState(null); const [busy, setBusy] = useState(false); const [hasWallet, setHasWallet] = useState(false);
  useEffect(() => { setHasWallet(!!window.ethereum); }, []); const go = async (fn) => { setBusy(true); await act(fn); setBusy(false); };
  if (waiting) return <section className={panel}><h2 className="font-semibold">Welcome back</h2><p className="text-sm">Your email link works. Press the button to open Inaya Code in this browser.</p><button type="button" className={btn} disabled={busy} onClick={() => go(async () => { try { await post("login.finish"); } finally { await done(); } })}>Open Inaya Code</button></section>;
  return (
    <div className="space-y-4">
      <section className={panel}>
        <h2 className="font-semibold">What you get</h2>
        <ul className="text-sm list-disc pl-5 space-y-1"><li>1 GB free, for you or a team of up to 10 people.</li><li>Add Inaya Code Team ($79 a month) for project access, protected branches, reviews and issues, or DevOps ($199 a month) for builds on your own Linux machine and deployments a person approves. Each covers up to 10 developers.</li><li>Inaya Code AI ($29 a month for the whole space) answers questions about files you pick and suggests changes. It is off until you switch it on, and nothing changes until you press Apply.</li><li>Full history, branches, comparing versions and search, with an app for Windows, Mac and Linux.</li><li>We don&apos;t have your key, so we can&apos;t read your code. We also can&apos;t reset a lost key, so you save two backup files at the start.</li><li>Delete a project and its files are removed and its key is destroyed.</li></ul>
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={panel}><h2 className="font-semibold">Sign in with a wallet</h2><p className="text-sm">You sign a short message. It moves no funds and costs nothing.</p><div className="flex flex-wrap gap-2">{hasWallet && <button type="button" className={btn} disabled={busy} onClick={() => go(async () => { await walletSignIn(false); await done(); })}>Use this browser&apos;s wallet</button>}<button type="button" className={hasWallet ? ghost : btn} disabled={busy} onClick={() => go(async () => { await walletSignIn(true); await done(); })}>Use a phone wallet</button></div></section>
        <section className={panel}><h2 className="font-semibold">Sign in by email</h2>
          {sent ? <div className="text-sm space-y-2" role="status"><p>We sent a link to <b className="break-all">{sent.to}</b>. It works once, for 20 minutes. Open it in this same browser.</p>{sent.link && <a className="underline" href={sent.link}>Open the link (test machine)</a>}<button type="button" className="underline block" onClick={() => setSent(null)}>Use another address</button></div>
            : <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); go(async () => { const r = await post("login.email", { email }); setSent({ to: email, link: r.link }); }); }}><p className="text-sm">No password. The link opens Inaya Code only.</p><div className="flex flex-wrap gap-2"><input className={`${field} flex-1 min-w-0`} type="email" autoComplete="email" required placeholder="you@example.com" aria-label="Email address" value={email} onChange={(e) => setEmail(e.target.value)} /><button className={btn} disabled={busy}>Send link</button></div></form>}
        </section>
      </div>
    </div>
  );
}

function NewSpace({ first, who, act, done }) {
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false);
  return <section className={panel}><h2 className="font-semibold">{first ? "Make your space" : "Make your own space"}</h2><p className="text-sm">A space holds your projects. It is free up to 1 GB. This name is not encrypted, so don&apos;t put anything secret in it.</p><form className="flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await act(async () => { const s = await post("space.create", { name }); await done(s.id); }); setBusy(false); }}><input className={field} placeholder="For example: Sara's projects" aria-label="Name of the space" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /><button className={btn} disabled={busy || !name.trim()}>Create</button></form>{first && <p className={muted}>Joining someone else&apos;s team? Ask them to add <b className="break-all">{who}</b>, then reload this page.</p>}</section>;
}
