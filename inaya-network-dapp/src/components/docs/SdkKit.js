// The developer SDK kit: moved here from the About Us page so everything a
// developer needs lives in the Developer Documentation.
export default function SdkKit() {
  return (
    <section
      id="sdk-kit"
      className="scroll-mt-20 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-5 sm:p-6"
    >
      <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Developer SDK kit</h2>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 break-words">
        The <code className="font-mono text-[#0B63E5] dark:text-[#5AA9FF]">@inaya-network/custody-sdk</code> developer SDK
        lets you build directly on Inaya's encryption, sharding and on-chain custody layer.
      </p>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        The kit includes the TypeScript SDK, a React package, command-line tools, project scaffolding with
        create-inaya-dapp, a live Storybook and ready-made templates. The API covers secure uploads, delete,
        rename, move, sharing, folders, retries, upload progress callbacks, event listeners, error handling and
        full TypeScript types. Client-side AES-256 encryption, binary sharding and on-chain metadata come built in,
        so you don't have to build the storage layer yourself.
      </p>
      <div className="mt-4 flex flex-col sm:flex-row gap-3">
        <a
          href="/docs/sdk"
          className="rounded-lg bg-[#0B63E5] text-white text-sm font-medium px-4 py-2 text-center hover:bg-[#0952BE]"
        >
          SDK Reference
        </a>
        <a
          href="/docs/cli"
          className="rounded-lg border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-medium px-4 py-2 text-center hover:border-[#0B63E5]"
        >
          CLI Reference
        </a>
        <a
          href="https://github.com/Talhawaqas/custody-sdk"
          target="_blank"
          rel="noreferrer"
          className="rounded-lg border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-medium px-4 py-2 text-center hover:border-[#0B63E5]"
        >
          View the SDK on GitHub
        </a>
      </div>
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
        GitHub access to the SDK source is currently by invite. Contact us for collaborator access.
      </p>
    </section>
  );
}
