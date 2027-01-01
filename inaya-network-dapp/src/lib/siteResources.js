// src/lib/siteResources.js
//
// Official documents and demo videos, shown on /documents and /videos. They moved out of the About Us page (9 Dec
// 2026: users found About too long). The files keep their old addresses (/documents/*.pdf, /docs/*.pdf, /videos/*.mp4),
// so links already shared still work. Framework-free on purpose.

/** Documents grouped by who they are for. `href` is the file (or page) itself. */
export const DOCUMENT_GROUPS = [
  {
    id: "guides",
    title: "User guides",
    intro: "Step-by-step guides for using Inaya.",
    items: [
      { title: "Inaya Business OS — User Guide", desc: "How to run your company in Business OS: sales, stock, finance, HR, documents and more, with screenshots.", href: "/docs/inaya-business-os-user-guide.pdf", icon: "🏢" },
      { title: "Getting Started with the Inaya dApp", desc: "Connect a wallet, set up your vault passkey, upload and download files, and use the faucet on testnet.", href: "/docs/inaya-dapp-getting-started-guide.pdf", icon: "📘" },
      { title: "Node Operator Guide", desc: "Install the node app on Windows, Mac or Linux, register your node and keep it healthy.", href: "/docs/inaya-node-operator-guide.pdf", icon: "🛰️" },
      { title: "The Complete Inaya Network Guide", desc: "A step-by-step walkthrough of every feature across the web dApp, Business Workspace, mobile, desktop, and developer tools — what it is, why to use it, and exactly how.", href: "/documents/inaya-complete-feature-guide.pdf", icon: "📗" },
    ],
  },
  {
    id: "business",
    title: "For businesses and pilot teams",
    intro: "Guides and background for companies evaluating or piloting Inaya.",
    items: [
      { title: "Business Workspace: The SaaS Engine", desc: "The Business Workspace's own business model and product economics, distinct from the protocol-level pricing.", href: "/documents/inaya-saas-business-model.pdf", icon: "🗂️" },
      { title: "Institutional & Enterprise FAQs", desc: "Compliance-oriented FAQ prepared for institutional and enterprise reviewers.", href: "/documents/inaya-institutional-faqs.pdf", icon: "🏛️" },
      { title: "Pilot Guide — Multi-Cloud Storage (AWS S3 & Azure Blob)", desc: "A step-by-step guide for pilot IT/ops teams: use your existing AWS CLI, Azure tooling, and SDKs against Inaya's real S3- and Azure-compatible endpoints.", href: "/documents/inaya-pilot-guide-multicloud-storage.pdf", icon: "☁️" },
      { title: "Pilot Guide — Google Cloud Storage Compatibility", desc: "A step-by-step guide for pilot IT/ops teams: use Inaya's real Google Cloud Storage-compatible XML API with your existing HMAC credentials and tools.", href: "/documents/inaya-pilot-guide-google-cloud-storage.pdf", icon: "☁️" },
      { title: "Pilot Guide — Advanced Storage Capabilities", desc: "A step-by-step guide for pilot admins: scoped access credentials, version history, compliance-grade locked retention, legal hold, and automated lifecycle policies.", href: "/documents/inaya-pilot-guide-advanced-storage-capabilities.pdf", icon: "🔐" },
      { title: "Inaya Migration Agent Guide", desc: "Step by step: move files from AWS S3, Azure Blob Storage or Google Cloud Storage into Inaya with the Migration Agent desktop app (Windows, Mac, Linux) or its command line.", href: "/documents/inaya-pilot-guide-data-migration.pdf", icon: "📦" },
      { title: "Pilot Guide — Mainframe & Legacy Data Access Virtualization", desc: "A step-by-step guide for pilot IT/ops teams: connect a legacy or relational data source and query it live with standard SQL, a real JDBC driver, a real ODBC driver, or the REST API.", href: "/documents/inaya-pilot-guide-mainframe-legacy-data-access.pdf", icon: "🖥️" },
    ],
  },
  {
    id: "investors",
    title: "For investors and partners",
    intro: "The company, the market and the business model.",
    items: [
      { title: "Executive Summary", desc: "One-page investor overview of the mission, problem, solution, market opportunity, and traction to date.", href: "/documents/inaya-executive-summary.pdf", icon: "📋" },
      { title: "One platform instead of six subscriptions", desc: "A 10-person team paying for Salesforce Starter, Asana Starter and Slack Pro spends $432.40 a month, and still has no accounting, payroll or stock.", href: "/documents/inaya-one-platform-vs-six-subscriptions.pdf", icon: "💡" },
      { title: "Inaya Network — Company Profile", desc: "Official corporate profile covering the executive summary, core architecture, leadership team, and strategic roadmap.", href: "/documents/inaya-company-profile.pdf", icon: "🏢" },
      { title: "Strategic Business Model & Financial Architecture", desc: "Pay-as-you-go pricing, Corporate Reserve plans, TVL engine, and the verified token allocation matrix.", href: "/documents/inaya-business-model.pdf", icon: "📊" },
      { title: "Go-To-Market Strategy", desc: "Institutional GTM strategy covering market opportunity, customer segmentation, product-led growth, developer acquisition, and the 24-month execution roadmap.", href: "/documents/inaya-gtm-strategy.pdf", icon: "🚀" },
      { title: "Enterprise Revenue & Node Reward Architecture", desc: "Executive deck covering the RevenueRouter settlement flow, CorporateEscrow vesting, Proof-of-Storage-gated reward authorization, and Swarm Reserve SLA tier emissions.", href: "/documents/inaya-enterprise-revenue-node-reward-architecture.pdf", icon: "⚙️" },
      { title: "The Inaya Ecosystem, End to End", desc: "The shape of the whole system — storage, node operators, the web dApp, Business Workspace, the AI layer, and every product added since, each labeled by what is proven versus what is not yet verified.", href: "/documents/inaya-ecosystem-overview.pdf", icon: "🗺️" },
    ],
  },
  {
    id: "network",
    title: "Network, developers and community",
    intro: "The protocol, the SDK, node operators and the community.",
    items: [
      { title: "The Inaya Protocol — Whitepaper", desc: "Technical & economic whitepaper covering the custody architecture and tokenomics.", href: "/documents/inaya-whitepaper.pdf", icon: "📄" },
      { title: "Inaya Custody SDK — Developer Guide", desc: "Integration guide and API reference for @inaya-network/custody-sdk.", href: "/documents/inaya-sdk-guide.pdf", icon: "🛠️" },
      { title: "The Node Operator Manifesto", desc: "The 35% node operators' share, uptime requirements, and onboarding steps for hardware/storage node operators.", href: "/documents/inaya-operator-manifesto.pdf", icon: "🖥️" },
      { title: "General User & Community FAQs", desc: "Plain-language FAQ for everyday users, builders, and grant applicants.", href: "/documents/inaya-community-faqs.pdf", icon: "💬" },
      { title: "Desktop Apps — Download & Release Notes", desc: "Windows, Mac and Linux desktop apps for the Inaya Network dApp, the Business Workspace, node operators and the Migration Agent, with WalletConnect wallet support and auto-updates.", href: "/download", icon: "💻", linkLabel: "GO TO DOWNLOAD PAGE →" },
    ],
  },
];

/** Every document, in page order (for search and tests). */
export const ALL_DOCUMENTS = DOCUMENT_GROUPS.flatMap((g) => g.items);

export const DEMO_VIDEOS = [
  { title: "Business Workspace ERP Demo (4 min)", desc: "HR, sales and CRM, invoicing, inventory, tasks and encrypted documents in the desktop-style ERP. Shareable page: inayanetwork.com/business/demo", src: "/videos/inaya-business-workspace-erp-demo.mp4", poster: "/videos/inaya-business-workspace-erp-demo-poster.jpg" },
  { title: "Website Walkthrough (75s)", desc: "Quick tour of the Inaya Network web app — encryption, sharding, and on-chain custody in action.", src: "/videos/inaya-website-demo.mp4" },
  { title: "Mobile App Demo", desc: "The Inaya mobile app — wallet connect, upload, download, and staking on the go.", src: "/videos/inaya-mobile-demo.mp4" },
  { title: "Card Payment Flow Demo", desc: "No-wallet card checkout — Corporate Reserve and Pay-As-You-Go, powered by Stripe.", src: "/videos/inaya-card-payment-demo.mp4" },
];
