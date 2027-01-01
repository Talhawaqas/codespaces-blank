// Executive Summary — editable content. This is the source of truth for the
// one-page executive summary PDF (public/documents/inaya-executive-summary.pdf).
// Edit this file, then run `node scripts/fundraising-docs/generate.mjs` to
// regenerate the PDF. See scripts/fundraising-docs/README.md.

export const executiveSummary = {
  meta: {
    kicker: "Sovereign Storage DePIN",
    title: "INAYA NETWORK",
    badge: "One-Page Executive Summary",
    date: "January 2027",
  },
  columns: [
    [
      {
        heading: "Problem",
        body: "Organizations and individuals must still trust centralized cloud providers with complete copies of their data. Traditional “encryption” often leaves key control or file reconstruction in the provider’s domain — breach risk, lock-in, unpredictable egress costs, and weak data sovereignty.",
      },
      {
        heading: "Solution",
        body: "Inaya Network provides client-side AES-256 encryption and binary midpoint sharding before data leaves the user’s device. Only the user holds the keys. A complete TypeScript SDK, React components, CLI, and scaffolding tools make integration straightforward. Transparent USDT pricing (PAYG + Corporate Reserve) removes token-volatility friction.",
      },
      {
        heading: "Market Opportunity",
        body: "Cloud storage is a massive, growing market; DePIN and privacy-preserving infrastructure are among the fastest-growing crypto narratives. AI companies and regulated entities increasingly require stronger custody guarantees. Inaya targets developers and Web3/AI startups first, then expands into broader enterprise use cases.",
      },
      {
        heading: "Product & Traction — Current Stage",
        bullets: [
          "Live on BNB Chain Testnet (building since June 2026)",
          "Working web dApp + mobile application",
          "Custody SDK v1.0 complete (encryption, sharding, file/folder ops, sharing, events, retries)",
          "Open-source: React package, CLI, create-inaya-dapp, Storybook, templates",
          "Knowledge Base covering DePIN, encryption, and digital sovereignty",
          "Staking interface and business/pricing flows implemented",
          "Full interactive Proof-of-Storage scheduled for mainnet",
          "Also live: a decentralized Security Layer, an Oracle & Automation Layer, Inaya Learn, an Investor Data Room, desktop apps for Windows, Mac and Linux, four AI assistants, and a Sovereign Enterprise OS tying it all together (identity, notifications, search, trust/health, multi-window desktop)",
          // Additive, September–October 2026 — factual, hedged (hybrid not
          // quantum-safe; mesh not SFU; local-only), off by default.
          "Sept–Oct 2026: a Trust Center, Node Operator Dashboard, Entra/AD identity + MSP, AI Bookkeeper, Managed DB/AI-ML Studio, Secure Chat/Notes/Sharing, post-quantum keys, Meet, and Sovereign Infrastructure (bring-your-own-hardware VMs, AWS CLI, Kubernetes) — testnet only",
        ],
        // Approved addition (2 sentences, see fundraising docs SOW §5) —
        // deliberately prose, not more bullets, to keep this a compression
        // exercise rather than an expansion of the one-page format.
        trailer:
          "Inaya now operates two connected engines: the DePIN storage protocol above, and a Business OS SaaS layer — document management, real business operations (tasks, CRM, procurement, inventory), and a Finance & HR layer, all on one permission foundation — built on the same infrastructure. Shipped and functional on web and mobile; proving repeated business usage and willingness to pay is the next milestone, not yet an established result. In November 2026 the Business Workspace was renamed Inaya Business OS, a Business Operations Platform, and added Inaya Commerce: a point of sale with offline selling (Beta), stock control across branches, loyalty and gift cards, and an Inaya web store with two-way Shopify and WooCommerce sync — back office, front office and online selling on the same stock and books.",
      },
    ],
    [
      {
        heading: "Business Model",
        body: "Pay-As-You-Go storage at 6.49 USDT per TB per month, with retrieval included up to the stored volume, for developers and smaller users. Corporate Reserve annual capacity plans for institutional customers. On-chain revenue routing with transparent splits. Future node rewards and network effects at mainnet.",
      },
      {
        heading: "Team",
        body: "Talha Waqas (Founder & CTO), Yakub Adnan (Co-Founder & Growth Director), Fibha Urooj (Co-Founder & CFO), Umer Farooq Awan (Director, Sales and Finance), Svetoslav Simeonov (Customer Success Manager). Three founders built Inaya Network, using AI tools to move faster: a full product surface and developer platform shipped within four months of founding. Expanding the broader team is a core use of proceeds.",
      },
      {
        heading: "Fundraising Objective",
        body: "Raising to: (1) strengthen engineering and security (audits, mainnet, PoS); (2) grow the core team; (3) accelerate developer adoption and design-partner programs; and (4) prepare distribution and enterprise readiness. Exact round size and terms available on request.",
      },
      {
        heading: "Key Milestones",
        milestones: [
          { label: "Near-term:", text: "Android app live; iOS next, directory listings, first design partners, continued content engine." },
          { label: "Mid-term:", text: "Security audits, full Proof-of-Storage, mainnet preparation, early case studies." },
          { label: "Longer-term:", text: "Mainnet launch, node operator growth, measurable network effects, broader enterprise motion." },
        ],
      },
    ],
  ],
  footer: {
    contact: "Contact Talha Waqas, Founder & CTO · investors@inayanetwork.com · inayanetwork.com",
    note: "Materials: deck, technical docs, and live demo available on request. All claims refer to testnet status unless otherwise noted.",
  },
};
