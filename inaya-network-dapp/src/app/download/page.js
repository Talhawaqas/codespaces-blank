"use client";

// app/download/page.js
//
// Combined download hub for BOTH Inaya desktop apps -- the main dApp
// (faucet, node registry, staking, KYC, referrals, watcher pioneer) and
// the Business Workspace (departments, projects, encrypted documents,
// approvals, AI Assistant). Each ships as its own separate installer with
// its own auto-updater. Files are served as static assets from
// public/downloads/ rather than proxied through GitHub Releases, so this
// page keeps working even if the release repo/tag layout changes later.
// No auth required to view it.
//
// Verifiable Inaya Client SOW: SHA-256 checksums are read from
// public/downloads/CHECKSUMS.txt at runtime (standard `sha256sum` output
// format, one "<hash>  <filename>" line per binary -- see
// .github/workflows/build-desktop-linux.yml / build-dapp-desktop-linux.yml
// for where that file gets (re)generated) rather than hardcoded into this
// file's data below, since a hash baked into source code goes stale the
// moment a new binary is built. Matched by filename; an entry with no
// matching line (checksums not generated yet, or this specific file
// missing one) simply shows no verify hint rather than a fabricated one.

import { useState, useEffect } from "react";

const APPS = [
  {
    id: "dapp",
    name: "Inaya Network",
    tagline: "dApp Desktop App",
    description: "The faucet, node registry, staking, KYC, and referrals — as a real app on your computer. Runs in your system tray and updates itself.",
    note: "Wallet connection: use WalletConnect when prompted — MetaMask/Trust/Coinbase need a browser extension, which doesn't exist inside the desktop app. The app detects this automatically and leads with WalletConnect for you.",
    webLink: { href: "/", label: "inayanetwork.com" },
    guide: { href: "/docs/inaya-dapp-getting-started-guide.pdf", label: "Getting Started Guide (PDF, step by step)" },
    downloads: [
      {
        os: "Windows",
        icon: "🪟",
        file: "/downloads/dapp/Inaya-Network-Setup-x64.exe",
        label: "Download for Windows",
        sub: ".exe installer · x64",
        instructions: "Run the installer and follow the prompts. Windows may show a SmartScreen warning since this build isn't code-signed yet — click \"More info\" → \"Run anyway\" to proceed.",
      },
      {
        os: "Windows (Portable)",
        icon: "🪟",
        file: "/downloads/dapp/Inaya-Network-Portable-x64.exe",
        label: "Download Portable",
        sub: "Single .exe · no install needed",
        instructions: "No installer, no registry changes, no admin rights needed — just run it. Needs the Microsoft Edge WebView2 Runtime already on your machine (present by default on Windows 10 1803+ and Windows 11). Doesn't auto-update — re-download for new versions. Supports opening modules (Security Center, NFT Vault, AI Assistant) in their own pop-out windows alongside the main one.",
      },
      {
        os: "macOS",
        icon: "🍎",
        file: "https://github.com/Talhawaqas/codespaces-blank/releases/download/dapp-desktop-latest/Inaya-Network-macOS-universal.dmg",
        label: "Download for Mac",
        sub: ".dmg · Apple Silicon & Intel",
        instructions: "Open the .dmg and drag the app into Applications.\nFirst launch: macOS blocks it once because it isn't signed with an Apple certificate yet. Go to System Settings → Privacy & Security and click Open Anyway.",
      },
      {
        os: "Linux (AppImage)",
        icon: "🐧",
        file: "/downloads/dapp/Inaya-Network-x86_64.AppImage",
        label: "Download AppImage",
        sub: "Works on most distros · no install needed",
        instructions: "Make it executable and run it:\nchmod +x Inaya-Network-x86_64.AppImage\n./Inaya-Network-x86_64.AppImage",
      },
      {
        os: "Linux (.deb)",
        icon: "🐧",
        file: "/downloads/dapp/Inaya-Network-amd64.deb",
        label: "Download .deb",
        sub: "Debian / Ubuntu",
        instructions: "sudo dpkg -i Inaya-Network-amd64.deb",
      },
    ],
  },
  {
    id: "business-workspace",
    name: "Business Workspace",
    tagline: "Business Desktop App",
    description: "Same Business Workspace — departments, projects, encrypted documents, approvals, AI Assistant — as a real app on your computer. Runs in your system tray, notifies you when something needs your approval, and updates itself.",
    note: null,
    webLink: { href: "/business", label: "inayanetwork.com/business" },
    downloads: [
      {
        os: "Windows",
        icon: "🪟",
        file: "/downloads/business-workspace/Inaya-Business-Workspace-Setup-x64.exe",
        label: "Download for Windows",
        sub: ".exe installer · x64",
        instructions: "Run the installer and follow the prompts. Windows may show a SmartScreen warning since this build isn't code-signed yet — click \"More info\" → \"Run anyway\" to proceed.",
      },
      {
        os: "Windows (Portable)",
        icon: "🪟",
        file: "/downloads/business-workspace/Inaya-Business-Workspace-Portable-x64.exe",
        label: "Download Portable",
        sub: "Single .exe · no install needed",
        instructions: "No installer, no registry changes, no admin rights needed — just run it. Needs the Microsoft Edge WebView2 Runtime already on your machine (present by default on Windows 10 1803+ and Windows 11). Doesn't auto-update — re-download for new versions. Supports opening modules (Audit Trail, AI Assistant) in their own pop-out windows alongside the main one.",
      },
      {
        os: "macOS",
        icon: "🍎",
        file: "https://github.com/Talhawaqas/codespaces-blank/releases/download/desktop-latest/Inaya-Business-Workspace-macOS-universal.dmg",
        label: "Download for Mac",
        sub: ".dmg · Apple Silicon & Intel",
        instructions: "Open the .dmg and drag the app into Applications.\nFirst launch: macOS blocks it once because it isn't signed with an Apple certificate yet. Go to System Settings → Privacy & Security and click Open Anyway.",
      },
      {
        os: "Linux (AppImage)",
        icon: "🐧",
        file: "/downloads/business-workspace/Inaya-Business-Workspace-x86_64.AppImage",
        label: "Download AppImage",
        sub: "Works on most distros · no install needed",
        instructions: "Make it executable and run it:\nchmod +x Inaya-Business-Workspace-x86_64.AppImage\n./Inaya-Business-Workspace-x86_64.AppImage",
      },
      {
        os: "Linux (.deb)",
        icon: "🐧",
        file: "/downloads/business-workspace/Inaya-Business-Workspace-amd64.deb",
        label: "Download .deb",
        sub: "Debian / Ubuntu",
        instructions: "sudo dpkg -i Inaya-Business-Workspace-amd64.deb",
      },
    ],
  },
  {
    id: "node",
    name: "Inaya Node",
    tagline: "Node Operator App",
    description: "Run an Inaya node without the command line: create or import a wallet, register your node with one click, and keep it online from the tray. Shows uptime, rewards and balance. Uses the same wallet as the command-line node daemon.",
    note: null,
    guide: { href: "/docs/inaya-node-operator-guide.pdf", label: "Node Operator Guide (PDF, step by step)" },
    webLink: { href: "/operator", label: "inayanetwork.com/operator" },
    downloads: [
      { os: "Windows", icon: "🪟", file: "/download/node?os=windows", label: "Download for Windows", sub: ".exe installer · x64",
        instructions: "Run the installer. If Windows shows \"Windows protected your PC\", click More info → Run anyway (the app isn't code-signed yet)." },
      { os: "macOS (Apple Silicon)", icon: "🍎", file: "/download/node?os=mac", label: "Download for Mac", sub: ".dmg · M1 and newer",
        instructions: "Open the .dmg and drag Inaya Node into Applications.\nFirst launch: System Settings → Privacy & Security → Open Anyway." },
      { os: "macOS (Intel)", icon: "🍎", file: "/download/node?os=mac-intel", label: "Download for Intel Mac", sub: ".dmg · Intel", 
        instructions: "Open the .dmg and drag Inaya Node into Applications.\nFirst launch: System Settings → Privacy & Security → Open Anyway." },
      { os: "Linux (AppImage)", icon: "🐧", file: "/download/node?os=linux", label: "Download AppImage", sub: "AppImage · x86_64",
        instructions: "Make it executable and run it:\nchmod +x Inaya-Node-*.AppImage\n./Inaya-Node-*.AppImage" },
      { os: "Linux (.deb)", icon: "🐧", file: "/download/node?os=deb", label: "Download .deb", sub: ".deb · amd64",
        instructions: "sudo dpkg -i Inaya-Node-*.deb" },
    ],
  },
  {
    id: "migration-agent",
    name: "Inaya Migration Agent",
    tagline: "Move files from AWS, Azure or Google Cloud",
    guide: { href: "/documents/inaya-pilot-guide-data-migration.pdf", label: "Migration Agent Guide (PDF, step by step)" },
    description: "Copies your files from Amazon S3, Azure Blob Storage or Google Cloud Storage into Inaya, with a progress bar and time left. Large files resume where they stopped if the connection drops, and files already moved are skipped on the next run. Your cloud keys stay on your computer.",
    note: null,
    webLink: { href: "/business", label: "inayanetwork.com/business" },
    downloads: [
      { os: "Windows", icon: "🪟", file: "/download/migration-agent?os=windows", label: "Download for Windows", sub: ".exe installer · x64",
        instructions: "Run the installer. If Windows shows \"Windows protected your PC\", click More info → Run anyway (the app isn't code-signed yet)." },
      { os: "macOS (Apple Silicon)", icon: "🍎", file: "/download/migration-agent?os=mac", label: "Download for Mac", sub: ".dmg · M1 and newer",
        instructions: "Open the .dmg and drag Inaya Migration Agent into Applications.\nFirst launch: right-click the app → Open, or System Settings → Privacy & Security → Open Anyway." },
      { os: "macOS (Intel)", icon: "🍎", file: "/download/migration-agent?os=mac-intel", label: "Download for Intel Mac", sub: ".dmg · Intel",
        instructions: "Open the .dmg and drag Inaya Migration Agent into Applications.\nFirst launch: right-click the app → Open, or System Settings → Privacy & Security → Open Anyway." },
      { os: "Linux (AppImage)", icon: "🐧", file: "/download/migration-agent?os=linux", label: "Download AppImage", sub: "AppImage · x86_64",
        instructions: "Make it executable and run it:\nchmod +x Inaya-Migration-Agent-*.AppImage\n./Inaya-Migration-Agent-*.AppImage" },
      { os: "Linux (.deb)", icon: "🐧", file: "/download/migration-agent?os=deb", label: "Download .deb", sub: ".deb · amd64",
        instructions: "sudo dpkg -i Inaya-Migration-Agent-*.deb" },
    ],
  },
  {
    id: "inaya-code",
    name: "Inaya Code",
    tagline: "Private code storage for companies, teams and developers",
    description: "Save your code with full history. Everything is encrypted on your computer before it is sent, and only your team holds the key. Works with git, and has a command line for developers. Optional: builds on your own computer or your own GitHub account, and an AI that sees only the files you pick. Companies: part of Inaya Business OS on the Business and Enterprise packages. Everyone else: open inayanetwork.com/code, with 1 GB free.",
    note: null,
    webLink: { href: "/code", label: "inayanetwork.com/code" },
    downloads: [
      { os: "Windows", icon: "🪟", file: "/download/inaya-code?os=windows", label: "Download for Windows", sub: ".exe installer · x64",
        instructions: "Install Git from git-scm.com first if you don't have it. Then run the installer. If Windows shows \"Windows protected your PC\", click More info → Run anyway (the app isn't code-signed yet)." },
      { os: "macOS (Apple Silicon)", icon: "🍎", file: "/download/inaya-code?os=mac", label: "Download for Mac", sub: ".dmg · M1 and newer",
        instructions: "Open the .dmg and drag Inaya Code into Applications.\nFirst launch: right-click the app → Open, or System Settings → Privacy & Security → Open Anyway." },
      { os: "macOS (Intel)", icon: "🍎", file: "/download/inaya-code?os=mac-intel", label: "Download for Intel Mac", sub: ".dmg · Intel",
        instructions: "Open the .dmg and drag Inaya Code into Applications.\nFirst launch: right-click the app → Open, or System Settings → Privacy & Security → Open Anyway." },
      { os: "Linux (AppImage)", icon: "🐧", file: "/download/inaya-code?os=linux", label: "Download AppImage", sub: "AppImage · x86_64",
        instructions: "Make it executable and run it:\nchmod +x Inaya-Code-*.AppImage\n./Inaya-Code-*.AppImage" },
      { os: "Linux (.deb)", icon: "🐧", file: "/download/inaya-code?os=deb", label: "Download .deb", sub: ".deb · amd64",
        instructions: "sudo dpkg -i Inaya-Code-*.deb" },
    ],
  },
].filter((a) => a.released !== false);

