---
slug: security-layer
title: Security Layer
description: A decentralized, node-reported threat registry with reputation-weighted confirmation — public, not a single company's private blocklist.
product: Security
category: concept
contentType: Product Guide
audience: [security-team, developer, enterprise-it]
status: live
version: current
tags: [security, threat-registry, node-reputation, post-quantum, pqc]
lastVerifiedAt: "2026-10-10"
relatedDocs: [business-workspace, secure-collaboration]
---

## Overview

The Security Layer ("Inaya Firewall") is a decentralized threat-intelligence network: node operators report observed threats, and confirmation is reputation-weighted rather than trusting any single reporter — a public feed, not one company's private blocklist.

## What's live

- Node-reported threat indicators with a real on-chain reputation system for reporters.
- A public Security transparency page and a Security AI Assistant, on both web and mobile.
- A mobile Security screen — protection mode, destination checker, allow/blocklist.
- In-app wallet-attack protection — the threat registry wired directly into the cross-chain Bridge's recipient-address field, with live threat warnings before you send.
- A Desktop OS-level firewall enforcement layer (Windows/Linux) — built and code-reviewed, but not yet verified on real hardware, so it's stated as such rather than claimed live.

## Post-quantum key establishment (December 2026)

A powerful quantum computer could one day break the elliptic-curve keys used almost everywhere today, and someone could store encrypted data now to open it then. So where Inaya's apps lock a key to a person or a device, they now use two locks together: the usual elliptic-curve one and **ML-KEM-768**, the standard NIST published as FIPS 203. Both have to be broken to open anything.

| Where | What is used | From when |
| --- | --- | --- |
| File requests | P-256 and ML-KEM-768 | Requests created since the update |
| Secure Notes | P-256 and ML-KEM-768 | New vaults, and older ones the next time you unlock them; it covers keys locked after that |
| Secure Chat | X-Wing (X25519 and ML-KEM-768) | New conversations, once everyone in them has opened Secure Chat after the update |
| Inaya Code | P-256 and ML-KEM-768 | Keys made since the update, including the company recovery key and build machines |

Everything locked before the update still opens as before, with the protection it had when it was made.

- **What it doesn't cover:** keys locked before the update; meetings, which are protected by the browser's own WebRTC encryption; digital signatures, which still use elliptic curves; and wallet-based sharing in the dApp, where the keys come from your wallet.
- **The files themselves** are encrypted with AES-256, or AES-128 in older chats. This change is about how their keys are shared.
- **No quiet downgrade:** in Inaya Code, a key that has the post-quantum half refuses anything locked without it. In Secure Notes, losing that half counts as a changed key, and you are warned.
- **How it was checked:** our tests open ML-KEM boxes made by OpenSSL and the other way round, and prove that either half alone is not enough. An outside security review hasn't been done yet.
- **The code used:** ML-KEM comes from the open-source `@noble/post-quantum` library, and from `mlkem` in Secure Chat. We didn't write our own.
- When you revoke a device, its post-quantum keys are revoked too.

## Report a threat

Any registered node operator can submit a signed observation via the `@inaya-network/node-daemon` CLI — see the [node-daemon CLI reference](/docs/cli/node-daemon).

## Related

- [Business Workspace](/docs/products/business-workspace)
- [Secure Collaboration](/docs/products/secure-collaboration)
