// Resumax web page. Talks only to this local server (token from the page's meta tag).
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const TOKEN = document.querySelector('meta[name="rt-token"]').content;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// LaTeX-formatted bullet -> readable text
const plain = (s) => String(s ?? "").replace(/\\(?:textbf|textit|emph|underline|texttt)\{([^{}]*)\}/g, "$1")
  .replace(/\$\\times\$/g, "×").replace(/\$\\sim\$/g, "~").replace(/\$\\pm\$/g, "±").replace(/\$\|\$/g, "|")
  .replace(/\$\\(?:to|rightarrow)\$/g, "→").replace(/\\([%$&#_{}])/g, "$1");
// Points are stored with LaTeX formatting but edited as plain text, with **bold** for bold.
const SYMBOLS = [["$\\times$", "×"], ["$\\sim$", "~"], ["$\\pm$", "±"], ["$\\approx$", "≈"], ["$\\geq$", "≥"], ["$\\leq$", "≤"],
  ["$\\to$", "→"], ["$\\rightarrow$", "→"], ["$\\nearrow$", "↗"], ["$\\cdot$", "·"], ["$|$", "|"], ["$R^2$", "R²"]];
function friendly(s) {
  let t = String(s ?? "").replace(/\\textbf\{([^{}]*)\}/g, "**$1**");
  for (const [tex, ch] of SYMBOLS) t = t.replaceAll(tex, ch);
  return t.replace(/\\([%$&#_])/g, "$1");
}
function unfriendly(s) {
  let t = String(s ?? "").replace(/(?<!\\)([%$&#_])/g, "\\$1").replace(/\*\*([^*]+)\*\*/g, "\\textbf{$1}");
  for (const [tex, ch] of SYMBOLS) if (ch !== "|") t = t.replaceAll(ch, tex);
  return t;
}
// what a point looks like on paper: bold kept, measurable results marked with the highlighter
const NUMBER = /(?<![A-Za-z\d.])((?:\$|~)?\d[\d,]*(?:\.\d+)?(?:\s?(?:%|×|x\b|K\b|M\b|ms\b|s\b|GB\b|seconds?\b|minutes?\b|hours?\b|days?\b|weeks?\b|months?\b))?\+?)/g;
const onPaper = (text) => esc(text).replace(/&#39;/g, "'").replace(NUMBER, "<mark>$1</mark>").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
const rankedBy = (mode) => ({ offline: "Matched by keywords", local: "Matched on this computer" }[mode] || "Ranked by Claude");
const usesAI = () => ["api", "claude-code"].includes(health?.mode);
const fmtK = (n) => (n ? (n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(n)) : "0");
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");

class ApiError extends Error {
  constructor(message, status, errors = [], code = "") { super(message); this.status = status; this.errors = errors; this.code = code; }
}

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", "X-RT-Token": TOKEN, ...(opts.headers || {}) } });
  if (!r.ok) {
    let msg = r.statusText, errors = [], code = "";
    try {
      const body = await r.json();
      const d = body.detail ?? body;
      if (typeof d === "string") msg = d;
      else if (Array.isArray(d)) msg = d.map((x) => x.msg).join("; ");
      else { msg = d.message || msg; errors = d.errors || []; code = d.code || body.code || ""; }
    } catch { /* not JSON */ }
    if (r.status === 401) msg = "This page is out of date. Reload it.";
    throw new ApiError(msg, r.status, errors, code);
  }
  return (r.headers.get("content-type") || "").includes("json") ? r.json() : r.text();
}

// ---------------------------------------------------------------- tabs
const views = ["tailor", "bank", "history", "settings"];
$$("header nav button").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));
function show(view) {
  if (!views.includes(view)) view = "tailor";
  document.body.classList.remove("setup");
  $("#setup").hidden = $("#stepsNav").hidden = true;
  $$("header nav button").forEach((b) => b.setAttribute("aria-selected", b.dataset.view === view));
  $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + view));
  history.replaceState(null, "", "#" + view);
  if (view === "tailor") Start.render();
  if (view === "bank") Bank.open();
  if (view === "history") loadHistory();
  if (view === "settings") Settings.open();
}
window.addEventListener("beforeunload", (e) => { if (Bank.dirty) { e.preventDefault(); e.returnValue = ""; } });

// ---------------------------------------------------------------- status
let health = null;
async function loadHealth() {
  try {
    health = await api("/api/health");
    const label = { "claude-code": "Ranking with Claude Code", api: "Ranking with Claude", local: "Matching on this computer" }[health.mode] || "Matching by keywords";
    $("#status").innerHTML = `<span class="dot ${health.problem ? "warn" : "ok"}"></span><span>${esc(health.problem || label)}</span>`;
    $$("[data-ai]").forEach((el) => (el.hidden = !usesAI()));
  } catch {
    $("#status").innerHTML = `<span class="dot bad"></span><span>Resumax isn't running. Start it again, then reload.</span>`;
  }
}

// ---------------------------------------------------------------- getting started
const EXAMPLE_POSTING = `Software Engineering Intern (Summer 2027)
Cedar & Finch, Toronto

About the role
You'll join a small team that builds the ordering platform behind 400 independent bookshops.

Responsibilities
- Build and improve REST APIs in Python that serve our web and mobile apps
- Write automated tests and review code with other engineers
- Find and fix slow database queries
- Work with designers to ship features in React

Requirements
- Working toward a degree in computer science, engineering or a related field
- Experience with Python and SQL
- Comfortable with Git and Linux
- Clear written communication

Nice to have
- TypeScript, Docker or AWS
- Experience with data analysis or machine learning`;

const Start = {
  info: null,
  async load() { this.info = await api("/api/setup"); return this.info; },
  async render() {
    let i;
    try { i = await this.load(); } catch { return; }
    $("#sampleBar").hidden = !i.sample;
    const todo = !i.paired || !i.resumes;
    $("#start").hidden = !todo;
    if (!todo) return;
    const li = (done, text) => `<li class="${done ? "done" : ""}"><span class="tick" aria-hidden="true">${done ? "✓" : ""}</span>${text}</li>`;
    $("#start").innerHTML = `<h2>${i.resumes ? "One thing left" : "You're nearly there"}</h2><ul>
      ${li(true, i.sample ? "Sample experience loaded" : "Experience added")}
      ${li(!!i.resumes, i.resumes ? "First resume made" : '<button type="button" data-do="practice">Make a practice resume</button>')}
      ${li(i.paired, i.paired ? "Chrome connected" : '<button type="button" data-do="chrome">Connect Chrome</button>')}</ul>`;
  },
};
$("#start").addEventListener("click", (e) => {
  const what = e.target.dataset?.do;
  if (what === "practice") { useExample(); startJob(); }
  if (what === "chrome") Setup.open("chrome");
});
function useExample() { $("#jd").value = EXAMPLE_POSTING; $("#company").value = "Cedar & Finch"; $("#role").value = "Software Engineering Intern"; }
$("#trySample").addEventListener("click", () => { useExample(); $("#go").focus(); });
$("#leaveSample").addEventListener("click", () => Setup.open("start"));

// ---------------------------------------------------------------- tailor
const STATE_LABEL = { queued: "Waiting", analyzing: "Reading the posting", matching: "Matching your experience", selecting: "Choosing content",
  writing: "Rewording", rendering: "Building the PDF", optimizing: "Fitting one page", completed: "Done", failed: "Failed", cancelled: "Cancelled" };
let currentJob = null;
let activeJobs = [];   // job ids being followed (two for "Make 2 versions")
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isDone = (j) => ["completed", "failed", "cancelled"].includes(j.state);

$("#form").addEventListener("submit", (e) => { e.preventDefault(); startJob(); });
$("#go2").addEventListener("click", () => startCompare());
$("#jd").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) startJob(); });
$("#cancel").addEventListener("click", async () => {
  if (!activeJobs.length) return;
  $("#cancel").disabled = true;
  try { await Promise.all(activeJobs.map((id) => api(`/api/jobs/${id}/cancel`, { method: "POST" }))); }
  catch (e) { $("#err").textContent = e.message; }
});

function formBody(extra = {}) {
  return { jd: $("#jd").value, company: $("#company").value.trim(), role: $("#role").value.trim(),
           rephrase: $("#rephrase").checked, source: "manual", ...extra };
}

async function startJob(extra = {}) {
  if (currentJob) return;
  $("#err").textContent = "";
  const body = formBody(extra);
  if (body.jd.trim().length < 50) { $("#err").textContent = "Paste the whole job posting first, or use the example."; return; }
  setBusy(true);
  try {
    const job = await api("/api/jobs", { method: "POST", body: JSON.stringify(body) });
    await follow(job);
  } catch (e) {
    $("#err").textContent = e.message;
  } finally { setBusy(false); }
}

function setBusy(on) {
  $("#go").disabled = on;
  $("#go2").disabled = on;
  $("#go").innerHTML = on ? '<span class="spin" aria-hidden="true"></span>Working…' : "Make resume";
  $("#cancel").hidden = !on;
  $("#cancel").disabled = false;
  if (!on) { currentJob = null; activeJobs = []; }
}

function jobError(job) {
  if (job.state === "cancelled") return "Cancelled.";
  const e = job.error || {};
  let msg = e.message || "Failed.";
  if (e.code === "low_confidence") setTimeout(() => {
    $("#err").insertAdjacentHTML("beforeend", '<br><button class="quiet" type="button" id="forceIt" style="margin-top:8px">It is the full posting. Make it anyway</button>');
    $("#forceIt")?.addEventListener("click", () => startJob({ force_text: true }));
  });
  if (e.errors?.length) msg += "\n" + e.errors.slice(0, 5).map((x) => `• ${x.path}: ${x.message}`).join("\n");
  return msg;
}

async function loadRun(job) {
  const run = await api(`/api/run/${encodeURIComponent(job.result.run_id)}`);
  if (!$("#company").value) $("#company").value = run.company || "";
  if (!$("#role").value) $("#role").value = run.role || "";
  return run;
}

async function follow(job) {
  currentJob = job.id;
  activeJobs = [job.id];
  $("#progress").hidden = false;
  for (;;) {
    renderSteps(job);
    if (isDone(job)) break;
    await sleep(700);
    job = await api(`/api/jobs/${job.id}`);
  }
  if (job.state === "completed") { $("#progress").hidden = true; showRun(await loadRun(job)); Start.render(); }
  else if (job.state === "failed") $("#err").textContent = jobError(job);
}

// ---------------------------------------------------------------- A/B: two versions, you pick
const REASONS = [["projects", "Projects"], ["bullets", "Bullets"], ["skills", "Skills line"], ["layout", "Layout"]];
let compare = null;   // {a, b, picked} for the last "Make 2 versions"

async function startCompare() {
  if (currentJob) return;
  $("#err").textContent = "";
  const body = formBody();
  if (body.jd.trim().length < 50) { $("#err").textContent = "Paste the whole job posting first, or use the example."; return; }
  setBusy(true);
  currentJob = "compare";
  try {
    let { a, b } = await api("/api/compare", { method: "POST", body: JSON.stringify(body) });
    activeJobs = [a.id, b.id];
    $("#progress").hidden = false;
    for (;;) {
      renderPair(a, b);
      if (isDone(a) && isDone(b)) break;
      await sleep(700);
      [a, b] = await Promise.all([a, b].map((j) => (isDone(j) ? j : api(`/api/jobs/${j.id}`))));
    }
    const errs = [["A", a], ["B", b]].filter(([, j]) => j.state !== "completed").map(([k, j]) => `Version ${k}: ${jobError(j)}`);
    if (!errs.length) {
      const [ra, rb] = await Promise.all([loadRun(a), loadRun(b)]);
      compare = { a: ra, b: rb, picked: null };
      showCompare();
    } else {
      $("#err").textContent = errs.join("\n");
      const ok = [a, b].find((j) => j.state === "completed");
      if (ok) showRun(await loadRun(ok));
    }
  } catch (e) {
    $("#err").textContent = e.message;
  } finally { setBusy(false); }
}

function renderPair(a, b) {
  $("#steps").innerHTML = [["A", a], ["B", b]].map(([k, j]) => {
    const icon = isDone(j) ? (j.state === "completed" ? "✓" : "✕") : '<span class="spin"></span>';
    const t = j.progress?.length ? j.progress[j.progress.length - 1].t : 0;
    return `<li class="${isDone(j) ? "done" : "now"}"><span class="ic">${icon}</span><b>Version ${k}</b>&nbsp;${esc(j.message)}<span class="hint" style="margin-left:auto">${t}s</span></li>`;
  }).join("");
}

function variantLabel(run) {
  if (run.variant === "matcher") return "Built-in matching";
  return ["offline", "local"].includes(run.mode) ? "Claude wasn't used (built-in matching instead)" : "Ranked by Claude";
}

function showCompare() {
  const { a, b, picked } = compare;
  const ids = (r) => (r.provenance || []).map((p) => p.bullet_id).sort().join(",");
  const same = ids(a) === ids(b) && JSON.stringify(a.selection?.skills) === JSON.stringify(b.selection?.skills);
  const side = (k, r) => {
    const sc = r.scorecard || {};
    const v = r.validation || {};
    const pdf = `/api/pdf/${encodeURIComponent(r.id)}`;
    return `<div class="side${picked?.winner === k.toLowerCase() ? " won" : ""}">
      <h3>Version ${k}
        <span class="chip ${v.one_page ? "ok" : "bad"}">${v.one_page ? "1 page" : (v.pages || "?") + " pages"}</span>
        <span class="chip" title="Share of the job's needs your bank can show that this version shows">${pct(sc.supported_coverage)} coverage</span>
        <span class="chip">${sc.bullets ?? "?"} bullets · ${pct(sc.quantified)} measured</span>
        ${picked ? `<span class="chip ok">${esc(variantLabel(r))}</span>` : ""}</h3>
      ${(r.warnings || []).map((w) => `<p class="hint" style="color:var(--warn)">${esc(w)}</p>`).join("")}
      <iframe class="pdf" title="Version ${k} preview" src="${pdf}#view=FitH"></iframe>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <a class="quiet" href="${pdf}" target="_blank" rel="noopener">Open</a>
        <a class="quiet" href="${pdf}?download=true" download="${esc(r.filename)}">Download</a>
        <button class="quiet" type="button" data-details="${k.toLowerCase()}">Details and swaps</button>
      </div></div>`;
  };
  $("#proof").innerHTML = `
    <div class="proof-bar"><h2>Which version is better?</h2>
      <span class="hint">${picked ? "Pick saved." : "One was ranked by Claude, one by the built-in matching. You'll see which after you pick."}</span></div>
    ${same ? `<p class="hint" style="color:var(--warn)">Both versions chose the same points and skills, so there's little to choose between.</p>` : ""}
    <div class="card pickbar">
      <span class="why" role="group" aria-label="What made the difference">What made the difference?
        ${REASONS.map(([id, label]) => `<button type="button" data-why="${id}" aria-pressed="${!!picked?.reasons.includes(id)}" ${picked ? "disabled" : ""}>${label}</button>`).join("")}</span>
      <span class="go">
        <button class="primary" type="button" data-win="a" ${picked ? "disabled" : ""}>A is better</button>
        <button class="primary" type="button" data-win="b" ${picked ? "disabled" : ""}>B is better</button></span>
    </div>
    <p class="error" id="pickErr" role="alert"></p>
    <div class="ab">${side("A", a)}${side("B", b)}</div>`;
  $$("#proof [data-why]").forEach((btn) => btn.addEventListener("click", () =>
    btn.setAttribute("aria-pressed", btn.getAttribute("aria-pressed") !== "true")));
  $$("#proof [data-win]").forEach((btn) => btn.addEventListener("click", async () => {
    const reasons = $$('#proof [data-why][aria-pressed="true"]').map((x) => x.dataset.why);
    $$("#proof [data-win]").forEach((x) => (x.disabled = true));
    try {
      await api("/api/picks", { method: "POST", body: JSON.stringify({ run_a: a.id, run_b: b.id, winner: btn.dataset.win, reasons }) });
      compare.picked = { winner: btn.dataset.win, reasons };
      showCompare();
    } catch (e) {
      $("#pickErr").textContent = e.message;
      $$("#proof [data-win]").forEach((x) => (x.disabled = false));
    }
  }));
  $$("#proof [data-details]").forEach((btn) => btn.addEventListener("click", () =>
    showRun(compare[btn.dataset.details], { back: true })));
}

function renderSteps(job) {
  const rows = [];
  const seen = new Map();
  for (const p of job.progress || []) seen.set(p.state, p);
  const list = [...seen.values()];
  list.forEach((p, i) => {
    const last = i === list.length - 1;
    const terminal = ["completed", "failed", "cancelled"].includes(p.state);
    const icon = terminal ? (p.state === "completed" ? "✓" : "✕") : last ? '<span class="spin"></span>' : "✓";
    rows.push(`<li class="${last ? "now" : "done"}"><span class="ic">${icon}</span>${esc(p.message)}<span class="hint" style="margin-left:auto">${p.t}s</span></li>`);
  });
  $("#steps").innerHTML = rows.join("") || `<li class="now"><span class="ic"><span class="spin"></span></span>${esc(job.message)}</li>`;
}

function showRun(run, opts = {}) {
  const sc = run.scorecard || {};
  const st = run.stats || {};
  const v = run.validation || {};
  const pdf = `/api/pdf/${encodeURIComponent(run.id)}`;
  const warn = (run.warnings || []).map((w) => `<p class="hint" style="color:var(--warn)">${esc(w)}</p>`).join("");
  const needs = [...new Set([...(sc.evidenced_in_bullets || []), ...(sc.covered || [])])];
  const ai = st.llm_requests || st.llm_cached;
  $("#proof").innerHTML = `
    <div class="proof-bar">
      <h2>${esc(run.filename)}</h2>
      ${v.one_page ? "" : `<span class="chip bad">${v.pages || "?"} pages</span>`}
      <div class="actions">
        ${opts.back && compare ? '<button class="quiet" type="button" id="backAB">Back to both versions</button>' : ""}
        <button class="ghost" type="button" id="regen">Make again</button>
        <a class="quiet" href="/api/overleaf/${encodeURIComponent(run.id)}" target="_blank" rel="noopener">Edit in Overleaf</a>
        <a class="quiet" href="${pdf}" target="_blank" rel="noopener">Open</a>
        <a class="primary" href="${pdf}?download=true" download="${esc(run.filename)}">Download PDF</a>
      </div>
    </div>
    ${warn}
    <iframe class="pdf" title="Your resume" src="${pdf}#view=FitH&toolbar=0&navpanes=0"></iframe>
    <div class="score">
      <div class="card"><b>${pct(sc.supported_coverage)}</b><span>of what the job asks for and you've done is on the page</span></div>
      <div class="card"><b>${pct(sc.quantified)}</b><span>of your points include a number</span></div>
      <div class="card"><b>${sc.bullets ?? "–"}</b><span>points chosen, ${esc(rankedBy(run.mode).toLowerCase().replace("claude", "Claude"))}</span></div>
    </div>
    <div class="needs">
      ${needs.map((x) => `<span class="chip ok">${esc(x)}</span>`).join("")}
      ${(sc.unsupported || []).map((x) => `<span class="chip" title="The job asks for this, but your experience doesn't mention it, so it was left out.">${esc(x)}: not found in your experience</span>`).join("")}
    </div>
    ${provenanceHtml(run)}
    <details style="margin-top:14px"><summary>Technical details</summary><p class="hint" style="margin-top:8px">
      ${st.seconds ?? "–"} s, ${st.compiles ?? "–"} PDF build${st.compiles === 1 ? "" : "s"}, ${pct(sc.coverage)} of everything the job lists.
      ${sc.rephrased ? `${sc.rephrased} reworded, ${sc.rephrase_rejected ?? 0} rejected.` : ""}
      ${st.llm_requests ? `${st.llm_requests} Claude call: ${fmtK(st.input_tokens)} tokens in, ${fmtK(st.output_tokens)} out${st.est_cost_usd && run.mode === "api" ? `, about $${st.est_cost_usd.toFixed(4)}` : ""}.` : ai ? "Claude's earlier answer was reused, so nothing new was used." : "No AI service was used."}
      ${(sc.short_last_lines || []).length ? `${sc.short_last_lines.length} point(s) end in a short line.` : ""}</p></details>`;
  $("#backAB")?.addEventListener("click", () => showCompare());
  $("#proof .prov").addEventListener("click", (e) => {
    const out = e.target.dataset?.swap;
    if (out) openSwap(run, out, e.target.closest("li"));
    const item = e.target.dataset?.replace;
    if (item) openReplace(run, item, e.target.closest(".item"));
    const gone = e.target.dataset?.remove;
    if (gone) rebuildWithout(run, gone, "");
  });
  $("#regen").addEventListener("click", async () => {
    $("#jd").value = $("#jd").value || run.jd || "";
    if (!$("#jd").value) {
      setBusy(true);
      try { await follow(await api(`/api/run/${encodeURIComponent(run.id)}/regenerate`, { method: "POST" })); }
      catch (e) { $("#err").textContent = e.message; } finally { setBusy(false); }
    } else startJob({ force: true, variant: run.variant || "claude" });
  });
}

// Manual swap: rebuild with one printed bullet replaced. The server logs it as a pick (new beats old).
async function openSwap(run, out, li) {
  const open = li.querySelector(".swapbox");
  if (open) { open.remove(); return; }
  const box = document.createElement("div");
  box.className = "swapbox";
  box.innerHTML = '<span class="hint"><span class="spin"></span> Loading…</span>';
  li.appendChild(box);
  let options;
  try { options = await api(`/api/run/${encodeURIComponent(run.id)}/swap-options`); }
  catch (e) { box.innerHTML = `<span class="error">${esc(e.message)}</span>`; return; }
  const item = (run.provenance || []).find((p) => p.bullet_id === out)?.item_id;
  // another wording of a different printed bullet would just reword that one: only offer it on that bullet
  const rows = (options[item] || []).filter((r) => !r.same_as || r.same_as === out);
  if (!rows.length) { box.innerHTML = '<span class="hint">There are no other points here to swap in.</span>'; return; }
  box.innerHTML = `<select aria-label="Point to use instead">${rows.map((r) =>
      `<option value="${esc(r.id)}" ${r.blocked ? "disabled" : ""}>${r.same_as ? "Other wording: " : ""}${esc(r.text.slice(0, 140))}${r.blocked ? " (short last line: never printed)" : ""}</option>`).join("")}</select>
    <button class="quiet" type="button">Use this</button>
    <span class="hint">Rebuilds the resume and remembers your choice.</span>`;
  const sel = box.querySelector("select");
  const firstOk = rows.find((r) => !r.blocked);
  if (firstOk) sel.value = firstOk.id;
  box.querySelector("button").addEventListener("click", async () => {
    if (currentJob || !sel.value || sel.selectedOptions[0]?.disabled) return;
    $("#err").textContent = "";
    setBusy(true);
    try {
      await follow(await api(`/api/run/${encodeURIComponent(run.id)}/swap`, { method: "POST", body: JSON.stringify({ out, in: sel.value }) }));
    } catch (e) { $("#err").textContent = e.message; } finally { setBusy(false); }
  });
}

// Replace a whole experience/project with an unused one from the same section, then rebuild.
async function openReplace(run, out, itemEl) {
  const open = itemEl.querySelector(":scope > .swapbox");
  if (open) { open.remove(); return; }
  const box = document.createElement("div");
  box.className = "swapbox";
  box.innerHTML = '<span class="hint"><span class="spin"></span> Loading…</span>';
  itemEl.querySelector("h4").after(box);
  let opts;
  try { opts = await api(`/api/run/${encodeURIComponent(run.id)}/items`); }
  catch (e) { box.innerHTML = `<span class="error">${esc(e.message)}</span>`; return; }
  const section = ["experiences", "projects"].find((s) => opts[s].on_page.some((i) => i.id === out));
  // an item describing the same work as a different one on the page can't come in here
  const rows = section ? opts[section].unused.filter((u) => u.overlaps.every((o) => o === out)) : [];
  if (!rows.length) { box.innerHTML = '<span class="hint">Nothing else in this section can replace it. Use Remove to just leave it off.</span>'; return; }
  const usable = rows.filter((u) => !u.blocked);
  box.innerHTML = `<select aria-label="Replace with">
      ${usable.length ? '<option value="any">Best fit for this job (let it choose)</option>' : ""}
      ${rows.map((u) =>
      `<option value="${esc(u.id)}" ${u.blocked ? "disabled" : ""}>${esc(u.title)}${u.org ? ", " + esc(u.org) : ""} (${u.bullets} point${u.bullets === 1 ? "" : "s"})${u.blocked ? ": short last lines, can't print" : ""}</option>`).join("")}</select>
    <button class="quiet" type="button">Replace and rebuild</button>
    <span class="hint">Your choice is saved as a pick.</span>`;
  const sel = box.querySelector("select");
  box.querySelector("button").addEventListener("click", () => {
    if (sel.value && !sel.selectedOptions[0]?.disabled) rebuildWithout(run, out, sel.value);
  });
}

// inId: an item id, "any" (best fit for this job), or "" to just remove it.
async function rebuildWithout(run, out, inId) {
  if (currentJob) return;
  $("#err").textContent = "";
  setBusy(true);
  try {
    await follow(await api(`/api/run/${encodeURIComponent(run.id)}/replace`, { method: "POST", body: JSON.stringify({ out, in: inId || null }) }));
  } catch (e) { $("#err").textContent = e.message; } finally { setBusy(false); }
}

function provenanceHtml(run) {
  const prov = run.provenance || [];
  const byItem = new Map();
  for (const p of prov) { if (!byItem.has(p.item_id)) byItem.set(p.item_id, []); byItem.get(p.item_id).push(p); }
  const titles = Object.fromEntries((Bank.data ? [...Bank.data.experiences, ...Bank.data.projects] : []).map((i) => [i.id, i.title + (i.org ? ", " + i.org : "")]));
  const items = [...byItem.entries()].map(([id, rows]) => `
    <div class="item card"><h4><span>${esc(titles[id] || id)}</span><button class="ghost swap" type="button" data-replace="${esc(id)}" title="Replace this whole item with another from the same section">Replace</button><button class="ghost swap" type="button" data-remove="${esc(id)}" title="Leave this item off; the space goes to whatever fits best">Remove</button></h4><ul>${rows.map((p) => `
      <li>${esc(p.rephrased ? p.text.replace(/\*\*/g, "") : p.source)}<button class="ghost swap" type="button" data-swap="${esc(p.bullet_id)}" title="Use a different point instead">Swap</button>${p.rephrased ? '<span class="tag">reworded and checked</span>' : ""}${p.short_last_line ? `<span class="chip warn">last line ${Math.round(p.last_fill * 100)}% full</span>` : ""}
      ${p.rephrased ? `<div class="rej">Original: ${esc(p.source)}</div>` : ""}
      ${p.rejected ? `<div class="rej">Rejected rewording: “${esc(p.rejected_text)}” (${esc((p.reasons || []).join("; "))})</div>` : ""}</li>`).join("")}</ul></div>`).join("");
  const req = (run.analysis?.requirements || []).slice(0, 12).map((r) => `<span class="chip">${esc(r.skill)} (${esc(r.section)})</span>`).join("");
  return `<div class="prov"><h3>What's on the page, and how to change it</h3>${items}
    <details><summary>How the posting was read</summary>
      <p class="hint" style="margin:8px 0">Kind of role: ${esc((run.analysis?.primary_roles || []).join(", ") || "general")}. What it asks for, most important first:</p>${req}
    </details></div>`;
}

// ---------------------------------------------------------------- history
async function loadUsage() {
  try {
    const u = await api("/api/usage");
    $("#usageBox").hidden = !u.all.claude_calls;
    const row = (k, label) => { const x = u[k]; return `<div class="card"><b>${x.claude_calls}</b><span>Claude call${x.claude_calls === 1 ? "" : "s"} ${label}: ${fmtK(x.input_tokens)} tokens in, ${fmtK(x.output_tokens)} out${x.est_cost_usd ? `, about $${x.est_cost_usd.toFixed(3)} at API prices` : ""}</span></div>`; };
    $("#usage").innerHTML = row("today", "today") + row("7d", "in the last 7 days") + row("30d", "in the last 30 days");
  } catch { $("#usage").innerHTML = ""; }
}
async function loadHistory() {
  loadUsage();
  let runs = [];
  try { runs = await api("/api/history"); } catch (e) { $("#hist").innerHTML = `<tr><td colspan="6" class="error">${esc(e.message)}</td></tr>`; return; }
  const when = (t) => { const d = new Date(t); return isNaN(d) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) + `<div class="hint">${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</div>`; };
  $("#hist").innerHTML = runs.length ? runs.map((r) => `
    <tr>
      <td>${when(r.created)}</td>
      <td>${esc(r.company)}</td><td>${esc(r.role)}</td>
      <td>${pct(r.coverage)}${r.one_page === false ? ' <span class="chip bad">over one page</span>' : ""}</td>
      <td><a href="#" data-run="${esc(r.id)}">${esc(r.filename)}</a></td>
      <td>${/^https?:\/\//.test(r.url || "") ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Posting</a>` : ""}</td>
    </tr>`).join("") : `<tr><td colspan="6" class="hint">Nothing here yet. Resumes you make on this page or from Chrome are listed here.</td></tr>`;
}
$("#hist").addEventListener("click", async (e) => {
  const id = e.target.dataset?.run;
  if (!id) return;
  e.preventDefault();
  const run = await api(`/api/run/${encodeURIComponent(id)}`);
  $("#jd").value = run.jd || "";
  $("#company").value = run.company || "";
  $("#role").value = run.role || "";
  show("tailor");
  if (!Bank.data) await Bank.load().catch(() => {});
  showRun(run);
});

// ---------------------------------------------------------------- bank editor
const KINDS = { experiences: ["internship", "work", "research", "team", "leadership", "volunteer", "other"],
                projects: ["project", "school", "hackathon", "other"] };

const Bank = {
  data: null, version: null, dirty: false, mode: "cards", errors: [], open_: new WeakSet(), more: new WeakSet(), timer: null,

  async load() {
    const r = await api("/api/bank.json");
    this.data = r.bank;
    this.data.experiences ||= []; this.data.projects ||= []; this.data.skills ||= [];
    this.version = r.version;
    this.errors = r.errors || [];
    this.setDirty(false);
    return r;
  },
  async loadLines() {
    try {
      this.lines = await api("/api/bank/lines");
      this.linesFor = {};
      for (const s of ["experiences", "projects"]) for (const it of this.data[s]) for (const b of it.bullets) this.linesFor[b.id] = b.text;
    } catch { this.lines = null; }
  },
  fitHtml(b) {
    const L = this.lines;
    if (!L) return "";
    const minFill = L.min_last_line_fill ?? 0.6;
    const measured = L.bullets[b.id] && this.linesFor?.[b.id] === b.text ? L.bullets[b.id] : null;
    let lines, last, label;
    if (measured) { lines = measured.lines; last = measured.last_fill; label = ""; }
    else {
      const n = plain(b.text).length / (L.chars_per_line || 113);
      lines = Math.max(1, Math.ceil(n - 0.02)); last = n - (lines - 1); label = "≈";
    }
    const short = lines > 1 && last < minFill;
    const len = plain(b.text).length;
    return `<span class="chip ${short ? "warn" : ""}" title="${len} characters; about ${L.chars_per_line} fit on one line">${label ? "about " : ""}${lines} line${lines > 1 ? "s" : ""}${short ? ": short last line" : ""}</span>`;
  },
  isShort(b) { return /short last line/.test(this.fitHtml(b)); },
  async open() {
    if (!this.lines) this.loadLines().then(() => this.render());
    if (!this.data || !this.dirty) await this.load().catch((e) => { $("#editor").innerHTML = `<p class="error">${esc(e.message)}</p>`; });
    if (this.mode === "yaml") $("#yaml").value = await api("/api/bank");
    this.render();
  },
  setDirty(on, text) {
    this.dirty = on;
    const s = $("#saveState");
    s.className = on ? "dirty" : this.errors.length ? "bad" : "";
    s.textContent = text || (on ? "Unsaved changes" : this.errors.length ? `${this.errors.length} problem(s)` : "All changes saved");
  },
  changed() {
    this.setDirty(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.validate(), 600);
  },
  async validate() {
    if (this.mode !== "cards") return;
    const r = await api("/api/bank/validate", { method: "POST", body: JSON.stringify({ bank: this.data }) }).catch(() => null);
    if (!r) return;
    this.errors = r.errors;
    this.showErrors();
    this.setDirty(this.dirty);
  },
  async save() {
    const btn = $("#saveBank");
    btn.disabled = true;
    try {
      let r;
      if (this.mode === "yaml") {
        r = await api("/api/bank", { method: "PUT", body: JSON.stringify({ yaml: $("#yaml").value, version: this.version }) });
        await this.load();
      } else {
        r = await api("/api/bank.json", { method: "PUT", body: JSON.stringify({ bank: this.data, version: this.version }) });
        this.version = r.version;
      }
      this.errors = [];
      this.showErrors();
      this.setDirty(false, "Saved. Your next resume uses this.");
      if (Start.info?.sample) Start.render();
      this.loadLines().then(() => this.render());
    } catch (e) {
      this.errors = e.errors || [];
      this.showErrors(e.message);
      this.setDirty(true, e.status === 409 ? "Changed elsewhere: reload" : "Not saved");
      $("#saveState").className = "bad";
    } finally { btn.disabled = false; }
  },
  showErrors(headline) {
    $$(".invalid").forEach((el) => el.classList.remove("invalid"));
    $$(".errmsg").forEach((el) => el.remove());
    if (!this.errors.length && !headline) { $("#errPanel").innerHTML = ""; return; }
    const rows = this.errors.slice(0, 30).map((e, i) => `<li><a href="#" data-err="${i}">${esc(this.describe(e.path))}</a>: ${esc(e.message)}</li>`).join("");
    $("#errPanel").innerHTML = `<div class="errlist" role="alert"><b>${esc(headline || "Fix these before saving")}</b>${rows ? `<ul>${rows}</ul>` : ""}</div>`;
    for (const e of this.errors) {
      const el = this.fieldFor(e.path);
      if (!el) continue;
      el.classList.add("invalid");
      el.insertAdjacentHTML("afterend", `<div class="errmsg">${esc(e.message)}</div>`);
    }
  },
  fieldFor(path) {
    let p = path;
    while (p) {
      const el = document.querySelector(`[data-path="${CSS.escape(p)}"]`);
      if (el) return el;
      p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : "";
    }
    return null;
  },
  describe(path) {
    const parts = (path || "").split(".");
    const sec = parts[0], i = +parts[1];
    const item = this.data?.[sec]?.[i];
    if (!item || typeof item !== "object") return path || "Bank";
    let s = (item.title || item.school || item.category || sec) + "";
    if (parts[2] === "bullets") s += ` → bullet ${+parts[3] + 1}`;
    const field = parts[parts[2] === "bullets" ? 4 : 2];
    return field ? `${s} (${field})` : s;
  },

  // ---- rendering
  render() {
    $("#editor").hidden = this.mode !== "cards";
    $("#yamlBox").hidden = this.mode !== "yaml";
    $("#q").disabled = $("#filter").disabled = this.mode !== "cards";
    if (this.mode !== "cards" || !this.data) return;
    const d = this.data;
    const p = d.profile || {};
    const edu = d.education ||= [], links = (d.profile ||= {}).links ||= [];
    $("#editor").innerHTML = `
      <div class="card item" data-kind="profile">
        <div class="head" data-toggle><span aria-hidden="true">${this.open_.has(p) ? "▾" : "▸"}</span><span class="t">${esc(p.first_name)} ${esc(p.last_name)}</span><span class="o">${esc([p.email, p.phone].filter(Boolean).join(", "))}</span></div>
        <div class="body" ${this.open_.has(p) ? "" : "hidden"}>
          <div class="grid">
            ${field("profile.first_name", "First name", p.first_name)}${field("profile.last_name", "Last name", p.last_name)}
            ${field("profile.email", "Email", p.email)}${field("profile.phone", "Phone", p.phone)}
          </div>
          ${links.map((l, i) => `<div class="grid">
            ${field(`profile.links.${i}.label`, "Link text", l.label)}${field(`profile.links.${i}.url`, "Web address", l.url, "w2")}
            <div style="align-self:end"><button class="ghost danger" data-del="profile.links.${i}" type="button">Remove link</button></div></div>`).join("")}
          <div><button class="quiet" data-add="links" type="button">Add a link</button></div>
        </div>
      </div>
      <div class="sec-title">Experience <button class="quiet" data-add="experiences" type="button">Add</button></div>
      ${d.experiences.map((it, i) => this.itemHtml("experiences", it, i)).join("")}
      <div class="sec-title">Projects <button class="quiet" data-add="projects" type="button">Add</button></div>
      ${d.projects.map((it, i) => this.itemHtml("projects", it, i)).join("")}
      <div class="sec-title">Education <button class="quiet" data-add="education" type="button">Add</button></div>
      ${edu.map((e, i) => `<div class="card panel stack" style="margin:0"><div class="grid">
          ${field(`education.${i}.school`, "School", e.school, "w2")}${field(`education.${i}.location`, "Location", e.location, "w2")}
          ${field(`education.${i}.degree`, "Degree", e.degree, "w2")}${field(`education.${i}.dates`, "Dates", friendly(e.dates))}
          <div style="align-self:end"><button class="ghost danger" data-del="education.${i}" type="button">Remove</button></div>
          <label class="w4">Extra lines, one per row (GPA, awards, courses)<textarea rows="3" data-path="education.${i}.bullets" data-type="lines">${esc((e.bullets || []).map(friendly).join("\n"))}</textarea></label></div></div>`).join("")}
      <div class="sec-title">Skills <button class="quiet" data-add="skills" type="button">Add a group</button></div>
      <div class="card panel">${d.skills.map((g, i) => `
        <div class="grid" style="margin-bottom:10px">
          ${field(`skills.${i}.category`, "Group", g.category)}
          <label class="w2">Skills, separated by commas<input data-path="skills.${i}.items" data-type="list" value="${esc((g.items || []).join(", "))}"></label>
          <div style="align-self:end"><button class="ghost danger" data-del="skills.${i}" type="button">Remove</button></div>
        </div>`).join("")}
        <p class="hint">Only skills listed here can appear on your skills line. The ones a job asks for go first.</p>
      </div>`;
    this.applyFilter();
    this.showErrors();
  },

  itemHtml(sec, it, i) {
    const base = `${sec}.${i}`;
    const others = [...this.data.experiences, ...this.data.projects].filter((x) => x !== it).map((x) => x.id);
    const bulletIds = it.bullets.map((b) => b.id);
    const open = this.open_.has(it);
    const search = [it.title, it.org, it.stack, (it.tags || []).join(" "), ...it.bullets.map((b) => plain(b.text))].join(" ").toLowerCase();
    return `
    <div class="card item ${it.hidden ? "hidden-item" : ""}" data-sec="${sec}" data-i="${i}" data-search="${esc(search)}" data-pinned="${!!it.pinned}" data-hidden="${!!it.hidden}" data-short="${it.bullets.some((b) => this.isShort(b))}" id="item-${esc(it.id)}">
      <div class="head" data-toggle>
        <span aria-hidden="true">${open ? "▾" : "▸"}</span>
        <span class="t">${esc(it.title || "Untitled")}</span><span class="o">${esc(it.org || it.stack || "")}</span>
        ${it.pinned ? '<span class="chip ok">always included</span>' : ""}${it.hidden ? '<span class="chip">never included</span>' : ""}
        <span class="chip">${it.bullets.length} point${it.bullets.length === 1 ? "" : "s"}</span>
        <span class="tools">
          <button class="ghost" data-move="${base}" data-dir="-1" title="Move up" aria-label="Move up" type="button">↑</button>
          <button class="ghost" data-move="${base}" data-dir="1" title="Move down" aria-label="Move down" type="button">↓</button>
          <button class="ghost" data-dup="${base}" type="button">Duplicate</button>
          <button class="ghost danger" data-del="${base}" type="button">Delete</button>
        </span>
      </div>
      <div class="body" ${open ? "" : "hidden"}>
        <div class="grid">
          ${field(base + ".title", "Title", it.title, "w2")}
          ${sec === "experiences" ? field(base + ".org", "Organization", it.org) : field(base + ".stack", "Tech stack", it.stack)}
          <label>Kind<select data-path="${base}.kind">${KINDS[sec].concat(KINDS[sec].includes(it.kind) ? [] : [it.kind]).map((k) => `<option ${k === it.kind ? "selected" : ""}>${esc(k)}</option>`).join("")}</select></label>
          ${field(base + ".dates", "Dates", it.dates)}
          ${field(base + ".location", "Location", it.location)}
          ${field(base + ".url", "Link", it.url, "w2")}
        </div>
        ${it.bullets.map((b, j) => this.bulletHtml(base, b, j, bulletIds)).join("")}
        <div><button class="quiet" data-addbullet="${base}" type="button">Add a point</button></div>
        <div class="actions" style="gap:18px">
          <label class="inline"><input type="checkbox" data-path="${base}.pinned" data-type="bool" ${it.pinned ? "checked" : ""}> Always include</label>
          <label class="inline"><input type="checkbox" data-path="${base}.hidden" data-type="bool" ${it.hidden ? "checked" : ""}> Never include</label>
        </div>
        <details ${this.more.has(it) ? "open" : ""} data-more="${base}"><summary>More options</summary><div class="grid" style="margin-top:12px">
          <label class="w2">Topics that help matching (separated by commas)<input data-path="${base}.tags" data-type="list" value="${esc((it.tags || []).join(", "))}"></label>
          <label class="w2">Same work as another entry (only one is used)<input data-path="${base}.overlaps" data-type="list" list="itemIds" value="${esc((it.overlaps || []).join(", "))}" placeholder="${esc(others.slice(0, 2).join(", "))}"></label>
          <label class="w4">Private notes (never printed)<textarea rows="2" data-path="${base}.notes">${esc(it.notes)}</textarea></label>
          ${field(base + ".id", "Short name used in files", it.id, "w2")}
        </div></details>
      </div>
    </div>`;
  },

  bulletHtml(base, b, j, ids) {
    const bp = `${base}.bullets.${j}`;
    const latex = this.data.settings?.latex_bullets;
    return `
      <div class="bullet ${b.alt_of ? "alt" : ""}">
        <textarea data-path="${bp}.text" aria-label="Point ${j + 1}" spellcheck="true" placeholder="What did you do, how, and what changed because of it?">${esc(latex ? friendly(b.text) : b.text)}</textarea>
        <div class="side">
          <button class="ghost" data-move="${bp}" data-dir="-1" aria-label="Move up" type="button">↑</button>
          <button class="ghost" data-move="${bp}" data-dir="1" aria-label="Move down" type="button">↓</button>
          <button class="ghost danger" data-del="${bp}" aria-label="Delete this point" type="button">✕</button>
        </div>
        <div class="under">
          <span class="fit" data-fit="${bp}">${this.fitHtml(b)}</span>
          ${b.lead ? '<span class="chip">opening point</span>' : ""}${b.pinned ? '<span class="chip ok">always used</span>' : ""}${b.hidden ? '<span class="chip">never used</span>' : ""}${b.alt_of ? '<span class="chip">another wording</span>' : ""}
          <details ${this.more.has(b) ? "open" : ""} data-more="${bp}"><summary>Options</summary>
            <div class="meta">
              <label class="inline"><input type="checkbox" data-path="${bp}.lead" data-type="bool" ${b.lead ? "checked" : ""}> Opening point (shown first)</label>
              <label class="inline"><input type="checkbox" data-path="${bp}.pinned" data-type="bool" ${b.pinned ? "checked" : ""}> Always use</label>
              <label class="inline"><input type="checkbox" data-path="${bp}.hidden" data-type="bool" ${b.hidden ? "checked" : ""}> Never use</label>
              <label>Another wording of<select data-path="${bp}.alt_of" data-type="nullable"><option value="">(none)</option>${ids.filter((x) => x !== b.id).map((x) => `<option ${x === b.alt_of ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
              <label>Extra skills it shows<input data-path="${bp}.skills" data-type="list" value="${esc((b.skills || []).join(", "))}" placeholder="found automatically"></label>
              <label>Short name in files<input data-path="${bp}.id" value="${esc(b.id)}"></label>
            </div></details>
        </div>
      </div>`;
  },

  applyFilter() {
    const q = $("#q").value.trim().toLowerCase();
    const f = $("#filter").value;
    $$("#editor .item[data-sec]").forEach((el) => {
      const okQ = !q || el.dataset.search.includes(q);
      const okF = !f || (f === "pinned" ? el.dataset.pinned === "true" : f === "short" ? el.dataset.short === "true" : f === "hidden" ? el.dataset.hidden === "true" : el.dataset.sec === f);
      el.hidden = !(okQ && okF);
    });
  },

  // ---- edits
  get(path) { return path.split(".").reduce((o, k) => (o == null ? o : o[k]), this.data); },
  set(path, value) {
    const keys = path.split(".");
    const last = keys.pop();
    const parent = keys.reduce((o, k) => o[k], this.data);
    if (value === undefined || value === null || value === "" && ["alt_of"].includes(last)) delete parent[last];
    else parent[last] = value;
  },
  parentList(path) {
    const keys = path.split(".");
    const idx = +keys.pop();
    return [keys.reduce((o, k) => o[k], this.data), idx];
  },
  uniqueId(base) {
    const all = new Set();
    for (const s of ["experiences", "projects"]) for (const it of this.data[s]) { all.add(it.id); it.bullets.forEach((b) => all.add(b.id)); }
    const slug = (base || "item").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "item";
    if (!all.has(slug)) return slug;
    for (let n = 2; ; n++) if (!all.has(`${slug}-${n}`)) return `${slug}-${n}`;
  },
  newItem(sec, title = "New " + (sec === "projects" ? "project" : "experience")) {
    const id = this.uniqueId(title);
    return { id, title, kind: sec === "projects" ? "project" : "work", org: "", dates: "", stack: "",
             bullets: [{ id: this.uniqueId(id + "-1"), text: "" }] };
  },
};

function field(path, label, value, cls = "") {
  return `<label class="${cls}">${esc(label)}<input data-path="${path}" value="${esc(value ?? "")}"></label>`;
}

$("#editor").addEventListener("input", (e) => {
  const el = e.target;
  const path = el.dataset.path;
  if (!path) return;
  let v = el.value;
  const t = el.dataset.type;
  if (t === "bool") v = el.checked;
  else if (t === "list") v = v.split(",").map((s) => s.trim()).filter(Boolean);
  else if (t === "nullable") v = v || null;
  else if (t === "lines") v = v.split("\n").map((x) => unfriendly(x.trim())).filter(Boolean);
  else if (path.endsWith(".text") && Bank.data.settings?.latex_bullets) v = unfriendly(v);
  Bank.set(path, v);
  if (path.endsWith(".text")) {
    const fitEl = document.querySelector(`[data-fit="${CSS.escape(path.slice(0, -5))}"]`);
    if (fitEl) fitEl.innerHTML = Bank.fitHtml(Bank.get(path.slice(0, -5)));
  }
  if (t === "bool" || t === "nullable") Bank.render();
  Bank.changed();
});
$("#editor").addEventListener("toggle", (e) => {   // remember open "options" when the list redraws
  const path = e.target.dataset?.more;
  const obj = path && Bank.get(path);
  if (obj) e.target.open ? Bank.more.add(obj) : Bank.more.delete(obj);
}, true);
$("#editor").addEventListener("click", (e) => {
  const b = e.target.closest("button, [data-toggle]");
  if (!b) return;
  const D = Bank.data;
  if (b.hasAttribute("data-toggle") && !e.target.closest("button")) {
    const card = b.closest(".item");
    const obj = card.dataset.kind === "profile" ? D.profile : D[card.dataset.sec][+card.dataset.i];
    Bank.open_.has(obj) ? Bank.open_.delete(obj) : Bank.open_.add(obj);
    return Bank.render();
  }
  if (b.dataset.add) {
    if (b.dataset.add === "skills") D.skills.push({ category: "", items: [] });
    else if (b.dataset.add === "education") D.education.push({ school: "", degree: "", location: "", dates: "", bullets: [] });
    else if (b.dataset.add === "links") D.profile.links.push({ label: "", url: "https://", icon: "faGlobe" });
    else { const it = Bank.newItem(b.dataset.add); D[b.dataset.add].push(it); Bank.open_.add(it); }
  } else if (b.dataset.addbullet) {
    const it = Bank.get(b.dataset.addbullet);
    it.bullets.push({ id: Bank.uniqueId(it.id + "-" + (it.bullets.length + 1)), text: "" });
  } else if (b.dataset.del) {
    const [list, i] = Bank.parentList(b.dataset.del);
    const target = list[i];
    if (target.id && target.bullets && !confirmInline(b, `Delete “${target.title}” and its ${target.bullets.length} points?`)) return;
    list.splice(i, 1);
  } else if (b.dataset.move) {
    const [list, i] = Bank.parentList(b.dataset.move);
    const j = i + +b.dataset.dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
  } else if (b.dataset.dup) {
    const [list, i] = Bank.parentList(b.dataset.dup);
    const copy = JSON.parse(JSON.stringify(list[i]));
    copy.id = Bank.uniqueId(copy.id + "-copy");
    copy.title += " (copy)";
    const map = {};
    copy.bullets.forEach((x) => { const n = Bank.uniqueId(copy.id + "-" + x.id.split("-").pop()); map[x.id] = n; x.id = n; });
    copy.bullets.forEach((x) => { if (x.alt_of) x.alt_of = map[x.alt_of] || null; if (!x.alt_of) delete x.alt_of; });
    list.splice(i + 1, 0, copy);
    Bank.open_.add(copy);
  } else return;
  Bank.render();
  Bank.changed();
});
// two-click confirm on the button itself (no browser dialogs)
function confirmInline(btn, msg) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1";
  const old = btn.textContent;
  btn.textContent = "Click again to confirm";
  btn.title = msg;
  setTimeout(() => { btn.textContent = old; delete btn.dataset.armed; }, 3000);
  return false;
}

$("#q").addEventListener("input", () => Bank.applyFilter());
$("#filter").addEventListener("change", () => Bank.applyFilter());
$("#saveBank").addEventListener("click", () => Bank.save());
$("#errPanel").addEventListener("click", (e) => {
  const i = e.target.dataset?.err;
  if (i == null) return;
  e.preventDefault();
  const path = Bank.errors[+i].path;
  const [sec, idx] = path.split(".");
  const obj = Bank.data[sec]?.[+idx];
  if (obj && typeof obj === "object" && obj.bullets) { Bank.open_.add(obj); Bank.render(); }
  Bank.fieldFor(path)?.scrollIntoView({ block: "center" });
  Bank.fieldFor(path)?.focus();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "s" && (e.metaKey || e.ctrlKey) && !$("#view-bank").hidden) { e.preventDefault(); Bank.save(); }
});
$("#yaml").addEventListener("input", () => Bank.setDirty(true));
$("#yaml").addEventListener("keydown", (e) => {
  if (e.key === "Tab") { e.preventDefault(); document.execCommand("insertText", false, "  "); }
});
$$("#bankModes button").forEach((b) => b.addEventListener("click", async () => {
  if (Bank.dirty && !confirmInline(b, "Switching discards unsaved changes")) { $("#saveState").textContent = "Save first, or click again to discard your changes"; return; }
  b.closest("details").open = false;
  Bank.mode = b.dataset.mode;
  $$("#bankModes button").forEach((x) => x.setAttribute("aria-selected", x === b));
  await Bank.load();
  if (Bank.mode === "yaml") $("#yaml").value = await api("/api/bank");
  Bank.render();
}));

// ---- export / import
$("#exportJson").addEventListener("click", async (e) => {
  e.preventDefault();
  const text = await api("/api/bank/export");
  const blob = new Blob([typeof text === "string" ? text : JSON.stringify(text, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "experience-bank.json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("#importJsonBtn").addEventListener("click", () => $("#importJson").click());
$("#importJson").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  const r = await api("/api/bank/import", { method: "POST", body: JSON.stringify({ text: await f.text() }) });
  if (!r.ok) { Bank.errors = r.errors; Bank.showErrors("That file isn't a Resumax backup"); return; }
  const n = r.bank.experiences.length + r.bank.projects.length;
  $("#importPanel").innerHTML = `<div class="card panel"><h3>Replace everything with ${esc(f.name)}?</h3>
    <p class="hint">${n} items, ${r.bank.experiences.concat(r.bank.projects).reduce((s, i) => s + i.bullets.length, 0)} points. What you have now is backed up when you save.</p>
    <button class="primary" id="impYes" type="button">Load it into the editor</button> <button class="ghost" id="impNo" type="button">Cancel</button></div>`;
  $("#impNo").onclick = () => ($("#importPanel").innerHTML = "");
  $("#impYes").onclick = () => { Bank.data = r.bank; $("#importPanel").innerHTML = ""; Bank.mode = "cards"; Bank.render(); Bank.changed(); };
});

$("#importPdfBtn").addEventListener("click", () => $("#importPdf").click());
$("#importPdf").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (f.size > 10e6) { $("#importPanel").innerHTML = `<p class="error">That PDF is too large.</p>`; return; }
  $("#importPanel").innerHTML = `<div class="card panel"><span class="spin"></span> Reading ${esc(f.name)}…</div>`;
  const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
  try {
    const r = await api("/api/parse-resume", { method: "POST", body: JSON.stringify({ pdf_base64: b64 }) });
    showDrafts(r, f.name);
  } catch (err) { $("#importPanel").innerHTML = `<p class="error">${esc(err.message)}</p>`; }
});

function norm(s) { return plain(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function showDrafts(r, name) {
  const existing = [...Bank.data.experiences, ...Bank.data.projects];
  const known = new Set(existing.flatMap((i) => i.bullets.map((b) => norm(b.text))));
  const drafts = r.drafts.map((d, i) => {
    const match = existing.find((x) => norm(x.title) === norm(d.title) && (!d.org || norm(x.org || "") === norm(d.org)));
    return { ...d, i, match, bullets: d.bullets.map((t) => ({ t, dupe: known.has(norm(t)) })) };
  });
  $("#importPanel").innerHTML = `<div class="card panel"><h3>Found in ${esc(name)}</h3>
    <p class="hint">Tick what to add. Points you already have are unticked. Nothing is saved until you press Save.</p>
    ${drafts.map((d) => `<div class="draft"><b>${esc(d.title)}</b> <span class="hint">${esc(d.org || d.stack)} ${esc(d.dates)}</span>
      ${d.match ? `<span class="chip">adds to your “${esc(d.match.title)}”</span>` : `<span class="chip ok">new ${d.section === "projects" ? "project" : "experience"}</span>`}
      <ul>${d.bullets.map((b, j) => `<li><label><input type="checkbox" data-d="${d.i}" data-b="${j}" ${b.dupe ? "" : "checked"}> <span>${esc(plain(b.t))}${b.dupe ? ' <span class="chip">already added</span>' : ""}</span></label></li>`).join("")}</ul></div>`).join("")}
    ${r.skills?.length ? `<p class="hint">Skills found: ${esc(r.skills.map((s) => s.category + ": " + s.items.join(", ")).join("; "))}. Add them under Skills if you want them.</p>` : ""}
    <button class="primary" id="addDrafts" type="button">Add ticked points</button> <button class="ghost" id="dropDrafts" type="button">Cancel</button></div>`;
  $("#dropDrafts").onclick = () => ($("#importPanel").innerHTML = "");
  $("#addDrafts").onclick = () => {
    let added = 0;
    for (const d of drafts) {
      const picked = $$(`#importPanel input[data-d="${d.i}"]:checked`).map((x) => d.bullets[+x.dataset.b].t);
      if (!picked.length) continue;
      let it = d.match;
      if (!it) {
        it = { ...Bank.newItem(d.section, d.title), org: d.org || "", location: d.location || "", dates: d.dates || "", stack: d.stack || "", bullets: [] };
        if (d.section !== "projects") it.kind = /intern/i.test(d.title) ? "internship" : "work";
        Bank.data[d.section].push(it);
        Bank.open_.add(it);
      }
      for (const t of picked) { it.bullets.push({ id: Bank.uniqueId(it.id + "-" + (it.bullets.length + 1)), text: t }); added++; }
    }
    if (added && !Bank.data.settings?.latex_bullets) Bank.data.settings = { ...(Bank.data.settings || {}), latex_bullets: true };
    $("#importPanel").innerHTML = `<p class="hint" style="margin-bottom:10px">Added ${added} point${added === 1 ? "" : "s"}. Check them below, then press Save.</p>`;
    Bank.render();
    Bank.changed();
  };
}

// ---------------------------------------------------------------- how points are ranked (setup and settings)
const Engine = {
  html(info) {
    const on = info.engine === "offline" ? "local" : info.engine;
    const opt = (id, title, text, more = "") => `<label class="choice"><input type="radio" name="engine" value="${id}" ${on === id ? "checked" : ""}><b>${title}</b>
      <span class="hint">${text}</span>${more ? `<span class="more" data-for="${id}" ${on === id ? "" : "hidden"}>${more}</span>` : ""}</label>`;
    return opt("local", "On this computer", "Free and private. A small matching model compares your points with the posting, and nothing leaves your computer.") +
      opt("api", "With Claude, using your own API key", "Better at postings that describe the work in plain words. Each resume sends the posting and your 40 closest points to Anthropic, and costs you well under a cent.",
        `<span class="stack"><span><span class="hint">API key</span><input type="password" id="apiKey" autocomplete="off" spellcheck="false" aria-label="API key" placeholder="${info.key_set ? "Saved. Paste a new one to replace it" : "sk-ant-…"}" style="margin-top:5px"></span>
          <span class="hint">Create one in the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">Claude Console</a>. It's kept in a file on this computer.${info.key_set ? ' <button type="button" class="ghost" id="dropKey" style="padding:0 4px;text-decoration:underline">Delete the saved key</button>' : ""}</span></span>`) +
      (info.personal_engine ? opt("claude-code", "With your own Claude Code", "A personal add-on found in this copy's local folder. It isn't part of Resumax.") : "");
  },
  async save() {
    const engine = $('input[name="engine"]:checked')?.value || "local";
    const key = $("#apiKey")?.value.trim();
    const r = await api("/api/engine", { method: "POST", body: JSON.stringify({ engine, ...(engine === "api" && key ? { api_key: key } : {}) }) });
    await loadHealth();
    return r;
  },
};
document.addEventListener("change", (e) => {
  if (e.target.name !== "engine") return;
  $$("[data-for]").forEach((el) => (el.hidden = el.dataset.for !== e.target.value));
  if (e.target.value === "api") $("#apiKey")?.focus();
});
document.addEventListener("click", async (e) => {
  if (e.target.id !== "dropKey") return;
  e.preventDefault();
  await api("/api/engine", { method: "POST", body: JSON.stringify({ engine: "local", api_key: "" }) });
  await loadHealth();
  $("#engineBox").innerHTML = Engine.html(await Start.load());
  $("#engineMsg").textContent = "Key deleted. Ranking happens on this computer again.";
});
$("#saveEngine").addEventListener("click", async () => {
  const btn = $("#saveEngine");
  btn.disabled = true;
  $("#engineMsg").className = "hint";
  $("#engineMsg").textContent = "Checking…";
  try { await Engine.save(); $("#engineBox").innerHTML = Engine.html(await Start.load()); $("#engineMsg").textContent = "Saved."; }
  catch (e) { $("#engineMsg").className = "error"; $("#engineMsg").textContent = e.message; }
  finally { btn.disabled = false; }
});

// ---------------------------------------------------------------- settings
const Settings = {
  async open() {
    try {
      if (!Bank.data || !Bank.dirty) await Bank.load();
      const [tpls, h] = await Promise.all([api("/api/templates"), api("/api/health")]);
      const s = Bank.data.settings || {};
      $("#tplSelect").innerHTML = tpls.map((t) => `<option ${t === s.template ? "selected" : ""}>${esc(t)}</option>`).join("");
      $$("#settingsForm [data-s]").forEach((el) => {
        const v = s[el.dataset.s];
        if (el.type === "checkbox") el.checked = !!v;
        else el.value = v === undefined ? "" : String(v);
      });
      $("#pairInfo").textContent = h.paired ? "Connected. The Tailor resume button shows up on job postings." : "Not connected yet.";
      $("#connectChrome").hidden = h.paired;
      $("#resetPair").hidden = !h.paired;
      const info = await Start.load();
      $("#engineBox").innerHTML = Engine.html(info);
      $("#engineMsg").textContent = "";
    } catch (e) { $("#settingsMsg").textContent = e.message; }
  },
};
$("#saveSettings").addEventListener("click", async () => {
  if (Bank.dirty) { $("#settingsMsg").textContent = "Save or discard your experience edits first."; return; }
  const s = { ...(Bank.data.settings || {}) };
  $$("#settingsForm [data-s]").forEach((el) => {
    const k = el.dataset.s;
    if (el.type === "checkbox") s[k] = el.checked;
    else if (el.type === "number") s[k] = +el.value;
    else if (k === "keep_bank_order") s[k] = el.value === "true" ? true : el.value === "false" ? false : el.value;
    else s[k] = el.value;
  });
  try {
    const r = await api("/api/bank.json", { method: "PUT", body: JSON.stringify({ bank: { ...Bank.data, settings: s }, version: Bank.version }) });
    Bank.data.settings = s; Bank.version = r.version;
    $("#settingsMsg").textContent = "Saved.";
    $("#rephrase").checked = !!s.rephrase;
  } catch (e) { $("#settingsMsg").textContent = e.message + (e.errors?.length ? " " + e.errors.map((x) => x.path + ": " + x.message).join("; ") : ""); }
});
$("#resetPair").addEventListener("click", async () => {
  await api("/api/pair/reset", { method: "POST" });
  await Settings.open();
  $("#pairInfo").textContent = "Disconnected. Click the Resumax icon in Chrome to connect it again.";
});
$("#connectChrome").addEventListener("click", () => Setup.open("chrome"));
$("#loadDiag").addEventListener("click", async () => {
  $("#diag").hidden = false;
  try { $("#diag").textContent = JSON.stringify(await api("/api/diagnostics"), null, 2); }
  catch (e) { $("#diag").textContent = e.message; }
});

// ---------------------------------------------------------------- start
async function init() {
  loadHealth();
  setInterval(loadHealth, 60000);
  let info = null;
  try { info = await Start.load(); } catch { /* the status line says the server is unreachable */ }
  if (info && !info.bank) return Setup.open("start");
  $("#sampleBar").hidden = !info?.sample;
  try { await Bank.load(); $("#rephrase").checked = !!Bank.data.settings?.rephrase; } catch { /* shown on the Experience tab */ }
  show(location.hash.slice(1) || "tailor");
  $("#itemIds")?.remove();
  const dl = document.createElement("datalist");
  dl.id = "itemIds";
  dl.innerHTML = Bank.data ? [...Bank.data.experiences, ...Bank.data.projects].map((x) => `<option value="${esc(x.id)}">`).join("") : "";
  document.body.append(dl);
}
document.addEventListener("DOMContentLoaded", init);   // after setup.js has loaded too
