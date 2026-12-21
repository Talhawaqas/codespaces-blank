import { formatBytes, formatDuration } from "../src/format.js";

const $ = (id) => document.getElementById(id);
const FIELDS = ["sourceBucket", "sourcePrefix", "awsAccessKeyId", "awsSecretAccessKey", "awsRegion", "awsSessionToken", "azureAccount", "azureKey", "azureConnectionString", "gcsAccessId", "gcsSecret", "destBucket", "destAccessKeyId", "destSecretAccessKey", "destEndpoint"];
const provider = () => document.querySelector("input[name=provider]:checked").value;
const form = () => ({ provider: provider(), ...Object.fromEntries(FIELDS.map((k) => [k, $(k).value.trim()])) });

let busy = false;
let dry = false;
let counts = {};

function showProvider() {
  const p = provider();
  document.querySelectorAll("[data-for]").forEach((el) => (el.hidden = el.dataset.for !== p));
  $("bucketLabel").textContent = p === "azure" ? "Container name" : "Bucket name";
}
document.querySelectorAll("input[name=provider]").forEach((r) => r.addEventListener("change", showProvider));

function message(text, tone = "") {
  const m = $("message");
  m.hidden = !text;
  m.textContent = text || "";
  m.className = "message " + tone;
}

function log(text, cls = "") {
  const li = document.createElement("li");
  li.textContent = text;
  if (cls) li.className = cls;
  const ol = $("log");
  ol.appendChild(li);
  while (ol.children.length > 500) ol.firstChild.remove();
  ol.scrollTop = ol.scrollHeight;
  $("logCount").textContent = ol.children.length;
}

function setBusy(b) {
  busy = b;
  ["btnTest", "btnDry", "btnStart"].forEach((id) => ($(id).disabled = b));
  $("btnStop").hidden = !b;
  $("btnStop").disabled = false;
  document.querySelectorAll("input").forEach((i) => (i.disabled = b));
}

function missing(f) {
  const need = [["sourceBucket", f.provider === "azure" ? "Container name" : "Bucket name"]];
  if (f.provider === "aws") need.push(["awsAccessKeyId", "AWS access key ID"], ["awsSecretAccessKey", "AWS secret access key"]);
  if (f.provider === "azure" && !f.azureConnectionString) need.push(["azureAccount", "Storage account name"], ["azureKey", "Account key"]);
  if (f.provider === "gcs") need.push(["gcsAccessId", "HMAC access ID"], ["gcsSecret", "HMAC secret"]);
  need.push(["destBucket", "Inaya bucket name"], ["destAccessKeyId", "Inaya access key ID"], ["destSecretAccessKey", "Inaya secret access key"]);
  const gaps = need.filter(([k]) => !f[k]);
  if (gaps.length) $(gaps[0][0]).focus();
  return gaps.map(([, label]) => label);
}

function progress(p) {
  const bar = document.querySelector(".bar");
  bar.classList.toggle("indeterminate", p.percent == null);
  if (p.percent != null) {
    $("barFill").style.width = p.percent.toFixed(1) + "%";
    bar.setAttribute("aria-valuenow", Math.round(p.percent));
  }
  $("pct").textContent = p.percent == null ? "-" : `${p.percent.toFixed(p.percent < 10 ? 1 : 0)}%`;
  $("objs").textContent = p.totalObjects != null ? `${p.objectsDone} of ${p.totalObjects}` : String(p.objectsDone);
  $("bytes").textContent = p.totalBytes != null ? `${formatBytes(p.bytesDone)} / ${formatBytes(p.totalBytes)}` : formatBytes(p.bytesDone);
  $("rate").textContent = p.rateBytesPerSec > 0 ? `${formatBytes(p.rateBytesPerSec)}/s` : "-";
  $("eta").textContent = p.percent === 100 ? "done" : p.etaSeconds != null ? formatDuration(p.etaSeconds) : "-";
  if (p.key) $("current").textContent = "Now: " + p.key;
}

