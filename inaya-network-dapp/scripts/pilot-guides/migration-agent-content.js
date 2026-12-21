// Inaya Migration Agent — user guide (desktop app + command line).
// Plain-language, step-by-step instructions for moving existing data from
// AWS S3, Azure Blob Storage or Google Cloud Storage into Inaya. Every
// button, flag and env var here matches the shipped tool
// (inaya-migration-agent v0.2.0: desktop/ and bin/inaya-migrate.mjs).

export const migrationAgentGuide = {
  cover: {
    company: "INAYA NETWORK",
    classification: "USER GUIDE",
    kicker: "INAYA MIGRATION AGENT",
    title: "Move Your Existing Cloud Files to Inaya",
    subtitle: "A step-by-step guide to the Inaya Migration Agent: a desktop app for Windows, Mac and Linux (and a command-line tool for IT teams) that copies files from Amazon S3, Azure Blob Storage or Google Cloud Storage into Inaya. Your cloud keys stay on your own computer.",
    docLine: "User Guide · Migration Agent v0.2.0 · December 2026",
  },
  docId: "INAYA-MIGRATION-AGENT-2026",
  sections: [
    {
      number: "01",
      title: "What This Gives You",
      blocks: [
        {
          type: "lead",
          text: "The Inaya Migration Agent runs on your own computer (or a server you control) and copies files from an existing Amazon S3, Azure Blob Storage or Google Cloud Storage bucket straight into Inaya. Nothing passes through a third party, and your cloud keys never reach Inaya's website: they stay in the app's memory for the run only.",
        },
        {
          type: "table",
          headers: ["Feature", "What it means for you"],
          rows: [
            ["Two ways to use it", "A desktop app with buttons for most people, and the same engine as a command-line tool for IT teams and scripts."],
            ["Progress bar and time left", "The agent lists your files first, then shows the percentage, files and bytes done, speed and time remaining."],
            ["Resumes where it stopped", "If the connection drops, the laptop sleeps or you press Stop, start it again with the same details. Files already moved are skipped, and large files (4 MB and over) carry on from the last piece that was uploaded instead of starting again."],
            ["Safe if a file changed", "If a source file changed between runs, that file starts again from the beginning, so old and new data are never mixed."],
            ["Checked", "Every file is checked on Inaya straight after upload. A mismatch is reported as a failure, never ignored."],
            ["Selective", "Move a whole bucket, one folder, or (command line) a list of exact files."],
            ["Safe to preview", "Try run (desktop) or --dry-run (command line) lists what would move without copying anything."],
          ],
        },
      ],
    },
    {
      number: "02",
      title: "Step 1 — Get Your Inaya Keys",
      blocks: [
        {
          type: "lead",
          text: "The agent needs an Inaya storage key to write into your Inaya bucket. You create it once in Business OS.",
        },
        {
          type: "numbered",
          items: [
            { heading: "1. Sign in to Business OS at inayanetwork.com/business.", body: "Use an owner or admin account." },
            { heading: "2. Open Admin, then S3-Compatible Storage (under Storage and IT).", body: "" },
            { heading: "3. Click \"+ New S3 credential\".", body: "Give it a name such as \"migration agent\" so you can recognise it later." },
            { heading: "4. Copy the Access Key ID and the Secret Access Key straight away.", body: "The secret is shown once only. If you lose it, delete the credential and create a new one." },
            { heading: "5. Note the bucket name you want the files to go into.", body: "" },
          ],
        },
      ],
    },
    {
      number: "03",
      title: "Step 2 — Install the Desktop App",
      blocks: [
        {
          type: "lead",
          text: "Download the installer for your computer from inayanetwork.com/download (section \"Inaya Migration Agent\").",
        },
        {
          type: "table",
          headers: ["Computer", "File", "How to install"],
          rows: [
            ["Windows", ".exe installer (x64)", "Run it. If Windows shows \"Windows protected your PC\", click More info, then Run anyway."],
            ["Mac with Apple chip (M1 and newer)", ".dmg (Apple Silicon)", "Open it and drag Inaya Migration Agent into Applications. The first time, right-click the app and choose Open."],
            ["Mac with Intel chip", ".dmg (Intel)", "Same as above."],
            ["Linux", ".AppImage or .deb", "AppImage: make it executable and run it. Debian/Ubuntu: sudo dpkg -i on the .deb file."],
          ],
        },
        {
          type: "note",
          label: "Why the warning?",
          text: "The installers are not signed with a paid Microsoft or Apple certificate yet, so Windows and macOS ask you to confirm the first time you open the app. This is expected during the testnet period.",
        },
      ],
    },
    {
      number: "04",
      title: "Step 3 — Move Your Files with the Desktop App",
      blocks: [
        {
          type: "numbered",
          items: [
            { heading: "1. Where are the files now?", body: "Pick Amazon S3, Azure Blob Storage or Google Cloud Storage, then fill in the fields for that provider (see the table below). Add a folder only if you want to move one folder instead of the whole bucket." },
            { heading: "2. Where should they go in Inaya?", body: "Enter your Inaya bucket name, Access Key ID and Secret Access Key from Step 1. Leave \"Advanced\" alone unless your Inaya contact gave you a different address." },
            { heading: "3. Press Test connection.", body: "The app checks it can read your cloud bucket and write to Inaya, and tells you plainly if a name or key is wrong." },
            { heading: "4. Press Try run.", body: "It lists the files and total size it would move, without copying anything." },
            { heading: "5. Press Start moving.", body: "Watch the progress bar, speed and time left. You can keep working; the app can't be closed by accident while a run is going." },
            { heading: "6. Read the result.", body: "At the end the app shows how many files moved, how many were already in Inaya and how many failed. If any failed, press Start moving again: only the failed ones are retried." },
          ],
        },
        {
          type: "table",
          headers: ["Provider", "What to enter"],
          rows: [
            ["Amazon S3", "Bucket name, region (for example us-east-1), AWS access key ID and secret access key."],
            ["Azure Blob Storage", "Storage account name, container name and the account key (or a connection string)."],
            ["Google Cloud Storage", "Bucket name and an HMAC key: Cloud Console, Cloud Storage, Settings, Interoperability, Create a key for a service account."],
          ],
        },
        {
          type: "note",
          label: "Stopping and carrying on.",
          text: "Press Stop at any time: the file being copied finishes its current piece and the run stops. To carry on later, open the app, enter the same details and press Start moving. The app remembers bucket names and the Inaya key ID between launches, but never a secret key. Its progress records are kept in its own data folder (button \"Open the progress folder\").",
        },
      ],
    },
    {
      number: "05",
      title: "Command Line (for IT Teams)",
      blocks: [
        {
          type: "lead",
          text: "The command-line tool uses the same engine, for servers, scripts and scheduled jobs. It needs Node.js 18 or newer (check with node --version). Your Inaya contact provides the inaya-migration-agent folder.",
        },
        {
          type: "code",
          label: "Install and set your Inaya key (read only from environment variables, never from a flag)",
          text: "cd inaya-migration-agent\nnpm install\nnode bin/inaya-migrate.mjs --help\n\nexport INAYA_ACCESS_KEY_ID=\"<your Inaya Access Key ID>\"\nexport INAYA_SECRET_ACCESS_KEY=\"<your Inaya Secret Access Key>\"",
        },
        {
          type: "code",
          label: "Amazon S3",
          text: "export AWS_ACCESS_KEY_ID=\"<your AWS access key>\"\nexport AWS_SECRET_ACCESS_KEY=\"<your AWS secret key>\"\n\nnode bin/inaya-migrate.mjs migrate \\\n  --source aws --source-bucket my-existing-bucket --source-region us-east-1 \\\n  --dest-endpoint https://www.inayanetwork.com/api/s3 --dest-bucket my-inaya-bucket",
        },
        {
          type: "code",
          label: "Azure Blob Storage",
          text: "export AZURE_STORAGE_ACCOUNT=\"myaccount\"\nexport AZURE_STORAGE_KEY=\"<your Azure storage account key>\"\n# or: export AZURE_STORAGE_CONNECTION_STRING=\"...\"\n\nnode bin/inaya-migrate.mjs migrate \\\n  --source azure --source-bucket my-existing-container \\\n  --dest-endpoint https://www.inayanetwork.com/api/s3 --dest-bucket my-inaya-bucket",
        },
        {
          type: "code",
          label: "Google Cloud Storage",
          text: "export GCS_HMAC_ACCESS_ID=\"<your GCS HMAC access ID>\"\nexport GCS_HMAC_SECRET=\"<your GCS HMAC secret>\"\n\nnode bin/inaya-migrate.mjs migrate \\\n  --source gcs --source-bucket my-existing-gcs-bucket \\\n  --dest-endpoint https://www.inayanetwork.com/api/s3 --dest-bucket my-inaya-bucket",
        },
        {
          type: "bullets",
          items: [
            "<b>Preview only:</b> add --dry-run to list what would move, with nothing copied.",
            "<b>One folder:</b> add --source-prefix documents/2026/.",
            "<b>Exact files:</b> add --objects file1.txt,folder/file2.pdf.",
            "<b>Progress:</b> a live line shows percent, files, bytes, speed and time left (every 15 seconds in a log file). --no-progress hides it; --no-scan starts copying at once without listing first (no totals or time left).",
            "<b>Resume:</b> run the same command again. Moved files are skipped and large files continue from the last uploaded piece.",
          ],
        },
        {
          type: "note",
          label: "The progress files.",
          text: "Each run records progress in inaya-migration-manifest.jsonl (and inaya-migration-manifest.jsonl.parts for large files) in the folder you ran it from, or at --manifest <path>. Keep them until the migration is complete: deleting them makes the next run check every file again.",
        },
      ],
    },
    {
      number: "06",
      title: "Step 4 — Check the Result",
      blocks: [
        {
          type: "numbered",
          items: [
            { heading: "1. Read the summary.", body: "Every run ends with the number of files moved, already in Inaya, and failed. Each failure is named with its reason." },
            { heading: "2. Run again if anything failed.", body: "Only the failed files are retried." },
            { heading: "3. Look in Business OS.", body: "Open Admin, then S3-Compatible Storage, and browse the bucket: your files should be there." },
            { heading: "4. Open a few files.", body: "Download a handful and check they open and match the originals." },
          ],
        },
      ],
    },
    {
      number: "07",
      title: "Good to Know",
      blocks: [
        {
          type: "bullets",
          items: [
            "Inaya is in its testnet period. Keep your original cloud copy until you have checked the files in Inaya.",
            "The agent copies files; it never deletes or changes anything in your AWS, Azure or Google account.",
            "File names and folders are kept. Very large migrations can run for hours: leave the computer on and plugged in, or simply carry on later.",
            "Questions or a failure you can't explain: email support@inayanetwork.com with the summary shown at the end of the run (never send your keys).",
          ],
        },
      ],
    },
  ],
};
