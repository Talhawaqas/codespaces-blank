---
slug: inaya-code
title: Inaya Code
description: A private home for your code with full history. It is encrypted on your own device before it reaches us, and only your team holds the key.
product: Inaya Code
category: guide
contentType: Product Guide
audience: [developer, business-admin, enterprise-it]
status: live
version: current
tags: [code, git, private repositories, encryption, git lfs]
lastVerifiedAt: "2026-12-24"
relatedDocs: [business-workspace, storage]
---

## Overview

Inaya Code keeps a company's or a developer's code safe, with every version kept. Your code is encrypted on your own device before it reaches us. We don't have the key, so we can't read it.

There are two ways to use it:

- **In Inaya Business OS**, for companies on the Business and Enterprise packages. Sign in, open **All apps** and choose **Inaya Code**. 20 GB is free. Encrypted files are kept in private cloud storage.
- **On the Inaya dApp**, for one person or a small team. Open [inayanetwork.com/code](/code) and sign in with a wallet or a link sent to your email. 1 GB is free for up to 10 people. Encrypted files are kept on IPFS.

## What you can do

- Keep all your code in one place and go back to any earlier version.
- Work together: each person gets the others' changes with one button, or with `git pull` and `git push`.
- Read files, history and changes, compare versions and search a whole project in the browser. The search runs on your own device.
- Store big files up to 5 GB each with Git LFS.
- Bring an existing Git folder, with its whole history.
- Use the app for Windows, Mac and Linux from the [download page](/download), or normal Git commands.

## What we can and can't see

- **We can't see:** your code, file names, project names, branches, change notes and big files.
- **We can see:** your company and user names, how many projects you have, the storage used, and when changes are saved, by whom and how big they are.

No AI reads your code unless you decide so. The AI help in Inaya Business OS has no access to it, and Inaya Code AI is off until the owner switches it on.

## Inaya Code AI

Inaya Code AI answers questions about your code and suggests changes. It costs $29 a month for the whole company (€29, £25 or PKR 3,500), with 1,000 questions a month. Add it in **Billing > Add-ons**, or on the first page of your space on Inaya Network. The owner then switches it on under **Inaya Code AI**.

How a question works, in the Inaya Code app:

1. Press **Ask AI** on a project, write your question and tick the files the AI may see. Nothing else is sent.
2. The app shows you the exact text before it leaves your computer. Passwords and keys it recognises are hidden. Files such as `.env`, key files and certificates are never sent. A password that looks like normal text can't be recognised, so read the text first.
3. The AI suggests changes. Nothing in your files changes until you tick a change and press **Apply**. You can undo it. When you press **Save and send**, the work is saved under your own name.

An AI makes mistakes. Read and test every change.

**Where the text goes.** With Inaya's AI, the text you picked goes through our server to Google, and the answer comes back the same way. We don't keep the question or the answer, only how many questions were asked and by whom. With your own AI account (Google Gemini, Claude, ChatGPT, or another service that works the same way) the app talks to that service directly and Inaya sees nothing of it. Your key stays on your computer, and that company bills you. You can also use an AI that runs on your own computer. Then nothing leaves it.

**Your own AI tools.** Claude Desktop, Claude Code, Cursor and other tools that can start a local MCP server can work with your projects. In the app, tick the files, press **Let my own AI tools read these files**, and copy the settings into your tool once. The tool sees only those files, for 8 hours. It can only leave suggestions, which wait in the app until you apply them.

**What the owner decides.** AI on or off, whether people may use their own AI accounts and tools, and which projects stay away from AI. To keep single files away, put a file called `.inaya-ai-ignore` in the project and list them there, written like a `.gitignore`.

In a terminal, `inaya-code ai` shows the same functions.

## Your backup files matter

We don't have your key, so we can't reset it. When you start, you save and check two files: your own backup file and a recovery file for the company or team. If every backup file and the recovery file are lost, nobody can open the code again, and that includes us. Keep the files and their passwords in separate places, and give a copy of the recovery file to a second person you trust.

Check them now and then: under **Your key**, press **Test a backup file**. It shows whether the file still opens your projects and changes nothing.

## Getting started

1. Open Inaya Code and press **Start**. Your keys are made on your own device.
2. Save your backup file and the recovery file, and check them as the screen asks.
3. Create a project.
4. Under **People**, invite your team. Send each person their invite code yourself. It works once, for 7 days.
5. Under **Use it on your computer**, create an access code. Install Git and the Inaya Code app, then connect with the access code and your backup file.

## Packages

Team and DevOps cost the same in Business OS and on the dApp.

