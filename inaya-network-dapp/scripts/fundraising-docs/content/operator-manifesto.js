// Inaya Node Operator Manifesto — editable content. Source of truth for
// public/documents/inaya-operator-manifesto.pdf. Edit this file, then run
// `node scripts/fundraising-docs/generate.mjs`. See README.md.
//
// This is the first tracked source this PDF has ever had in this repo —
// previously it was a raw exported binary swapped in directly, same
// pre-history as the other docs this pipeline already covers.
//
// Content changes from the previous binary, all previously discussed and
// approved with the founder (Combined Node Registry SOW):
//   - Node share: 35% of every storage payment for all operators together
//     (founder decision, 1 Jan 2027). The earlier capacity levels were removed.
//   - Getting Started: "Download Docker Core" replaced with installing
//     @inaya-network/node-daemon (Docker was ruled out — most operators are
//     on Windows, and Docker Desktop is a heavier ask than a native daemon).
//   - "receives their USDT instantly" replaced with accurate language about
//     the 36-hour settlement timelock (InayaNodeRegistry.sol's
//     queueSettlement -> releaseSettlement window) — the "you never have to
//     claim it" promise still holds (a backend relayer calls release
//     automatically), it just isn't instant anymore, and shouldn't claim to
//     be.
//   - New: mainnet assignment priority threshold, now that one's actually
//     defined (90+ days at 95%+ testnet uptime) instead of an unspecified
//     future claim.
//
// ADDITIVE EDIT (October 2026) — Section 03 gained one new subsection,
// parallel to the existing "New: Contribute to the Security Layer" one,
// on the hybrid post-quantum key-establishment layer. Kept deliberately
// brief: it secures sharing/key-establishment upstream of a node, not the
// node's own storage/commission mechanics, which are entirely unchanged.

