// app/download/layout.js — see app/business/layout.js for why this
// pattern (server layout carrying metadata for a client page.js) exists.

export const metadata = {
  alternates: { canonical: "/download" },
  title: "Download Inaya — Desktop Apps for Windows, Mac & Linux | Inaya Network",
  description: "Get the Inaya Network dApp, Business Workspace, Inaya Node and Inaya Migration Agent desktop apps for Windows, Mac and Linux — system-tray native apps with auto-updates and WalletConnect support.",
};

export default function DownloadLayout({ children }) {
  return children;
}
