// Resumax web page: moving between screens, the status line, getting started, and Settings.
// Talks only to this local server. Helpers are in kit.js; making resumes is resume.js; your experience is bank.js.
"use strict";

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
const bolded = (text) => esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
const dates = (s) => friendly(s).replace(/\s*--+\s*/g, " – ");
const rankedBy = (mode) => ({ offline: "Matched by keywords", local: "Matched on this computer" }[mode] || "Ranked by Claude");
const usesAI = () => ["api", "claude-code"].includes(health?.mode);
const fmtK = (n) => (n ? (n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(n)) : "0");
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");

// ---------------------------------------------------------------- moving between screens
const VIEWS = ["new", "resumes", "resume", "experience", "settings"];
const OLD = { tailor: "new", bank: "experience", history: "resumes" };      // addresses from before
let route = { view: "", id: "" };

document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-view]");
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  show(a.dataset.view);
});
addEventListener("popstate", () => { if (!document.body.classList.contains("setup")) go(location.hash, { back: true }); });

/** "#resume/<id>" and friends -> the right screen. */
function go(hash, opts = {}) {
  const [name, id = ""] = decodeURIComponent(hash.replace(/^#/, "")).split("/");
  const view = OLD[name] || name;
  if (view === "resume" && id) return Resume.open(id, opts);
  return show(view === "resume" ? "resumes" : view, opts);
}

function show(view, { back = false, id = "" } = {}) {
  if (!VIEWS.includes(view)) view = "new";
  const fresh = document.body.classList.contains("setup") || route.view !== view;
  document.body.classList.remove("setup");
  $("#setup").hidden = $("#stepsNav").hidden = true;
  document.querySelector(".menu")?.close();
  route = { view, id };
  const lit = view === "resume" ? "resumes" : view;
  $$("#side nav a").forEach((a) => (a.dataset.view === lit ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  movePill();
  $$(".view").forEach((v) => (v.hidden = v.id !== "view-" + view));
  const hash = "#" + view + (id ? "/" + encodeURIComponent(id) : "");
  if (location.hash !== hash) back || !location.hash ? history.replaceState(null, "", hash) : history.pushState(null, "", hash);
  if (fresh) { $("#main").scrollTop = 0; animate($("#view-" + view), [{ opacity: 0 }, { opacity: 1 }], 160); }
  if (view === "new") { Start.render(); Resumes.recent(); }
  if (view === "experience") return Bank.open();
  if (view === "resumes") return Resumes.open();
  if (view === "settings") return Settings.open();
}
function movePill() {
  const on = $('#side nav a[aria-current="page"]'), pill = $(".nav-pill");
  if (!on || !on.offsetHeight) return;
  pill.style.cssText = `transform:translate(${on.offsetLeft}px,${on.offsetTop}px);width:${on.offsetWidth}px;height:${on.offsetHeight}px`;
}
addEventListener("resize", movePill);
addEventListener("beforeunload", (e) => { if (Bank.dirty) { e.preventDefault(); e.returnValue = ""; } });

// ---------------------------------------------------------------- status
let health = null;
async function loadHealth() {
  const line = (kind, title, sub = "") => { $("#status").innerHTML = `<span class="dot ${kind}"></span><div>${title}${sub ? `<small>${sub}</small>` : ""}</div>`; };
  try {
    health = await api("/api/health");
    const how = { "claude-code": "Ranking with Claude Code", api: "Ranking with Claude", local: "Matching on this computer" }[health.mode] || "Matching by keywords";
    line(health.problem ? "warn" : health.paired ? "ok" : "", health.paired ? "<b>Chrome is connected</b>" : '<button type="button" class="link" id="sideChrome">Connect Chrome</button>', esc(health.problem || how));
    $$("[data-ai]").forEach((el) => (el.hidden = !usesAI()));
  } catch {
    line("bad", "<b>Resumax isn't running</b>", "Start it again, then reload.");
  }
}
$("#status").addEventListener("click", (e) => { if (e.target.id === "sideChrome") Setup.open("chrome"); });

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
    const li = (done, text) => `<li class="${done ? "done" : ""}"><span class="tick" aria-hidden="true">${done ? ic("check") : ""}</span>${text}</li>`;
    $("#start").innerHTML = `<h2>${i.resumes ? "One thing left" : "You're nearly there"}</h2><ul>
      ${li(true, i.sample ? "Sample experience loaded" : "Experience added")}
      ${li(!!i.resumes, i.resumes ? "First resume made" : '<button type="button" data-do="practice">Make a practice resume</button>')}
      ${li(i.paired, i.paired ? "Chrome connected" : '<button type="button" data-do="chrome">Connect Chrome</button>')}</ul>`;
  },
};
$("#start").addEventListener("click", (e) => {
  const what = e.target.dataset?.do;
  if (what === "practice") { useExample(); Resume.make(); }
  if (what === "chrome") Setup.open("chrome");
});
function useExample() { $("#jd").value = EXAMPLE_POSTING; $("#company").value = "Cedar & Finch"; $("#role").value = "Software Engineering Intern"; showCompany(); }
$("#trySample").addEventListener("click", () => { useExample(); $("#go").focus(); });
$("#leaveSample").addEventListener("click", () => Setup.open("start"));

// ---------------------------------------------------------------- how points are ranked (setup and settings)
const Engine = {
  html(info) {
    const on = info.engine === "offline" ? "local" : info.engine;
    const opt = (id, title, text, more = "") => `<label class="choice"><input type="radio" name="engine" value="${id}" ${on === id ? "checked" : ""}><b>${title}</b>
      <span class="hint">${text}</span>${more ? `<span class="more" data-for="${id}" ${on === id ? "" : "hidden"}>${more}</span>` : ""}</label>`;
    return opt("local", "On this computer", "Free and private. A small matching model compares your points with the posting, and nothing leaves your computer.") +
      opt("api", "With Claude, using your own API key", "Better at postings that describe the work in plain words. Each resume sends the posting and your 40 closest points to Anthropic, and costs you well under a cent.",
        `<span class="stack"><span><span class="hint">API key</span><input type="password" id="apiKey" autocomplete="off" spellcheck="false" aria-label="API key" placeholder="${info.key_set ? "Saved. Paste a new one to replace it" : "sk-ant-…"}" style="margin-top:5px"></span>
          <span class="hint">Create one in the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">Claude Console</a>. It's kept in a file on this computer.${info.key_set ? ' <button type="button" class="link" id="dropKey">Delete the saved key</button>' : ""}</span></span>`) +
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
  await post("/api/engine", { engine: "local", api_key: "" });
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

// ---------------------------------------------------------------- what past edits taught it
const Learning = {
  async load() { this.show(await api("/api/learning")); },
  async change(body, said) {
    $("#learnMsg").className = "hint";
    try { this.show(await api("/api/learning", { method: "POST", body: JSON.stringify(body) })); $("#learnMsg").textContent = said; }
    catch (e) { $("#learnMsg").className = "error"; $("#learnMsg").textContent = e.message; }
  },
  show(r) {
    $("#learnOn").checked = r.on;
    const did = (it) => [[it.added, "added"], [it.kept, "kept"], [it.removed, "removed"]].filter(([n]) => n).map(([n, w]) => `${w} ${n}×`).join(", ");
    const row = (it) => `<li><span><b>${esc(it.title)}</b>${it.org ? ` <span class="hint">${esc(it.org)}</span>` : ""}<br><span class="hint">You ${did(it)}</span></span>
      <button class="link" type="button" data-forget="${esc(it.id)}" aria-label="Forget what was learned about ${esc(it.title)}">Forget</button></li>`;
    const group = (name, items) => items.length ? `<div><h4>${name}</h4><ul>${items.slice(0, 6).map(row).join("")}</ul>${items.length > 6
      ? `<details><summary>${items.length - 6} more</summary><ul>${items.slice(6).map(row).join("")}</ul></details>` : ""}</div>` : "";
    $("#learnList").innerHTML = !r.items.length ? `<p class="hint">Nothing yet. Change a preview and build its PDF, and it shows up here.</p>`
      : `<div class="learned${r.on ? "" : " off"}">${group("Picks more often", r.items.filter((i) => i.pull > 0))}${group("Picks less often", r.items.filter((i) => i.pull < 0))}</div>
        <button class="link" type="button" data-forget="*">Forget everything</button>`;
  },
};
$("#learnOn").addEventListener("change", (e) => Learning.change({ on: e.target.checked },
  e.target.checked ? "On for the next resume you make." : "Off. Resumax ignores past edits until you turn this back on."));
$("#learnList").addEventListener("click", (e) => {
  const id = e.target.closest("[data-forget]")?.dataset.forget;
  if (!id) return;
  if (id === "*" && !confirmInline(e.target.closest("[data-forget]"), "Forget everything learned from your edits so far")) return;
  Learning.change({ forget: id }, "Forgotten. New edits count from now on.");
});

// ---------------------------------------------------------------- settings
const Settings = {
  async open() {
    try {
      if (!Bank.data || !Bank.dirty) await Bank.load();
      const [tpls, h, info] = await Promise.all([api("/api/templates"), api("/api/health"), Start.load()]);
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
      $("#engineBox").innerHTML = Engine.html(info);
      $("#engineMsg").textContent = $("#learnMsg").textContent = $("#settingsMsg").textContent = "";
      await Promise.all([Learning.load(), loadUsage()]);
    } catch (e) { $("#settingsMsg").className = "error"; $("#settingsMsg").textContent = e.message; }
  },
  async save() {
    const msg = $("#settingsMsg");
    const s = { ...(Bank.data.settings || {}) };
    for (const el of $$("#settingsForm [data-s]")) {
      const k = el.dataset.s;
      if (el.type === "number" && (el.value === "" || !el.checkValidity())) { msg.className = "error"; msg.textContent = `Use a number from ${el.min} to ${el.max}.`; el.focus(); return; }
      if (el.type === "checkbox") s[k] = el.checked;
      else if (el.type === "number") s[k] = +el.value;
      else if (k === "keep_bank_order") s[k] = el.value === "true" ? true : el.value === "false" ? false : el.value;
      else s[k] = el.value;
    }
    try {
      await Bank.flush();
      const r = await api("/api/bank.json", { method: "PUT", body: JSON.stringify({ bank: { ...Bank.payload().bank, settings: s }, version: Bank.version, autosave: true }) });
      Bank.data.settings = s; Bank.version = r.version; Bank.lines = null;
      msg.className = "saved"; msg.textContent = "Saved.";
      $("#rephrase").checked = !!s.rephrase;
    } catch (e) { msg.className = "error"; msg.textContent = e.message + (e.errors?.length ? " " + e.errors.map((x) => x.message).join("; ") : ""); }
  },
};
$("#settingsForm").addEventListener("change", () => Settings.save());
$("#resetPair").addEventListener("click", async () => {
  await post("/api/pair/reset");
  await Promise.all([Settings.open(), loadHealth()]);
  $("#pairInfo").textContent = "Disconnected. Click the Resumax icon in Chrome to connect it again.";
});
$("#connectChrome").addEventListener("click", () => Setup.open("chrome"));
$("#loadDiag").addEventListener("click", async () => {
  $("#diag").hidden = false;
  try { $("#diag").textContent = JSON.stringify(await api("/api/diagnostics"), null, 2); }
  catch (e) { $("#diag").textContent = e.message; }
});
async function loadUsage() {
  try {
    const u = await api("/api/usage");
    $("#usageBox").hidden = !u.all.claude_calls;
    const row = (k, label) => { const x = u[k]; return `<li><b>${plural(x.claude_calls, "call")}</b> ${label}<span class="hint">${fmtK(x.input_tokens)} tokens in, ${fmtK(x.output_tokens)} out${x.est_cost_usd ? `, about $${x.est_cost_usd.toFixed(3)} at API prices` : ""}</span></li>`; };
    $("#usage").innerHTML = `<ul>${row("today", "today")}${row("7d", "in the last 7 days")}${row("30d", "in the last 30 days")}</ul>`;
  } catch { $("#usageBox").hidden = true; }
}

// ---------------------------------------------------------------- start
async function init() {
  loadHealth();
  clearInterval(init.timer);
  init.timer = setInterval(loadHealth, 60000);
  let info = null;
  try { info = await Start.load(); } catch { /* the status line says the server is unreachable */ }
  if (info && !info.bank) return Setup.open("start");
  $("#sampleBar").hidden = !info?.sample;
  try { await Bank.load(); $("#rephrase").checked = !!Bank.data.settings?.rephrase; } catch { /* shown on the Experience screen */ }
  Resumes.load();
  await go(location.hash, { back: true });
  document.body.classList.add("ready");      // from here on, the highlight in the sidebar slides
}
document.addEventListener("DOMContentLoaded", init);   // after the other scripts have loaded too