| | What you get | Per month |
|---|---|---|
| **Included** (in Business, and free on the dApp) | Private storage (20 GB in Business, 1 GB on the dApp), history, signed saves, search, going back, bringing an existing project over | No extra cost |
| **Inaya Code Team** | Also: who may open each project, protected branches, reviews and issues | $79 |
| **Inaya Code DevOps** | Everything in Team, plus builds and tests on your own machines, deployments with approval, secrets and scanning. In Business OS also ERX alerts | $199 |
| **Inaya Code AI** | Can be added to any of these, also to Enterprise: questions about files you pick and suggested changes, 1,000 questions a month for the whole company or space | $29 |

Team and DevOps cover up to 10 developers. AI covers everyone. An extra developer costs $8 a month with Team and $20 with DevOps. Enterprise includes DevOps for all its users. The [pricing page](/business/pricing) shows the prices in other currencies.

**In Business OS**, the owner or an admin adds a package under **Billing**, **Choose add-ons**.

**On the dApp**, the owner of the space opens **Your package**, chooses Team or DevOps, the number of developers and a month or a year (a year costs 10 months), and pays by card with the link shown. The package opens when we have confirmed the payment, usually within one working day (Monday to Saturday). Nothing is charged automatically. If you change the package, what is left of the old one is added as extra days, by its price. Up to 15 extra developers can be added.

If a package ends, nothing is deleted. You can still read everything, save to your projects, change the people on a project and remove protection, but you can't start new reviews, issues or builds.

## Working together with Team and DevOps

- **Who can open this project:** choose the people, and whether each may read or also write.
- **Protected branches:** the main branch changes only through a review that somebody else approved. Every device checks this by itself.
- **Reviews and issues:** comment on a line, approve or ask for changes, and keep a list of bugs and tasks. The text is encrypted like your code.
- **Builds:** add a file named `inaya-pipeline.json` to the project and join a Linux computer of yours with Docker. The commands run there, never on our side. The owner or an admin approves the file first.
- **No Linux computer?** A project can build and test on your own GitHub account instead. Add a machine on the website, then run `inaya-code machine github` on any computer with the app. It gives you one file and one key for a private GitHub repository that holds nothing else. Your project never becomes a GitHub repository, but **while a build runs, its code is readable on GitHub's machine**. So decide this per project. GitHub looks for work once an hour, or when you press Run workflow, and counts the minutes on your GitHub plan. Deployments and their secrets always stay on a machine of your own.
- **Deployments:** each environment, for example production, has its own approvals. Secrets are locked for the deploying machine, and nobody can read them back.
- **ERX (Business OS only):** if the company switches it on, ERX points out failed builds, deployments that wait for approval and late dates. It never sees your code and can't deploy anything.

## Storage and price

| Storage | Per month | Per year |
|---|---|---|
| 100 GB | $9 | $90 |
| 500 GB | $29 | $290 |
| 1 TB | $59 | $590 |
| 5 TB | $279 | $2,790 |
| 10 TB | $549 | $5,490 |

A maintenance fee is added once a year: $12 up to 1 TB, $24 for 5 TB and $48 for 10 TB. 100 GB by the month is paid three months at a time. The total is shown before you order, and nothing is charged automatically. The owner or an admin presses **Get more storage** in Inaya Code. When a plan ends, your code stays and you can still read it. Only new uploads stop.

## Going back after a mistake

If something is overwritten or removed, the owner or an admin can bring it back: open the project, open **Earlier versions**, choose one marked **Good** and press **Go back to this version**. Newer work stays in the list, so you can return to it.

Versions from the last 30 days are kept. In a very busy project some may be removed sooner. They don't count towards your storage. This also means that something you remove from a project can stay in an earlier version for up to 30 days. Deleting the whole project removes every version at once.

## Freeing space

When a branch with big files is deleted, the files stay stored. The owner or an admin can open the project, open **Big files nobody uses** and look for them. Files that no version needs can be removed after 30 days.

If an upload breaks off, just send again. It continues where it stopped.

## Deleting a project

Delete a project and it's removed from our storage straight away. Its key disappears from our backups within 14 days, and after that nobody can open any copy that was left behind. Copies on people's own computers stay there.

## Limits

- We can't run, test or review your code on our side, because we can't read it. AI help sees only what a person picks and sends. Builds run on your own computer, or on your own GitHub account if you choose that for a project.
- Projects over 250 MB open in the app instead of the browser.
- Someone who already had the code on their own computer keeps that copy after they leave. Remove them, then press **Change the company key** to protect everything saved from then on.
