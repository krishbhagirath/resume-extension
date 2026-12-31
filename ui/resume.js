// Making a resume, looking at it, changing it, and the list of the ones you've made.
"use strict";

const PAGE = (id, w) => `/api/page/${encodeURIComponent(id)}?w=${w}`;
const PDF = (id) => `/api/pdf/${encodeURIComponent(id)}`;
const isDone = (j) => ["completed", "failed", "cancelled"].includes(j.state);
const day = (t) => {
  const d = new Date(t), now = new Date();
  if (isNaN(d)) return "";
  const ago = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return ago === 0 ? "Today" : ago === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
};
const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** A resume drawn in HTML: used while you fill in the setup, and while the real page is being made.
 * m: {name, contact[], edu[], work[], proj[], skills[]}; ink(text) formats one point; empty parts show grey bars. */
function paper(m, ink) {
  const gap = (w, c = "") => `<span class="gap ${c}" style="width:${w}%"></span>`;
  const ghost = gap(38) + gap(96) + gap(88) + gap(92);
  const row = (a, b) => (a || b ? `<div class="ln">${a}<span>${b}</span></div>` : "");
  const item = (i) => row(`<span><b>${esc(i.title)}</b>${i.stack ? ` | <i>${esc(i.stack)}</i>` : ""}</span>`, `<b>${esc(i.dates)}</b>`) +
    (i.org || i.location ? row(`<i>${esc(i.org)}</i>`, `<i>${esc(i.location)}</i>`) : "") + `<ul>${i.points.map((t) => `<li>${ink(t)}</li>`).join("")}</ul>`;
  const edu = m.edu.map((e) => row(`<b>${esc(e.school)}</b>`, `<b>${esc(e.location)}</b>`) + row(`<i>${esc(e.degree)}</i>`, `<i>${esc(e.dates)}</i>`) +
    `<ul>${e.lines.map((x) => `<li>${ink(x).replace(/<\/?mark>/g, "")}</li>`).join("")}</ul>`).join("");
  const work = m.work.map(item).join(""), proj = m.proj.map(item).join("");
  const skills = m.skills.map((g) => `<div><b>${esc(g.category)}</b>: ${esc(g.items)}</div>`).join("");
  return `<div class="nm">${esc(m.name) || gap(42, "c")}</div><div class="ct">${m.contact.map(esc).join(" &nbsp; ") || gap(64, "c")}</div>
    <h4>Education</h4>${edu || gap(46) + gap(34)}<h4>Experience</h4>${work || ghost + ghost}${proj || !work ? `<h4>Projects</h4>${proj || ghost}` : ""}<h4>Technical Skills</h4>${skills || gap(72) + gap(58)}`;
}

// ---------------------------------------------------------------- the posting box
function showCompany() {
  const name = $("#company").value.trim();
  $("#coMono").hidden = !name;
  if (name) $("#coMono").outerHTML = mono(name, "xs").replace("<span ", '<span id="coMono" ');
}
let reading = 0;
function readPosting() {      // fills in the company and role from the posting, unless you typed them
  clearTimeout(reading);
  reading = setTimeout(async () => {
    const jd = $("#jd").value;
    if (jd.trim().length < 120) return;
    const r = await post("/api/analyze", { jd }).catch(() => null);
    if (!r || jd !== $("#jd").value) return;
    for (const [sel, v] of [["#company", r.company], ["#role", r.title]]) {
      const el = $(sel);
      if (el.value && !el.dataset.auto) continue;
      el.value = v || "";
      el.dataset.auto = "1";
    }
    showCompany();
  }, 350);
}
$("#jd").addEventListener("input", readPosting);
$("#company").addEventListener("input", (e) => { delete e.target.dataset.auto; showCompany(); });
$("#role").addEventListener("input", (e) => delete e.target.dataset.auto);
$("#form").addEventListener("submit", (e) => { e.preventDefault(); Resume.make(); });
$("#go2").addEventListener("click", () => Compare.make());
$("#jd").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) Resume.make(); });

const formBody = (extra = {}) => ({ jd: $("#jd").value, company: $("#company").value.trim(), role: $("#role").value.trim(),
  rephrase: $("#rephrase").checked, source: "manual", ...extra });

// ---------------------------------------------------------------- following jobs
const STEPS = ["Reading the posting", "Matching your experience", "Choosing your points", "Fitting it to one page"];
const stepOf = (j) => ({ queued: 0, analyzing: 0, matching: 1, selecting: 2, completed: 3 }[j.state] ?? 3);

const Work = {      // the one resume being made right now
  ids: [], label: "",
  get busy() { return this.ids.length > 0; },
  start(label) { this.ids = ["-"]; this.label = label; this.paint(); $("#go").disabled = $("#go2").disabled = true; },
  stop() { this.ids = []; this.paint(); $("#go").disabled = $("#go2").disabled = false; },
  paint() {      // off the resume screen, the sidebar shows it's still going
    $("#navCount").innerHTML = this.busy ? '<span class="spin"></span><span class="sr">Making a resume</span>' : Resumes.groups().length || "";
  },
  async follow(job, onTick = () => {}) {
    this.ids = [...this.ids.filter((x) => x !== "-"), job.id];
    for (let wait = 180; ; wait = Math.min(700, wait * 1.35)) {
      onTick(job);
      if (isDone(job)) break;
      await sleep(wait);
      job = await api(`/api/jobs/${job.id}`);
    }
    if (job.state === "completed") return job.result;
    throw Object.assign(new Error(job.error?.message || job.message || "Something went wrong."), { code: job.state === "cancelled" ? "cancelled" : job.error?.code, errors: job.error?.errors || [] });
  },
  cancel() { return Promise.all(this.ids.filter((x) => x !== "-").map((id) => post(`/api/jobs/${id}/cancel`).catch(() => {}))); },
};