window.agent.onEvent((ev) => {
  switch (ev.type) {
    case "manifest":
      if (ev.prior) log(`Found the record of an earlier run (${ev.prior} file(s)). Finished files will be skipped.`);
      break;
    case "scanning":
      $("current").textContent = "Listing the files...";
      break;
    case "scanned":
      log(`Found ${ev.totalObjects} file(s)${ev.totalBytes != null ? `, ${formatBytes(ev.totalBytes)}` : ""}.`);
      break;
    case "progress":
      if (!dry) progress(ev);
      break;
    case "inventory":
      log(`would copy  ${ev.key}  (${formatBytes(ev.sizeBytes)})`);
      break;
    case "skip":
      log(`already there  ${ev.key}`);
      break;
    case "resume":
      log(`carrying on  ${ev.key}  (${ev.partsReused} of ${ev.totalParts} pieces were already uploaded)`);
      break;
    case "retry":
      log(`trying again  ${ev.key}  (${ev.phase}, attempt ${ev.attempt}): ${ev.error}`);
      break;
    case "migrated":
      log(`copied and checked  ${ev.sourceKey}  (${formatBytes(ev.byteSize)})`, "ok");
      break;
    case "failed":
      log(`FAILED  ${ev.sourceKey}: ${ev.failureReason}`, "fail");
      break;
    case "close-blocked":
      message("A move is running. Press Stop first, then close the window.", "warn");
      break;
  }
});

async function run(dryRun) {
  const f = form();
  const gaps = missing(f);
  if (gaps.length) return message("Please fill in: " + gaps.join(", ") + ".", "bad");
  dry = dryRun;
  $("log").innerHTML = "";
  $("logCount").textContent = "0";
  $("result").hidden = true;
  $("progress").hidden = dryRun;
  if (!dryRun) progress({ percent: null, objectsDone: 0, bytesDone: 0, rateBytesPerSec: 0 });
  message(dryRun ? "Listing the files. Nothing is copied." : "Moving files. You can keep working; leave this window open.");
  setBusy(true);
  const r = await window.agent.start(f, dryRun);
  setBusy(false);
  message("");
  const box = $("result");
  box.hidden = false;
  if (r.error) {
    box.className = "result bad";
    box.textContent = "Could not run: " + r.error;
    return;
  }
  const s = r.summary;
  counts = r.counts;
  if (dryRun) {
    box.className = "result";
    box.textContent = `Try run finished: ${counts.listed} file(s)${counts.bytesListed != null ? `, ${formatBytes(counts.bytesListed)}` : ""} found, ${counts.skip} already in Inaya. Nothing was copied. Press Start moving when ready.`;
    $("logBox").open = true;
    return;
  }
  const stopped = s.stopped ? " You pressed Stop: press Start moving to carry on." : "";
  box.className = "result " + (counts.fail ? "bad" : "good");
  box.textContent = counts.fail
    ? `${counts.ok} file(s) copied, ${counts.skip} already there, ${counts.fail} failed. Press Start moving again to retry the failed ones; big files carry on where they stopped.${stopped}`
    : `Done. ${counts.ok} file(s) copied and checked, ${counts.skip} were already in Inaya.${stopped}`;
  if (counts.fail) $("logBox").open = true;
}

$("btnStart").addEventListener("click", () => run(false));
$("btnDry").addEventListener("click", () => run(true));
$("btnStop").addEventListener("click", async () => {
  $("btnStop").disabled = true;
  message("Stopping after the file in progress...", "warn");
  await window.agent.stop();
});
$("btnTest").addEventListener("click", async () => {
  const f = form();
  const gaps = missing(f);
  if (gaps.length) return message("Please fill in: " + gaps.join(", ") + ".", "bad");
  setBusy(true);
  $("btnStop").hidden = true;
  message("Testing...");
  const r = await window.agent.test(f);
  setBusy(false);
  if (r.error) return message(r.error, "bad");
  const line = (name, x) => `${name}: ${x.ok ? "connected" : "not connected (" + x.error + ")"}`;
  message(`${line("Current storage", r.source)}\n${line("Inaya", r.destination)}`, r.source.ok && r.destination.ok ? "good" : "bad");
});
$("openFolder").addEventListener("click", (e) => {
  e.preventDefault();
  window.agent.openFolder();
});

const info = await window.agent.info();
$("version").textContent = "v" + info.version;
$("destEndpoint").placeholder = info.defaultEndpoint;
for (const [k, v] of Object.entries(info.saved || {})) {
  if (k === "provider") {
    const r = document.querySelector(`input[name=provider][value="${v}"]`);
    if (r) r.checked = true;
  } else if ($(k)) $(k).value = v;
}
showProvider();