/** Parses standard `sha256sum` output ("<hash>  <filename>" per line, filenames only —
 *  no path) into a { filename -> hash } lookup. Tolerant of a missing/empty file (the
 *  fetch itself is wrapped in try/catch by the caller) since checksums may not exist yet
 *  for older builds. */
function parseChecksums(text) {
  const map = {};
  for (const line of text.split("\n")) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (match) map[match[2].trim()] = match[1].toLowerCase();
  }
  return map;
}

function basename(filePath) {
  return filePath.split("/").pop();
}

export default function DownloadHubPage() {
  const [checksums, setChecksums] = useState({});

  useEffect(() => {
    fetch("/downloads/CHECKSUMS.txt")
      .then((res) => (res.ok ? res.text() : ""))
      .then((text) => setChecksums(parseChecksums(text)))
      .catch(() => {}); // no checksums file yet -- verify hints just stay hidden
  }, []);

  return (
    <div className="min-h-screen bg-[#060913] text-[#e2e8f0] font-sans px-4 py-10 md:px-10">
      <div className="max-w-5xl mx-auto">
        <a href="/" className="inline-block text-[#94a3b8] hover:text-slate-300 text-xs font-mono mb-4">← Inaya Network</a>
        <div className="flex items-center gap-2.5 mb-2">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#00f2fe] to-[#4facfe] flex items-center justify-center shrink-0">
            <span className="text-black font-extrabold text-sm">I</span>
          </div>
          <span className="text-white font-extrabold tracking-wide">INAYA</span>
        </div>
        <h1 className="text-3xl md:text-4xl font-extrabold text-white mb-2">
          Inaya Sovereign Enterprise OS <span className="bg-gradient-to-r from-[#00f2fe] to-violet-400 bg-clip-text text-transparent">— Desktop Apps</span>
        </h1>
        <p className="text-[#94a3b8] text-sm mb-2 max-w-2xl">
          Separate desktop apps for Windows, Mac and Linux — the dApp and Business Workspace each have their own installer, auto-updater, and OS Home screen (identity, notifications, search, trust &amp; health status), node operators get the Inaya Node app, and businesses moving from AWS, Azure or Google Cloud get the Inaya Migration Agent. On Windows, the dApp and Business Workspace can pop a module out into its own window running alongside the main one. Pick the one you need below.
        </p>
        <p className="text-amber-400/80 text-xs font-mono mb-10">
          ⚠ Testnet release. If something looks wrong, please report it — that's exactly the feedback we need right now.
        </p>

        {APPS.map((app) => (
          <div key={app.id} className="mb-14">
            <h2 className="text-xl md:text-2xl font-extrabold text-white mb-1">
              {app.name} <span className="text-[#8a96ab] font-semibold">— {app.tagline}</span>
            </h2>
            <p className="text-[#94a3b8] text-sm mb-2 max-w-2xl">{app.description}</p>
            {app.guide && (
              <p className="text-sm mb-2"><a href={app.guide.href} target="_blank" rel="noopener" className="text-[#00f2fe] hover:underline">📘 {app.guide.label}</a></p>
            )}
            {app.note && (
              <p className="text-[#94a3b8] text-sm mb-2 max-w-2xl">
                <strong className="text-slate-200">Wallet connection:</strong>{" "}
                use <strong className="text-[#00f2fe]">WalletConnect</strong> when prompted — MetaMask/Trust/Coinbase need a browser extension, which doesn't exist inside the desktop app. The app detects this automatically and leads with WalletConnect for you.
              </p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4">
              {app.downloads.map((d) => {
                const sha256 = checksums[basename(d.file)];
                return (
                  <div key={d.file} className="bg-[#090d16]/80 border border-white/5 rounded-xl p-6 flex flex-col">
                    <div className="text-3xl mb-3">{d.icon}</div>
                    <h3 className="text-white font-bold text-lg mb-1">{d.os}</h3>
                    <p className="text-[#8a96ab] text-xs font-mono mb-4">{d.sub}</p>
                    <a
                      href={d.file}
                      download
                      className="bg-gradient-to-r from-[#00f2fe] to-[#4facfe] text-black font-bold text-sm rounded-xl px-4 py-2.5 text-center hover:opacity-90 transition-opacity mb-4"
                    >
                      {d.label}
                    </a>
                    <pre className="text-[12px] text-[#94a3b8] font-mono whitespace-pre-wrap leading-relaxed bg-black/30 border border-white/5 rounded-lg p-3 mt-auto">
                      {d.instructions}
                    </pre>
                    {sha256 && (
                      <p className="text-[11px] text-[#8a96ab] font-mono mt-2 break-all">
                        Verify: <code className="text-[#00f2fe]">sha256sum {basename(d.file)}</code> should output{" "}
                        <code className="text-white">{sha256}</code>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {!app.downloads.some((d) => d.os.startsWith("macOS")) && (
              <div className="mt-4 bg-[#090d16]/80 border border-white/5 rounded-xl p-5">
                <p className="text-white text-sm font-bold mb-1">macOS</p>
                <p className="text-[#94a3b8] text-xs">
                  Not available yet. Use {app.name} in your browser at{" "}
                  <a href={app.webLink.href} className="text-[#00f2fe] hover:underline">{app.webLink.label}</a> in the meantime.
                </p>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