function formError(e) {
  const list = (e.errors || []).slice(0, 5).map((x) => `\n${x.path}: ${x.message}`).join("");
  $("#err").textContent = e.code === "cancelled" ? "" : e.message + list;
  if (e.code === "low_confidence") {
    $("#err").insertAdjacentHTML("beforeend", '<br><button class="btn2 sm" type="button" id="forceIt" style="margin-top:10px">It is the full posting. Make it anyway</button>');
    $("#forceIt").addEventListener("click", () => Resume.make({ force_text: true }));
  }
}

// ---------------------------------------------------------------- one resume
const Resume = {
  run: null, seen: null, draft: null, editing: false, openItems: new Set(), queue: Promise.resolve(), pending: 0, back: null, note: "",
  get el() { return $("#view-resume"); },
  here(id) { return route.view === "resume" && route.id === id; },

  // ---- making one
  async make(extra = {}, from = null) {
    if (Work.busy) return toast("One resume is already being made.");
    $("#err").textContent = "";
    const body = from || formBody(extra);
    if (body.jd.trim().length < 50) { $("#err").textContent = "Paste the whole job posting first, or use the example."; $("#jd").focus(); return; }
    Work.start(body.company);
    this.run = this.seen = this.draft = null;
    this.editing = false; this.back = null; this.note = "";
    morph(() => { show("resume"); this.drawMaking(body); });
    const mine = () => route.view === "resume" && !route.id;
    try {
      const plan = await Work.follow(await post("/api/jobs", { ...body, mode: "plan" }), (j) => mine() && this.tick(stepOf(j)));
      const draft = await api(`/api/drafts/${plan.draft_id}`);
      if (mine()) { this.tick(3); this.drawPaper(draft); this.head(draft); }
      const res = await Work.follow(await post(`/api/drafts/${plan.draft_id}/build`), () => {});
      const run = await api(`/api/run/${encodeURIComponent(res.run_id)}`);
      Work.stop();
      if (!from && $("#jd").value === body.jd) { for (const s of ["#jd", "#company", "#role"]) $(s).value = ""; showCompany(); }
      await Resumes.load();
      if (mine()) await this.display(run, { back: true });
      else toast(`Your ${run.company || "new"} resume is ready.`, "Open", () => this.open(run.id));
    } catch (e) {
      Work.stop();
      if (mine()) show("new", { back: true });
      formError(e);
      if (route.view !== "new" && e.code !== "cancelled") toast("That resume couldn't be made.", "See why", () => show("new"));
    }
  },
  drawMaking(body) {
    const steps = STEPS.map((s) => `<li><span class="ck"></span>${s}</li>`).join("");
    this.el.innerHTML = `<div class="rtop" id="rtop"></div><div class="rbody"><div class="stage"><div class="sheet drawing" id="paper">${paper({ name: "", contact: [], edu: [], work: [], proj: [], skills: [] }, esc)}</div></div>
      <div class="insp"><h2>Making your resume</h2><ol class="making" id="making">${steps}</ol><p class="hint">Every line comes from your own experience.</p></div></div>`;
    this.head(body);
    this.tick(0);
  },
  head(d) {
    $("#rtop").innerHTML = `${mono(d.company)}<div class="rt"><h1>${esc(d.role || "New resume")}</h1><small>${esc(d.company || "Reading the posting")}</small></div><button class="btn2" type="button" id="cancel">Cancel</button>`;
    $("#cancel").onclick = (e) => { e.target.disabled = true; e.target.textContent = "Cancelling…"; Work.cancel(); };
  },
  tick(n) {
    $$("#making li").forEach((li, i) => {
      if (i < n && !li.classList.contains("done")) { li.className = "done"; li.firstChild.innerHTML = ic("check"); }
      else if (i === n && !li.classList.contains("now")) { li.className = "now"; li.firstChild.innerHTML = '<span class="spin"></span>'; }
    });
  },
  /** Your chosen points, on a drawn page, while the real one is set. */
  drawPaper(draft) {
    const b = Bank.data, el = $("#paper");
    if (!b || !el) return;
    const p = b.profile || {}, info = Object.fromEntries([...b.experiences, ...b.projects].map((i) => [i.id, i]));
    const items = (sec) => draft.preview[sec].map((i) => ({ ...info[i.id], title: i.title, org: i.org, dates: dates(info[i.id]?.dates), points: i.bullets.map((x) => x.text) }));
    el.innerHTML = paper({ name: `${p.first_name || ""} ${p.last_name || ""}`.trim(), contact: [p.phone, p.email, ...(p.links || []).map((l) => l.label)].filter(Boolean),
      edu: (b.education || []).map((e) => ({ ...e, dates: dates(e.dates), lines: (e.bullets || []).map(friendly) })), work: items("experiences"), proj: items("projects"),
      skills: (draft.preview.skills || []).map((g) => ({ category: g.category, items: g.items.join(", ") })) }, bolded);
    if (!calm()) $$("li, .ln", el).forEach((x, i) => x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: Math.min(900, i * 22), fill: "backwards" }));
  },

  // ---- looking at one
  async open(id, { back = false, from = null } = {}) {
    let run;
    try { run = await api(`/api/run/${encodeURIComponent(id)}`); }
    catch (e) { toast(e.status === 404 ? "That resume isn't on this computer any more." : e.message); return show("resumes", { back: true }); }
    this.editing = false; this.draft = null; this.back = null; this.note = "";
    if (from) from.style.viewTransitionName = "sheet";
    await this.display(run, { back, small: true });
    if (from) from.style.viewTransitionName = "";
  },
  async display(run, { back = false } = {}) {
    this.run = run; this.seen = null;
    await morph(() => { show("resume", { id: run.id, back }); this.draw(); });
    this.loadView();
  },
  async loadView() {
    const run = this.run;
    const seen = await api(`/api/run/${encodeURIComponent(run.id)}/view`).catch(() => null);
    if (this.run !== run || !seen) return;
    this.seen = seen;
    this.drawMarks();
    if (!this.editing) this.drawInspector();
  },
  draw() {
    const r = this.run, one = r.validation?.one_page !== false;
    this.el.innerHTML = `<div class="rtop" id="rtop">
        <button class="iconbtn" type="button" id="goBack" aria-label="Back">${ic("back")}</button>${mono(r.company)}
        <div class="rt"><h1 title="${esc(r.role)}">${esc(r.role || "Resume")}</h1><small>${esc(r.company)}${r.company ? ". " : ""}Made ${day(r.created).replace(/^[TY]/, (c) => c.toLowerCase())} at ${clock(r.created)}</small></div>
        ${one ? "" : `<span class="chip bad">${r.validation?.pages || "?"} pages</span>`}
        <button class="btn2" type="button" id="posting">${ic("link")}<span>Posting</span></button>
        <button class="btn2" type="button" id="edit" aria-pressed="false">${ic("edit")}<span>Edit</span></button>
        <button class="iconbtn" type="button" id="more" aria-haspopup="menu" aria-label="More options">${ic("dots")}</button>
        <a class="btn" id="download" href="${PDF(r.id)}?download=true" download="${esc(r.filename)}">${ic("down")}<span>Download PDF</span></a></div>
      <div class="rbody"><div class="stage" tabindex="-1">
          <button class="chipbtn" type="button" id="marksOn" aria-pressed="true">${ic("mark")}<span>Highlights</span></button>
          <div class="sheet" id="page"><img class="lo" src="${PAGE(r.id, 440)}" alt=""><img class="hi" alt="Your resume for ${esc(r.role)} at ${esc(r.company)}" src="${PAGE(r.id, 1600)}"><div id="marks" aria-hidden="true"></div></div></div>
        <div class="insp" id="insp"></div></div>`;
    const hi = $("#page .hi"), ready = () => hi.classList.add("on");
    hi.complete ? ready() : hi.addEventListener("load", ready);
    hi.addEventListener("error", () => { $("#page").innerHTML = `<p class="pad error">The PDF for this resume is missing. Use "Make it again" in the menu.</p>`; });
    $("#marksOn").onclick = (e) => { const b = e.currentTarget, on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", on); $("#marks").hidden = !on; };
    $("#goBack").onclick = () => (this.back ? this.back() : show("resumes"));
    $("#posting").onclick = () => this.showPosting();
    $("#edit").onclick = () => (this.editing ? this.closeEditor() : this.openEditor());
    $("#more").onclick = (e) => this.moreMenu(e.currentTarget);
    this.editing ? this.drawEditor() : this.drawInspector();
  },
  drawMarks() {
    const box = $("#marks");
    if (!box) return;
    box.innerHTML = this.seen.marks.map((m, i) => `<i data-mark="${esc(m.skill)}" style="left:${m.x * 100 - 0.12}%;top:${m.y * 100 - 0.05}%;width:${m.w * 100 + 0.24}%;height:${m.h * 100 + 0.1}%;animation-delay:${Math.min(700, i * 28)}ms"></i>`).join("");
  },
  /** Point at one thing the job asks for: its highlights stay, the others fade. */
  focus(skill, scroll) {
    const box = $("#marks");
    if (!box) return;
    box.classList.toggle("dim", !!skill);
    $$("i", box).forEach((m) => m.classList.toggle("lit", m.dataset.mark === skill));
    if (skill && scroll) $("i.lit", box)?.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" });
  },
  drawInspector() {
    const r = this.run, sc = r.scorecard || {}, st = r.stats || {}, v = this.seen, box = $("#insp");
    box.className = "insp";
    const warn = [...(r.warnings || []), ...((r.fit_changes?.dropped || []).length ? [`To fit one page, this was left out: ${r.fit_changes.dropped.map((d) => `“${cut(d.text, 70)}”`).join(", ")}`] : [])];
    const notes = warn.map((w) => `<p class="notice">${esc(w)}</p>`).join("");
    if (!v) { box.innerHTML = notes + '<div class="wait"><i></i><i></i><i></i></div>'; return; }
    const n = v.shown.length, need = (x) => `<li><button type="button" data-skill="${esc(x.skill)}">${ic("check")}<b>${esc(x.skill)}</b><small>${esc(x.where.map((w) => cut(w, 24)).slice(0, 2).join(", "))}</small></button></li>`;
    const chips = (list) => `<div class="miss">${list.map((x) => `<span>${esc(x)}</span>`).join("")}</div>`;
    box.innerHTML = `${notes}
      ${v.total ? `<div class="score"><div class="big">${n}<span> of ${v.total}</span></div><p>things this job asks for are on your page.</p>
        <div class="bar" aria-hidden="true">${Array.from({ length: v.total }, (_, i) => `<i class="${i < n ? "on" : ""}" style="transition-delay:${i * 22}ms"></i>`).join("")}</div></div>`
        : `<h2>Matched on the whole posting</h2><p class="hint">This posting doesn't name specific skills, so your points were matched on what it describes.</p>`}
      ${n ? `<h3>On your page</h3><ul class="req">${v.shown.slice(0, 8).map(need).join("")}</ul>${n > 8 ? `<details class="req"><summary>Show ${n - 8} more</summary><ul class="req">${v.shown.slice(8).map(need).join("")}</ul></details>` : ""}` : ""}
      ${v.left_off.length ? `<h3>You have these, but they didn't fit</h3>${chips(v.left_off)}<p class="hint">Use <button type="button" class="link" data-edit>Edit</button> to bring one in.</p>` : ""}
      ${v.missing.length ? `<h3>Not in your experience</h3>${chips(v.missing)}<p class="hint">Done any of these? <button type="button" class="link" data-view="experience">Add it once</button> and every future resume can use it.</p>` : ""}
      <h3>About this page</h3><ul class="facts"><li>${plural(sc.bullets ?? 0, "point")}, ${pct(sc.quantified)} with a number</li><li>${esc(rankedBy(r.mode))}</li>
        ${sc.rephrased ? `<li>${plural(sc.rephrased, "point")} reworded and checked</li>` : ""}${(sc.short_last_lines || []).length ? `<li>${plural(sc.short_last_lines.length, "point")} ending in a short line</li>` : ""}</ul>`;
    const bar = $$(".bar i", box);
    if (!calm()) { bar.forEach((x) => x.classList.add("wait")); requestAnimationFrame(() => requestAnimationFrame(() => bar.forEach((x) => x.classList.remove("wait")))); }
  },
  showPosting() {
    const r = this.run;
    dialog(`<div class="dh"><div><h2>${esc(r.role || "Job posting")}</h2><small>${esc(r.company)}</small></div>
      ${/^https?:\/\//.test(r.url || "") ? `<a class="btn2 sm" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${ic("link")}Open original</a>` : ""}
      <button class="iconbtn" type="button" data-close aria-label="Close">${ic("x")}</button></div><div class="posttext">${esc(r.jd || "The posting wasn't saved with this resume.")}</div>`, "wide");
  },
  moreMenu(btn) {
    const r = this.run, group = Resumes.groups().find((g) => g.some((x) => x.id === r.id)) || [];
    const tab = (url) => () => window.open(url, "_blank", "noopener");
    menu(btn, [
      { label: "Open the PDF", icon: "doc", run: tab(PDF(r.id)) },
      { label: "Edit in Overleaf", icon: "edit", hint: "Opens overleaf.com with this resume", run: tab(`/api/overleaf/${encodeURIComponent(r.id)}`) },
      { label: "Make it again", icon: "plus", hint: "From your experience as it is now", run: () => this.again() },
      { label: "How it was made", icon: "tune", run: () => this.showDetails() },
      ...(group.length > 1 ? [{ title: "Versions" }, ...group.map((x, i) => ({ label: `Version ${group.length - i}`, hint: `${day(x.created)}, ${clock(x.created)}`, checked: x.id === r.id, run: () => x.id !== r.id && this.open(x.id) }))] : [])]);
  },
  again() {
    const r = this.run;
    if (!r.jd) return toast("This resume was saved without its posting, so it can't be made again.");
    this.make({}, { jd: r.jd, company: r.company || "", role: r.role || "", url: r.url || "", source: "manual", force: true, force_text: true, variant: r.variant || "claude" });
  },
  showDetails() {
    const r = this.run, sc = r.scorecard || {}, st = r.stats || {}, a = r.analysis || {};
    const ai = st.llm_requests ? `${plural(st.llm_requests, "Claude call")}: ${fmtK(st.input_tokens)} tokens in, ${fmtK(st.output_tokens)} out${st.est_cost_usd && r.mode === "api" ? `, about $${st.est_cost_usd.toFixed(4)}` : ""}.`
      : st.llm_cached ? "Claude's earlier answer was reused, so nothing new was used." : "No new AI call was made for this page.";
    const re = (r.provenance || []).filter((p) => p.rephrased || p.rejected);
    dialog(`<div class="dh"><div><h2>How it was made</h2><small>${esc(r.filename)}</small></div><button class="iconbtn" type="button" data-close aria-label="Close">${ic("x")}</button></div>
      <div class="stack"><p>${esc(rankedBy(r.mode))} in ${st.seconds ?? "–"} s with ${plural(st.compiles ?? 0, "PDF build")}. ${ai}</p>
      <p>It read this as a ${esc((a.primary_roles || []).join(", ") || "general")} role and looked for these, most important first:</p>
      <div class="miss solid">${(a.requirements || []).slice(0, 16).map((x) => `<span>${esc(x.skill)} <small>${esc(x.section)}</small></span>`).join("") || "<span>No specific skills</span>"}</div>
      ${re.length ? `<h3>Reworded points</h3><ul class="facts">${re.map((p) => p.rephrased ? `<li>${esc(p.text.replace(/\*\*/g, ""))}<br><span class="hint">Yours: ${esc(plain(p.source))}</span></li>`
        : `<li>${esc(plain(p.source))}<br><span class="hint">A rewording was turned down: ${esc((p.reasons || []).join("; "))}</span></li>`).join("")}</ul>` : ""}
      <p class="hint">${pct(sc.coverage)} of everything the job lists, and ${pct(sc.supported_coverage)} of what your experience can show.</p></div>`);
  },

  // ---- changing one
  async openEditor() {
    const run = this.run, btn = $("#edit");
    if (Work.busy) return toast("Wait for the resume being made to finish first.");
    btn.disabled = true;
    try {
      let r = await post(`/api/run/${encodeURIComponent(run.id)}/draft`);
      this.note = "";
      if (r.job) {
        Work.start(run.company);
        try { const res = await Work.follow(r.job); r = { draft: await api(`/api/drafts/${res.draft_id}`) }; } finally { Work.stop(); }
        this.note = "This one was made without a saved preview, so its points were picked again from your current experience. The page changes when you update it.";
      }
      if (this.run !== run) return;
      this.draft = r.draft;
      this.openItems.clear();
      this.editing = true;
      this.drawEditor();
      $("#insp h2")?.focus();
    } catch (e) { toast(e.message); }
    finally { if (btn.isConnected) btn.disabled = false; }
  },
  closeEditor() {
    this.editing = false;
    $("#edit").setAttribute("aria-pressed", "false");
    $("#edit span").textContent = "Edit";
    this.drawInspector();
    animate($("#insp"), [{ opacity: 0 }, { opacity: 1 }], 160);
    $("#edit").focus();
  },
  drawEditor() {
    const box = $("#insp");
    $("#edit").setAttribute("aria-pressed", "true");
    $("#edit span").textContent = "Done";
    box.className = "insp editing";
    box.innerHTML = `<h2 tabindex="-1">Change this resume</h2><p class="hint">Drag to reorder. Your saved experience stays as it is.</p>${this.note ? `<p class="notice">${esc(this.note)}</p>` : ""}
      <div id="outline"></div><div class="buildbar"><div><b id="lines"></b><button class="link" type="button" id="undoAll">Undo all changes</button></div><button class="btn" type="button" id="update">Update page</button></div>`;
    animate(box, [{ opacity: 0 }, { opacity: 1 }], 160);
    this.drawOutline();
    $("#update").onclick = () => this.update();
    $("#undoAll").onclick = () => this.change(null, "Changes undone");
  },
  drawOutline() {
    const box = $("#outline"), d = this.draft;
    if (!box || !d) return;
    if ($("textarea", box)) return;                       // don't take away a box you're typing in
    const pv = d.preview, NAMES = { experiences: ["Experience", "an experience"], projects: ["Projects", "a project"] };
    glide(box, "data-key", () => {
      box.innerHTML = Object.entries(NAMES).map(([sec, [label, one]]) => {
        const rows = pv[sec] || [], addable = this.addable(sec);
        if (!rows.length && !addable.length) return "";
        return `<h3>${label}</h3><div class="sec" data-sec="${sec}">${rows.map((it) => this.itemHtml(it)).join("")}</div>
          ${addable.length ? `<button class="addrow" type="button" data-add="${sec}">${ic("plus")}Add ${one}</button>` : ""}`;
      }).join("");
    });
    this.status();
  },
  itemHtml(it) {
    const open = this.openItems.has(it.id);
    return `<div class="oi${open ? " open" : ""}" data-key="${esc(it.id)}"><div class="oh"><button class="grip gi" type="button" aria-label="Move ${esc(it.title)}. Use the up and down arrow keys.">${ic("grip")}</button>
        <button class="ot" type="button" data-open aria-expanded="${open}"><b>${esc(it.title)}</b><small>${esc([it.org, plural(it.bullets.length, "point")].filter(Boolean).join(", "))}</small></button>
        <button class="iconbtn" type="button" data-menu="item" aria-haspopup="menu" aria-label="Options for ${esc(it.title)}">${ic("dots")}</button></div>
      <div class="fold"><div><div class="ops">${it.bullets.map((b) => `<div class="op" data-key="${esc(b.id)}"><button class="grip gp" type="button" aria-label="Move this point. Use the up and down arrow keys.">${ic("grip")}</button>
          <button class="ox" type="button" data-text title="Edit the wording">${bolded(b.text)}${b.edited ? ' <span class="chip">edited</span>' : ""}</button>
          <button class="iconbtn" type="button" data-menu="point" aria-haspopup="menu" aria-label="Options for this point">${ic("dots")}</button></div>`).join("")}</div>
        ${this.spare(it.id).some((o) => !o.same_as) ? `<button class="addrow" type="button" data-addpoint="${esc(it.id)}">${ic("plus")}Add a point</button>` : ""}</div></div></div>`;
  },
  section(id) { return ["experiences", "projects"].find((s) => this.draft.preview[s].some((i) => i.id === id)); },
  spare(id) { return (this.draft.options[this.section(id)]?.on_page.find((i) => i.id === id)?.spare || []).filter((o) => !o.blocked); },
  // what could still go on: printable, and not the same work as something already there
  addable(sec) { return (this.draft.options[sec]?.unused || []).filter((u) => !u.blocked && !u.overlaps.length); },
  status() {
    const d = this.draft;
    if (!$("#lines")) return;
    $("#lines").textContent = this.pending ? "Saving…" : `About ${Math.round(d.preview.lines_used)} of ${Math.round(d.preview.budget)} lines`;
    $("#undoAll").hidden = !d.changed;
    const b = $("#update");
    if (!b.dataset.busy) { b.disabled = !(d.unbuilt || this.note) || this.pending > 0; b.textContent = d.unbuilt || this.note ? "Update page" : "Page is up to date"; }
  },
  /** Send one change (null undoes them all). Changes run one after another, so you can keep going. */
  change(body, said) {
    const id = this.draft.id;
    this.pending++;
    this.status();
    this.queue = this.queue.then(async () => {
      try {
        const d = body ? await post(`/api/drafts/${id}/edit`, body) : await post(`/api/drafts/${id}/reset`);
        if (this.draft?.id === id) this.draft = d;
        if (said) say(said);
      } catch (e) { toast(e.message); }
      this.pending--;
      if (this.draft?.id === id && this.editing) (this.pending ? this.status() : this.drawOutline());
    });
    return this.queue;
  },
  editText(row) {
    const id = row.dataset.key, btn = $("[data-text]", row);
    const b = [...this.draft.preview.experiences, ...this.draft.preview.projects].flatMap((i) => i.bullets).find((x) => x.id === id);
    if (!b || $("textarea", row)) return;
    const ta = Object.assign(document.createElement("textarea"), { value: b.raw, maxLength: 400, rows: 1 });
    ta.setAttribute("aria-label", "Wording for this resume only");
    btn.hidden = true;
    btn.after(ta);
    ta.insertAdjacentHTML("afterend", '<small class="tip">Only this resume changes. Enter saves, Esc cancels.</small>');
    fitText(ta);
    ta.focus();
    let over = false;
    const close = (keep) => {
      if (over) return;
      over = true;
      const text = ta.value.trim();
      ta.nextElementSibling?.remove(); ta.remove(); btn.hidden = false;
      if (keep && text && text !== b.raw) { btn.innerHTML = bolded(text); this.change({ texts: { [id]: text } }, "Wording saved"); }
      else { this.drawOutline(); }
    };
    ta.addEventListener("input", () => fitText(ta));
    ta.addEventListener("blur", () => close(true));
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); close(true); } if (e.key === "Escape") { e.stopPropagation(); close(false); } });
  },
  itemMenu(btn, id) {
    const sec = this.section(id), title = (u) => ({ label: u.title, hint: u.org || plural(u.bullets, "point") });
    const cands = this.draft.options[sec].unused.filter((u) => !u.blocked && u.overlaps.every((o) => o === id));
    menu(btn, [{ label: "Remove from this resume", icon: "x", run: () => this.change({ items: [{ out: id, in: null }] }, "Removed") },
      ...(cands.length ? [{ title: "Replace with" }, { label: "Best fit for this job", icon: "mark", run: () => this.change({ items: [{ out: id, in: "any" }] }, "Replaced") },
        ...cands.map((u) => ({ ...title(u), run: () => this.change({ items: [{ out: id, in: u.id }] }, "Replaced") }))] : [])]);
  },
  pointMenu(btn, row) {
    const id = row.dataset.key, item = row.closest(".oi").dataset.key;
    const b = this.draft.preview[this.section(item)].flatMap((i) => i.bullets).find((x) => x.id === id);
    const swaps = this.spare(item).filter((o) => !o.same_as || o.same_as === id);
    menu(btn, [{ label: "Edit the wording", icon: "edit", run: () => this.editText(row) },
      ...(b.edited ? [{ label: "Go back to your saved wording", icon: "back", run: () => this.change({ texts: { [id]: null } }, "Wording restored") }] : []),
      { label: "Remove from this resume", icon: "x", run: () => this.change({ bullets: [{ out: id, in: null }] }, "Removed") },
      ...(swaps.length ? [{ title: "Use this instead" }, ...swaps.map((o) => ({ label: cut(o.text, 110), hint: o.same_as ? "Another wording of it" : "", run: () => this.change({ bullets: [{ out: id, in: o.id }] }, "Swapped") }))] : [])]);
  },
  async update() {
    const b = $("#update"), page = $("#page"), draft = this.draft;
    if (Work.busy || b.disabled) return;
    b.dataset.busy = "1"; b.disabled = true; b.innerHTML = '<span class="spin"></span>Updating…';
    page.classList.add("updating");
    Work.start(draft.company);
    try {
      await this.queue;
      const res = await Work.follow(await post(`/api/drafts/${draft.id}/build`));
      const [run, fresh] = await Promise.all([api(`/api/run/${encodeURIComponent(res.run_id)}`), api(`/api/drafts/${draft.id}`)]);
      Work.stop();
      await Resumes.load();
      if (this.draft?.id !== draft.id || !this.editing) return toast("Your updated resume is ready.", "Open", () => this.open(run.id));
      this.draft = fresh; this.note = "";
      const at = $(".stage").scrollTop, side = $("#insp").scrollTop;
      this.run = run; this.seen = null;
      await morph(() => { show("resume", { id: run.id, back: true }); this.draw(); $(".stage").scrollTop = at; $("#insp").scrollTop = side; });
      this.loadView();
      const lost = run.fit_changes?.dropped || [];
      toast(lost.length ? `Page updated. To fit one page, ${plural(lost.length, "point")} had to be left out.` : "Page updated.");
    } catch (e) { toast(e.code === "cancelled" ? "Update cancelled." : e.message); }
    finally {
      if (Work.busy) Work.stop();
      page.classList.remove("updating");
      if (b.isConnected) { delete b.dataset.busy; this.status(); }
    }
  },
};

$("#view-resume").addEventListener("click", (e) => {
  const t = e.target, row = t.closest(".op"), item = t.closest(".oi");
  const need = t.closest("[data-skill]");
  if (need) {
    const on = need.getAttribute("aria-pressed") !== "true";
    $$("[data-skill]").forEach((x) => x.removeAttribute("aria-pressed"));
    if (on) need.setAttribute("aria-pressed", "true");
    return Resume.focus(on ? need.dataset.skill : "", true);
  }
  if (t.closest("[data-edit]")) return Resume.openEditor();
  if (!Resume.draft || !Resume.editing) return;
  const m = t.closest("[data-menu]");
  if (m) return m.dataset.menu === "item" ? Resume.itemMenu(m, item.dataset.key) : Resume.pointMenu(m, row);
  if (t.closest("[data-text]")) return Resume.editText(row);
  if (t.closest("[data-open]")) {
    const id = item.dataset.key, on = !Resume.openItems.has(id);
    on ? Resume.openItems.add(id) : Resume.openItems.delete(id);
    item.classList.toggle("open", on);
    $("[data-open]", item).setAttribute("aria-expanded", on);
    return;
  }
  const add = t.closest("[data-add]"), point = t.closest("[data-addpoint]");
  if (add) {
    const sec = add.dataset.add;
    menu(add, [{ label: "Best fit for this job", icon: "mark", run: () => Resume.change({ add: [{ section: sec, in: "any" }] }, "Added") }, "-",
      ...Resume.addable(sec).map((u) => ({ label: u.title, hint: u.org || plural(u.bullets, "point"), run: () => Resume.change({ add: [{ section: sec, in: u.id }] }, "Added") }))], { align: "left" });
  }
  if (point) {
    const id = point.dataset.addpoint;
    menu(point, [{ label: "Best fit for this job", icon: "mark", run: () => Resume.change({ add_bullets: [{ item: id, in: "any" }] }, "Point added") }, "-",
      ...Resume.spare(id).filter((o) => !o.same_as).map((o) => ({ label: cut(o.text, 110), run: () => Resume.change({ add_bullets: [{ item: id, in: o.id }] }, "Point added") }))], { align: "left" });
  }
});
$("#view-resume").addEventListener("pointerover", (e) => { const s = e.target.closest("[data-skill]"); if (s && !$('[data-skill][aria-pressed="true"]')) Resume.focus(s.dataset.skill); });
$("#view-resume").addEventListener("pointerout", (e) => { if (e.target.closest("[data-skill]") && !$('[data-skill][aria-pressed="true"]')) Resume.focus(""); });
sortable($("#view-resume"), { item: ".oi", handle: ".gi", key: "data-key", say, done: (ids, box) => {
  const sec = box.dataset.sec, list = Resume.draft.preview[sec];
  Resume.draft.preview[sec] = ids.map((id) => list.find((i) => i.id === id));
  Resume.change({ order: { [sec]: ids } });
} });
sortable($("#view-resume"), { item: ".op", handle: ".gp", key: "data-key", say, done: (ids, box) => {
  const id = box.closest(".oi").dataset.key, it = Resume.draft.preview[Resume.section(id)].find((i) => i.id === id);
  it.bullets = ids.map((b) => it.bullets.find((x) => x.id === b));
  Resume.change({ bullet_order: { [id]: ids } });
} });

// ---------------------------------------------------------------- the list
const Resumes = {
  runs: [],
  async load() {
    try { this.runs = await api("/api/history?limit=500"); this.error = ""; } catch (e) { this.error = e.message; }
    Work.paint();
    if (route.view === "new") this.recent();
    return this.runs;
  },
  /** Newest first; versions of the same resume (you changed it and updated the page) are one group. */
  groups() {
    const by = new Map();
    for (const r of this.runs) { const k = r.draft_id || r.id; by.has(k) ? by.get(k).push(r) : by.set(k, [r]); }
    return [...by.values()];
  },
  recent() {
    const list = this.groups().slice(0, 4);
    $("#recentBox").hidden = !list.length;
    $("#recents").innerHTML = list.map(([r]) => `<a class="rc" href="#resume/${encodeURIComponent(r.id)}" data-run="${esc(r.id)}"><span class="tile"><span class="mini"><img src="${PAGE(r.id, 440)}" alt="" loading="lazy"></span></span>
      <b>${esc(r.company || "Resume")}</b><small>${esc(r.role)}</small></a>`).join("");
  },
  async open() { this.render(); await this.load(); if (route.view === "resumes") this.render(); },
  render() {
    const q = $("#histQ").value.trim().toLowerCase(), all = this.groups();
    const list = q ? all.filter(([r]) => `${r.company} ${r.role}`.toLowerCase().includes(q)) : all;
    const box = $("#hist");
    if (!list.length) {
      box.innerHTML = this.error ? `<p class="error pad">${esc(this.error)}</p>` : q ? `<div class="none"><h2>Nothing matches “${esc(q)}”</h2><button class="btn2" type="button" id="clearQ">Clear the search</button></div>`
        : `<div class="none"><h2>Your resumes will be listed here</h2><p class="hint">Make one on this page, or from a job posting in Chrome.</p><a class="btn" href="#new" data-view="new">Make a resume</a></div>`;
      return;
    }
    box.innerHTML = list.map((g) => {
      const r = g[0];
      return `<div class="rw" data-run="${esc(r.id)}"><span class="thumb"><img src="${PAGE(r.id, 440)}" alt="" loading="lazy" decoding="async"></span>${mono(r.company)}
        <div class="w"><a href="#resume/${encodeURIComponent(r.id)}">${esc(r.company || "Resume")}</a><span title="${esc(r.role)}">${esc(r.role)}</span></div>
        <span class="cov">${r.one_page === false ? '<span class="chip bad">Over one page</span>' : r.asked ? `<i style="--v:${(r.shown / r.asked) * 100}%"></i>${r.shown} of ${r.asked}` : ""}</span>
        <span class="dt" title="${esc(new Date(r.created).toLocaleString())}">${day(r.created)}${g.length > 1 ? `<small>${g.length} versions</small>` : ""}</span>
        <a class="iconbtn" href="${PDF(r.id)}?download=true" download="${esc(r.filename)}" aria-label="Download the ${esc(r.company)} PDF" title="Download">${ic("down")}</a>
        <button class="iconbtn" type="button" data-more aria-haspopup="menu" aria-label="Options for ${esc(r.company)}">${ic("dots")}</button></div>`;
    }).join("");
  },
};
$("#histQ").addEventListener("input", () => Resumes.render());
document.addEventListener("click", (e) => {
  if (e.target.id === "clearQ") { $("#histQ").value = ""; Resumes.render(); return $("#histQ").focus(); }
  const row = e.target.closest("#hist .rw, #recents .rc");
  if (!row || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.target.closest("[data-more]")) {
    const r = Resumes.runs.find((x) => x.id === row.dataset.run), g = Resumes.groups().find((x) => x[0].id === r.id);
    const tab = (url) => () => window.open(url, "_blank", "noopener");
    return menu(e.target.closest("[data-more]"), [{ label: "Open", icon: "doc", run: () => Resume.open(r.id) },
      { label: "Change it", icon: "edit", run: async () => { await Resume.open(r.id); Resume.openEditor(); } },
      ...(/^https?:\/\//.test(r.url || "") ? [{ label: "Go to the job posting", icon: "link", run: tab(r.url) }] : []),
      { label: "Edit in Overleaf", icon: "edit", run: tab(`/api/overleaf/${encodeURIComponent(r.id)}`) },
      ...(g.length > 1 ? [{ title: "Earlier versions" }, ...g.slice(1).map((x, i) => ({ label: `Version ${g.length - 1 - i}`, hint: `${day(x.created)}, ${clock(x.created)}`, run: () => Resume.open(x.id) }))] : [])]);
  }
  if (e.target.closest(".iconbtn") || getSelection().toString()) return;
  e.preventDefault();
  Resume.open(row.dataset.run, { from: $(".thumb, .mini", row) });
});

// ---------------------------------------------------------------- A/B: two versions, you pick
const REASONS = [["projects", "Projects"], ["bullets", "Points"], ["skills", "Skills line"], ["layout", "Layout"]];
const Compare = {
  a: null, b: null, picked: null,
  async make() {
    if (Work.busy) return toast("One resume is already being made.");
    $("#err").textContent = "";
    const body = formBody();
    if (body.jd.trim().length < 50) { $("#err").textContent = "Paste the whole job posting first, or use the example."; return; }
    Work.start(body.company);
    morph(() => { show("resume"); Resume.drawMaking(body); $("#insp h2, .insp h2").textContent = "Making two versions"; });
    const mine = () => route.view === "resume" && !route.id;
    try {
      const jobs = await post("/api/compare", body), at = { a: 0, b: 0 };
      const one = (k) => Work.follow(jobs[k], (j) => { at[k] = stepOf(j); if (mine()) Resume.tick(Math.min(at.a, at.b)); }).then((r) => api(`/api/run/${encodeURIComponent(r.run_id)}`));
      const [a, b] = await Promise.all([one("a"), one("b")]);
      Object.assign(this, { a, b, picked: null });
      Work.stop();
      await Resumes.load();
      if (mine()) this.draw(); else toast("Both versions are ready.", "Compare", () => { show("resume"); this.draw(); });
    } catch (e) { Work.stop(); if (mine()) show("new", { back: true }); formError(e); }
  },
  label(run) {
    if (run.variant === "matcher") return "Built-in matching";
    return ["offline", "local"].includes(run.mode) ? "Claude wasn't used (built-in matching instead)" : "Ranked by Claude";
  },
  draw() {
    const { a, b, picked } = this;
    const ids = (r) => (r.provenance || []).map((p) => p.bullet_id).sort().join(",");
    const same = ids(a) === ids(b) && JSON.stringify(a.selection?.skills) === JSON.stringify(b.selection?.skills);
    const side = (k, r) => `<div class="side${picked?.winner === k ? " won" : ""}"><div class="sideh"><h2>Version ${k.toUpperCase()}</h2>
        <small>${picked ? esc(this.label(r)) + ". " : ""}${plural(r.scorecard?.bullets ?? 0, "point")}, ${pct(r.scorecard?.supported_coverage)} of what you can show</small><button class="btn2 sm" type="button" data-details="${k}">Open</button></div>
      <button class="sheet" type="button" data-details="${k}" aria-label="Open version ${k.toUpperCase()}"><img src="${PAGE(r.id, 1600)}" alt="Version ${k.toUpperCase()}"></button></div>`;
    Resume.el.innerHTML = `<div class="rtop">${mono(a.company)}<div class="rt"><h1>Which version is better?</h1><small>${picked ? "Your pick is saved." : "One was ranked by Claude, one by the built-in matching. You'll see which after you pick."}</small></div>
        <span class="why" role="group" aria-label="What made the difference">${REASONS.map(([id, label]) => `<button type="button" data-why="${id}" aria-pressed="${!!picked?.reasons.includes(id)}" ${picked ? "disabled" : ""}>${label}</button>`).join("")}</span>
        <button class="btn" type="button" data-win="a" ${picked ? "disabled" : ""}>A is better</button><button class="btn" type="button" data-win="b" ${picked ? "disabled" : ""}>B is better</button></div>
      ${same ? '<p class="notice" style="margin:16px 28px 0">Both versions chose the same points and skills, so there\'s little to choose between.</p>' : ""}<div class="stage ab">${side("a", a)}${side("b", b)}</div>`;
    $$("[data-why]", Resume.el).forEach((x) => (x.onclick = () => x.setAttribute("aria-pressed", x.getAttribute("aria-pressed") !== "true")));
    $$("[data-win]", Resume.el).forEach((x) => (x.onclick = async () => {
      const reasons = $$('[data-why][aria-pressed="true"]', Resume.el).map((w) => w.dataset.why);
      try { await post("/api/picks", { run_a: a.id, run_b: b.id, winner: x.dataset.win, reasons }); this.picked = { winner: x.dataset.win, reasons }; this.draw(); }
      catch (e) { toast(e.message); }
    }));
    $$("[data-details]", Resume.el).forEach((x) => (x.onclick = async () => {
      await Resume.open(this[x.dataset.details].id);
      Resume.back = () => { show("resume"); this.draw(); };
    }));
  },
};
