// src/components/operator/NodeAppDownload.js
// Download buttons for the "Inaya Node" desktop app. Links go through /download/node, which always
// points at the newest installer on GitHub.

const OPTIONS = [
  { os: "windows", label: "Windows" },
  { os: "mac", label: "Mac (Apple Silicon)" },
  { os: "mac-intel", label: "Mac (Intel)" },
  { os: "linux", label: "Linux" },
];

export default function NodeAppDownload({ compact = false }) {
  return (
    <div className={compact ? "space-y-2" : "rounded-xl border border-[var(--inaya-border)] bg-[var(--inaya-surface)] p-5 space-y-3"}>
      {!compact && (
        <>
          <h2 className="text-[var(--inaya-text-primary)] font-bold">Run a node with the desktop app</h2>
          <p className="text-[var(--inaya-text-muted)] text-sm">
            Set up a wallet, register your node and keep it online without the command line. It uses the same wallet as the command-line node, so existing operators just unlock with their password.
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-2 justify-center">
        {OPTIONS.map((o) => (
          <a
            key={o.os}
            href={`/download/node?os=${o.os}`}
            className="text-[11px] font-bold uppercase px-3 py-2 rounded-lg bg-[var(--inaya-overlay-5)] border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-10)]"
          >
            {o.label}
          </a>
        ))}
      </div>
      <p className="text-[var(--inaya-text-muted)] text-[11px] text-center">
        First launch shows a one-time security prompt because the app isn&apos;t code-signed yet.{" "}
        <a href="/download/node" className="underline">All downloads and instructions</a>
        {" · "}
        <a href="/docs/inaya-node-operator-guide.pdf" target="_blank" rel="noopener" className="underline">Node Operator Guide (PDF)</a>
      </p>
    </div>
  );
}