export const operatorManifesto = {
  cover: {
    company: "INAYA NETWORK",
    classification: "LIVE & VERIFIED",
    kicker: "DEPIN ARCHITECTURE OVERVIEW",
    title: "The Node Operator Manifesto",
    subtitle: "Monetize Your Idle Hardware. Secure Enterprise Assets. Earn Decentralized USDT Payouts.",
    metaItems: [
      { label: "Target Audience", value: "Data Centers, Miners & Web3 Enthusiasts" },
      { label: "Settlement Protocol", value: "BNB Chain Smart Contracts" },
      { label: "Payout Currency", value: "USDT (Stablecoin)" },
      { label: "Network Status", value: "Active Testing Phase" },
    ],
  },
  intro: {
    kicker: "DEPIN ARCHITECTURE",
    title: "Sovereign Data Storage",
    subtitle: "Powered by DePIN — encrypted, sharded, and settled across a distributed swarm of independent node operators.",
  },
  docId: "INAYA-NODE-MANIFESTO-2026-V2",
  sections: [
    {
      number: "01",
      title: "Why Join the Swarm?",
      blocks: [
        {
          type: "note",
          text: "Stop letting your surplus storage capacity depreciate. The Inaya Network transforms your idle drives into cash-generating enterprise infrastructure, protected by trustless mathematics.",
        },
        {
          type: "paragraphs",
          text: [
            "Traditional cloud providers like AWS and Google Cloud monopolize the $200B+ data storage industry. The Inaya Network (DePIN) disrupts this by decentralizing the physical hardware layer. We provide the cryptographic software, the zero-knowledge frontend, and the corporate clients. You provide the hard drive space.",
            "By becoming an Inaya Node Operator, you join a global distributed fleet that stores heavily encrypted, mathematically sliced data shards. In exchange for your hardware's storage and bandwidth, you earn consistent USDT revenue transferred to your Web3 wallet via our automated settlement smart contracts.",
          ],
        },
        {
          type: "columns",
          items: [
            {
              heading: "Stablecoin Payouts",
              body: "Unlike other networks that pay in volatile native tokens, your storage payments are settled strictly in USDT, ensuring predictable ROI.",
            },
            {
              heading: "Zero-Knowledge Liability",
              body: "You only store encrypted binary shards. Because you never hold complete files, you have absolute zero legal liability regarding the data contents you host.",
            },
            {
              heading: "No Expensive Rigs Required",
              body: "Forget GPU mining. You don't need expensive compute hardware. A standard server or PC with a strong internet connection and reliable HDD/SSD space is enough.",
            },
            {
              heading: "Your Own Dashboard (September 2026)",
              body: "A dedicated operator dashboard — separate wallet-signed login, real uptime history, real on-chain registration and earnings reads, and a qualification tracker — so you always know exactly where you stand, without digging through a block explorer.",
            },
          ],
        },
      ],
    },
    {
      number: "02",
      title: "How Node Operators Are Paid",
      blocks: [
        {
          type: "lead",
          text: "Node operators receive 35% of every storage payment. It is shared between the nodes that store the files and pass the storage checks, and paid out over 12 months.",
        },
        {
          type: "table",
          headers: ["Storage package", "Price per year", "Node operators' 35%"],
          rows: [
            ["250 TB", "17,970 USDT", "6,289.50 USDT"],
            ["500 TB", "34,740 USDT", "12,159 USDT"],
            ["1,000 TB", "65,880 USDT", "23,058 USDT"],
          ],
        },
        {
          type: "note",
          label: "One share for every operator —",
          text: "The 35% is the total for all operators together, not a rate for each node. There are no commission levels: a larger node does not receive a higher percentage.",
        },
        {
          type: "subsection",
          heading: "Uptime and Storage Checks",
          body: "Customers need reliable access to their files, so a node needs at least 90% uptime to earn. It must also pass regular storage checks showing that it holds the data.",
        },
        {
          type: "note",
          label: "Testnet status —",
          text: "The testnet contract still carries earlier capacity-based rates; it will be aligned with the 35% share before mainnet.",
        },
      ],
    },
    {
      number: "03",
      title: "Initialize Your Node",
      blocks: [
        {
          type: "lead",
          text: "The Inaya ecosystem is designed for frictionless onboarding. Payments are calculated automatically and released to your wallet over 12 months without any action on your part. Each payment waits 36 hours before release, as a security check.",
        },
        {
          type: "numbered",
          items: [
            { heading: "Install the Inaya Node Daemon —", body: "Windows, macOS, or Linux. No Docker required." },
            { heading: "Register your node —", body: "Set your storage capacity and connect your wallet." },
            { heading: "Start earning —", body: "The daemon runs in the background and reports uptime automatically." },
          ],
        },
        {
          type: "subsection",
          heading: "Automated Batch Settlement",
          body: "Our backend coordinator aggregates node telemetry over a 7-day period. At the end of the settlement cycle, the coordinator queues a secure, gas-optimized batch transaction on the BNB Chain.",
        },
        {
          type: "lead",
          text: "Thanks to our robust smart contract engineering, even if an individual operator's queued settlement encounters an error, the system safely skips and logs the fault — every other node operator's payout still proceeds on schedule.",
        },
        {
          type: "subsection",
          heading: "Mainnet Assignment Priority",
          body: "Operators who maintain 95%+ uptime for at least 90 consecutive days on the testnet Watcher Program earn priority access when mainnet node assignments open.",
        },
        {
          type: "subsection",
          heading: "New: Contribute to the Security Layer",
          body: "The same node-daemon you're already running now supports a second, independent way to contribute: inaya-node-daemon report <indicator> submits a signed observation to Inaya's decentralized threat-intelligence network — the same reputation-weighted, on-chain-confirmed system that powers the public Inaya Firewall. It's a separate track from storage payments, using the identity you've already registered.",
        },
        {
          type: "subsection",
          heading: "New: Stronger Encryption Upstream (October 2026)",
          body: "A hybrid post-quantum key-establishment layer (the existing classical X25519 exchange combined with ML-KEM-768) now protects sharing and device-key establishment upstream of where your node ever sees data. It changes nothing about how your node stores shards, how uptime is scored, or how payments are calculated — those remain exactly as described above.",
        },
        {
          type: "quote",
          text: "Ready to deploy? Install the Inaya Node Daemon and register your wallet to begin.",
        },
      ],
    },
  ],
};
