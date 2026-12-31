// The Experience screen: everything you've done, on the left; the one you're editing, on the right.
// Changes save by themselves. Half-finished new entries wait until they have a name and a point.
"use strict";

const KINDS = { experiences: ["internship", "work", "research", "team", "leadership", "volunteer", "other"],
                projects: ["project", "school", "hackathon", "other"] };
const ROLE_NAMES = { swe: "software", backend: "backend", frontend: "frontend", fullstack: "full-stack", embedded: "embedded", ml: "machine learning",
                     data: "data", hardware: "hardware", robotics: "robotics", cloud: "cloud", devops: "infrastructure", mobile: "mobile", security: "security" };
const FILTERS = { pinned: ["Always included", (i) => i.pinned], hidden: ["Never included", (i) => i.hidden], short: ["Short last lines", (i) => i.bullets.some((b) => Bank.fit(b)?.short)] };

const Bank = {
  data: null, version: null, dirty: false, errors: [], lines: null, linesFor: {}, sel: null, filter: "", yaml: false, conflict: false,
  timer: null, lineTimer: null, saving: null, known: new Set(),

  // ---- loading and saving
  async load() {
    const r = await api("/api/bank.json"), at = this.sel && { sec: this.sel.sec, id: this.sel.obj?.id };
    this.data = r.bank;
    for (const s of ["experiences", "projects", "skills", "education"]) this.data[s] ||= [];
    (this.data.profile ||= {}).links ||= [];
    this.version = r.version;
    this.errors = r.errors || [];
    this.dirty = this.conflict = false;
    this.remember();
    if (at) this.sel = at.id ? this.find(at.id) : { sec: at.sec };
    return r;
  },
  remember() { this.known = new Set(this.items().flatMap((i) => [i.id, ...i.bullets.map((b) => b.id)])); },
  items() { return [...this.data.experiences, ...this.data.projects]; },
  find(id) { for (const sec of ["experiences", "projects"]) { const obj = this.data[sec].find((i) => i.id === id); if (obj) return { sec, obj }; } return null; },

  /** What gets saved, without entries you've only just started. `at` turns the server's paths back into the page's. */
  payload() {
    const d = this.data, at = {};
    const keep = (list, path, ok) => { at[path] = []; return list.filter((x, i) => ok(x) && at[path].push(i)); };
    const out = { ...d, profile: { ...d.profile } };
    for (const sec of ["experiences", "projects"]) {
      out[sec] = keep(d[sec], sec, (i) => this.known.has(i.id) || (i.title.trim() && i.bullets.some((b) => b.text.trim().length >= 3)))
        .map((i, k) => ({ ...i, bullets: keep(i.bullets, `${sec}.${k}.bullets`, (b) => this.known.has(b.id) || b.text.trim().length >= 3) }));
    }
    out.skills = keep(d.skills, "skills", (g) => g.category.trim() || g.items.length);
    out.education = keep(d.education, "education", (e) => e.school.trim() || e.degree?.trim());
    out.profile.links = keep(d.profile.links, "profile.links", (l) => l.label.trim() && l.url.trim().length > 8);
    const back = (path) => {
      const p = path.split(".");
      if (p[2] === "bullets" && p[3]) p[3] = at[`${p[0]}.${p[1]}.bullets`]?.[p[3]] ?? p[3];
      if (at[p[0]] && p[1]) p[1] = at[p[0]][p[1]] ?? p[1];
      if (p[1] === "links" && p[2]) p[2] = at["profile.links"][p[2]] ?? p[2];
      return p.join(".");
    };
    return { bank: out, back };
  },
  changed() {
    this.dirty = true;
    this.state();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 800);
  },
  /** Save now if there's anything waiting. */
  async flush() { clearTimeout(this.timer); if (this.dirty && !this.yaml) await this.save(); else if (this.saving) await this.saving; },
  save() { return (this.saving = (this.saving || Promise.resolve()).then(() => this.saveNow())); },
  async saveNow() {
    if (!this.dirty || this.conflict) return;
    const { bank, back } = this.payload();
    this.dirty = false;
    this.busy = true;
    this.state();
    try {
      const r = await api("/api/bank.json", { method: "PUT", body: JSON.stringify({ bank, version: this.version, autosave: true }) });
      this.version = r.version;
      this.errors = [];
      for (const i of [...bank.experiences, ...bank.projects]) { this.known.add(i.id); i.bullets.forEach((b) => this.known.add(b.id)); }
      if (Start.info?.sample) Start.load().then((i) => ($("#sampleBar").hidden = !i.sample)).catch(() => {});
      clearTimeout(this.lineTimer);
      this.lineTimer = setTimeout(() => this.loadLines(), 3000);      // measuring sets every point in the real design, so wait for a pause
    } catch (e) {
      this.dirty = true;
      this.conflict = e.status === 409;
      this.errors = (e.errors || []).map((x) => ({ path: back(x.path), message: this.friendlyError(x) }));
      if (!this.errors.length && !this.conflict) toast(e.message);
    } finally { this.busy = false; }
    this.showErrors();
    this.state();
  },
  friendlyError({ path, message }) {
    const p = path.split("."), last = p.at(-1);
    if (last === "text") return /600|most/.test(message) ? "That's too long for one point. Split it in two." : "Write something here, or delete this point.";
    if (last === "bullets" || p.length === 2 && /at least 1|bullet/i.test(message)) return "Add at least one point.";
    if (last === "title") return "Give this a title.";
    if (last === "category") return "Name this group, for example Languages.";
    if (p[0] === "skills" && last === "items") return "Add at least one skill.";
    return message;
  },
  state() {
    const s = $("#saveState");
    if (!s) return;
    const waiting = this.sel?.obj && !this.known.has(this.sel.obj.id);
    const [cls, html] = this.conflict ? ["bad", 'Changed somewhere else <button type="button" class="link" id="reloadBank">Load the latest</button>']
      : this.errors.length ? ["bad", "Not saved yet"] : this.busy ? ["", '<span class="spin"></span>Saving'] : waiting ? ["", "Saves once it has a title and a point"]
      : this.dirty ? ["", "Saving"] : ["ok", ic("check") + "Saved"];
    if (s.innerHTML !== html) { s.className = "state " + cls; s.innerHTML = html; }
  },

  // ---- how each point sits on the page
  async loadLines() {
    const text = Object.fromEntries(this.items().flatMap((i) => i.bullets.map((b) => [b.id, b.text])));
    try { this.lines = await api("/api/bank/lines"); this.linesFor = text; } catch { return; }
    $$("[data-fit]").forEach((el) => { const b = this.get(el.dataset.fit); if (b) el.innerHTML = this.fitHtml(b); });
    if (this.filter === "short") this.drawList();
  },
  fit(b) {
    const L = this.lines, len = plain(b.text).length;
    if (!L || len < 3) return null;
    const real = this.linesFor[b.id] === b.text ? L.bullets[b.id] : null, n = len / (L.chars_per_line || 113);
    const lines = real ? real.lines : Math.max(1, Math.ceil(n - 0.02)), last = real ? real.last_fill : n - (lines - 1);
    return { lines, guess: !real, short: lines > 1 && last < (L.min_last_line_fill ?? 0.6) };
  },
  fitHtml(b) {
    const f = this.fit(b);
    if (!f) return "";
    const n = ["", "One line", "Two lines", "Three lines"][f.lines] || `${f.lines} lines`;
    return `<span class="${f.short ? "warn" : ""}" title="About ${this.lines.chars_per_line} characters fit on one line">${f.guess ? "About " + n.toLowerCase() : n}${f.short ? ", short ending" : ""}</span>`;
  },

  // ---- the screen
  async open() {
    this.yaml = false;
    if (!this.data || !this.dirty) {
      try { await this.load(); } catch (e) { $("#editor").innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
    }
    this.sel ||= this.data.experiences[0] ? { sec: "experiences", obj: this.data.experiences[0] } : this.data.projects[0] ? { sec: "projects", obj: this.data.projects[0] } : { sec: "profile" };
    $("#view-experience").classList.remove("detail");
    this.drawList();
    this.drawEditor();
    if (!this.lines) this.loadLines();
  },
  row(sec, it) {
    const on = this.sel?.obj === it;
    return `<div class="ei${on ? " on" : ""}${it.hidden ? " off" : ""}" data-key="${esc(it.id)}"><button class="grip gl" type="button" aria-label="Move ${esc(it.title || "this")}. Use the up and down arrow keys.">${ic("grip")}</button>
      <button type="button" class="eb" data-pick="${esc(it.id)}" ${on ? 'aria-current="true"' : ""}><b>${esc(it.title || (sec === "projects" ? "New project" : "New experience"))}</b><small>${esc(it.org || it.stack || "")}</small></button><em title="${plural(it.bullets.length, "point")}">${it.bullets.length}</em></div>`;
  },
  drawList() {
    const q = $("#q").value.trim().toLowerCase(), f = FILTERS[this.filter];
    const hit = (i) => (!f || f[1](i)) && (!q || [i.title, i.org, i.stack, (i.tags || []).join(" "), ...i.bullets.map((b) => friendly(b.text).replace(/\*\*/g, ""))].join(" ").toLowerCase().includes(q));
    const narrowed = q || f, d = this.data;
    $("#filterBar").hidden = !f;
    if (f) $("#filterBar").innerHTML = `<span>${f[0]}</span><button type="button" class="link" id="clearFilter">Show all</button>`;
    const group = (sec, label) => { const list = d[sec].filter(hit); return list.length ? `<h2>${label} <em>${list.length}</em></h2><div class="elist${narrowed ? " fixed" : ""}" data-sec="${sec}">${list.map((i) => this.row(sec, i)).join("")}</div>` : ""; };
    const other = (sec, label, sub) => `<div class="ei${this.sel?.sec === sec && !this.sel.obj ? " on" : ""}"><button type="button" class="eb" data-pick=":${sec}" ${this.sel?.sec === sec && !this.sel.obj ? 'aria-current="true"' : ""}><b>${label}</b><small>${esc(sub)}</small></button></div>`;
    glide($("#itemList"), "data-key", () => {
      $("#itemList").innerHTML = (group("experiences", "Work and activities") + group("projects", "Projects") || `<p class="hint pad">${q ? `Nothing matches “${esc(q)}”.` : f ? "Nothing here." : "Nothing added yet."}</p>`) +
        (narrowed ? "" : `<h2>On every resume</h2>${other("profile", "Your details", `${d.profile.first_name || ""} ${d.profile.last_name || ""}`.trim() || "Name and contact")}${other("education", "Education", d.education.map((e) => e.school).filter(Boolean).join(", ") || "Add your school")}${other("skills", "Skills", d.skills.map((g) => g.category).filter(Boolean).join(", ") || "Add your skills")}`);
    });
  },
  pick(sec, obj, focus) {
    this.sel = { sec, obj };
    $("#view-experience").classList.add("detail");
    $$("#itemList .ei").forEach((el) => {
      const b = $("[data-pick]", el), on = obj ? b.dataset.pick === obj.id : b.dataset.pick === ":" + sec;
      el.classList.toggle("on", on);
      on ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current");
    });
    this.drawEditor();
    $("#editor").scrollTop = 0;
    animate($("#editor").firstElementChild, [{ opacity: 0 }, { opacity: 1 }], 160);
    if (focus) $(focus, $("#editor"))?.focus();
  },
  drawEditor() {
    const { sec, obj } = this.sel || {}, box = $("#editor");
    if (!sec) return;
    box.innerHTML = `<div class="edin">${obj ? this.itemHtml(sec, obj) : this["html_" + sec]()}</div>`;
    $$("textarea", box).forEach(fitText);
    this.showErrors();
    this.state();
  },
  top(title, sub, tools = "") {
    return `<div class="edh"><button class="iconbtn only-narrow" type="button" data-back aria-label="Back to the list">${ic("back")}</button><div><h2 id="edTitle">${title}</h2><small id="edSub">${sub}</small></div><span id="saveState" class="state" role="status"></span>${tools}</div>`;
  },
  subline(sec, it) { return esc([sec === "projects" ? it.stack : [it.org, it.location].filter(Boolean).join(", "), dates(it.dates)].filter(Boolean).join(". ")); },
  itemHtml(sec, it) {
    const base = `${sec}.${this.data[sec].indexOf(it)}`, fresh = !this.known.has(it.id);
    const same = (it.overlaps || []).map((id) => this.items().find((x) => x.id === id)?.title || id);
    const kinds = KINDS[sec].includes(it.kind) ? KINDS[sec] : [...KINDS[sec], it.kind].filter(Boolean);
    return this.top(esc(it.title || (sec === "projects" ? "New project" : "New experience")), this.subline(sec, it),
      `<button class="btn2 sm" type="button" id="details" aria-expanded="${fresh || this.detailsOpen}">Edit details</button><button class="iconbtn" type="button" id="itemMore" aria-haspopup="menu" aria-label="Options for this entry">${ic("dots")}</button>`) + `
      ${it.pinned ? '<p class="flag">On every resume, whatever the job.</p>' : it.hidden ? '<p class="flag">Never used on a resume.</p>' : ""}
      <div class="fold${fresh || this.detailsOpen ? " on" : ""}" id="detailBox"><div><div class="grid details">
        ${field(base + ".title", sec === "projects" ? "Project name" : "Your title", it.title, "w2")}
        ${sec === "experiences" ? field(base + ".org", "Company or group", it.org, "w2") : field(base + ".stack", "Built with", it.stack, "w2")}
        ${field(base + ".dates", "Dates", dates(it.dates), "w2")}${field(base + ".location", "Location", it.location)}
        <label>Kind<select data-path="${base}.kind">${kinds.map((k) => `<option value="${esc(k)}" ${k === it.kind ? "selected" : ""}>${esc(k[0].toUpperCase() + k.slice(1))}</option>`).join("")}</select></label>
        ${field(base + ".url", "Link", it.url, "w2")}
        <label class="w2">Topics that help matching<input data-path="${base}.tags" data-type="list" value="${esc((it.tags || []).join(", "))}" placeholder="Separate with commas"></label>
        <div class="w2 lab">Describes the same work as<button class="btn2 sm" type="button" id="sameWork" aria-haspopup="menu">${esc(same.length ? cut(same.join(", "), 40) : "Nothing else")}</button></div>
        <label class="w4">Private notes, never printed<textarea rows="2" data-path="${base}.notes">${esc(it.notes)}</textarea></label></div></div></div>
      <h3>What you did</h3>
      <div class="pts" data-base="${base}">${it.bullets.map((b, j) => this.pointHtml(base, b, j)).join("")}</div>
      <button class="addrow" type="button" id="addPoint">${ic("plus")}Add a point</button>
      ${this.usedHtml(it)}`;
  },
  pointHtml(base, b, j) {
    const bp = `${base}.bullets.${j}`, text = this.data.settings?.latex_bullets ? friendly(b.text) : b.text;
    const flags = [b.lead && "Opening point", b.pinned && "Always used", b.hidden && "Never used", b.alt_of && "Another wording"].filter(Boolean);
    return `<div class="pt${b.hidden ? " off" : ""}${b.alt_of ? " alt" : ""}" data-key="${esc(b.id)}"><button class="grip gb" type="button" aria-label="Move point ${j + 1}. Use the up and down arrow keys.">${ic("grip")}</button>
      <div class="pw"><p aria-hidden="true">${onPaper(text) || '<span class="ph">What did you do, how, and what changed because of it?</span>'}</p><textarea rows="1" data-path="${bp}.text" aria-label="Point ${j + 1}" spellcheck="true" maxlength="900">${esc(text)}</textarea></div>
      <button class="iconbtn" type="button" data-point="${j}" aria-haspopup="menu" aria-label="Options for point ${j + 1}">${ic("dots")}</button>
      <div class="pm"><span data-fit="${bp}">${this.fitHtml(b)}</span>${flags.map((x) => `<span class="chip">${x}</span>`).join("")}<span class="nud" data-nud>${esc(Setup.nudge(text))}</span></div></div>`;
  },
  usedHtml(it) {
    const all = Resumes.groups().map((g) => g[0]).filter((r) => r.items?.length), on = all.filter((r) => r.items.includes(it.id));
    if (!all.length || !this.known.has(it.id)) return "";
    const by = {};
    on.forEach((r) => (r.roles || []).slice(0, 1).forEach((x) => (by[x] = (by[x] || 0) + 1)));
    const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => ROLE_NAMES[k] || k);
    return `<div class="used"><b>${on.length ? `Used in ${on.length} of your ${plural(all.length, "resume")}` : `Not used in your ${plural(all.length, "resume")} yet`}</b>${on.length && top.length ? `<span>Most often for ${top.join(" and ")} roles.</span>` : ""}</div>`;
  },
  html_profile() {
    const p = this.data.profile;
    return this.top("Your details", "Printed at the top of every resume") + `<div class="stack" style="margin-top:26px"><div class="grid">
        ${field("profile.first_name", "First name", p.first_name, "w2")}${field("profile.last_name", "Last name", p.last_name, "w2")}${field("profile.email", "Email", p.email, "w2")}${field("profile.phone", "Phone", p.phone, "w2")}</div>
      <h3>Links</h3><div class="links">${p.links.map((l, i) => `<div class="lrow">${field(`profile.links.${i}.label`, "Text on the page", l.label)}${field(`profile.links.${i}.url`, "Web address", l.url)}<button class="iconbtn" data-del="profile.links.${i}" type="button" aria-label="Remove this link">${ic("x")}</button></div>`).join("")}</div>
      <button class="addrow" data-add="links" type="button">${ic("plus")}Add a link</button></div>`;
  },
  html_education() {
    return this.top("Education", "Printed on every resume") + `<div class="stack" style="margin-top:26px">${this.data.education.map((e, i) => `<div class="box"><div class="grid">
        ${field(`education.${i}.school`, "School", e.school, "w2")}${field(`education.${i}.location`, "Location", e.location, "w2")}${field(`education.${i}.degree`, "Degree", e.degree, "w2")}${field(`education.${i}.dates`, "Dates", dates(e.dates), "w2")}
        <label class="w4">Extra lines, one per row (grades, awards, courses)<textarea rows="2" data-path="education.${i}.bullets" data-type="lines">${esc((e.bullets || []).map(friendly).join("\n"))}</textarea></label></div>
        <button class="link" data-del="education.${i}" type="button">Remove this school</button></div>`).join("")}
      <button class="addrow" data-add="education" type="button">${ic("plus")}Add a school</button></div>`;
  },
  html_skills() {
    return this.top("Skills", "The ones a job asks for go first. Only skills listed here can appear on your skills line.") + `<div class="stack links" style="margin-top:26px">${this.data.skills.map((g, i) => `<div class="lrow skill">${field(`skills.${i}.category`, "Group", g.category)}
        <label>Skills, separated by commas<textarea rows="1" data-path="skills.${i}.items" data-type="list">${esc((g.items || []).join(", "))}</textarea></label><button class="iconbtn" data-del="skills.${i}" type="button" aria-label="Remove this group">${ic("x")}</button></div>`).join("")}
      <button class="addrow" data-add="skills" type="button">${ic("plus")}Add a group</button></div>`;
  },
  showErrors() {
    $$("#editor .invalid").forEach((el) => el.classList.remove("invalid"));
    $$("#editor .errmsg").forEach((el) => el.remove());
    const lost = [];
    for (const e of this.errors) {
      const el = this.fieldFor(e.path);
      if (!el) { lost.push(e); continue; }
      const row = el.closest(".pt") || el;
      row.classList.add("invalid");
      row.insertAdjacentHTML(row === el ? "afterend" : "beforeend", `<div class="errmsg">${esc(e.message)}</div>`);
    }
    if (lost.length && $("#editor .edh")) $("#editor .edh").insertAdjacentHTML("afterend", `<div class="errmsg notice" role="alert">${lost.slice(0, 6).map((e) => `<button type="button" class="link" data-err="${esc(e.path)}">${esc(this.describe(e.path))}</button>: ${esc(e.message)}`).join("<br>")}</div>`);
  },
  fieldFor(path) {
    for (let p = path; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : "") { const el = $(`#editor [data-path="${CSS.escape(p)}"]`); if (el) return el; }
    return null;
  },
  describe(path) {
    const [sec, i, , j] = path.split("."), it = this.data?.[sec]?.[+i];
    return (it?.title || it?.school || it?.category || { profile: "Your details", settings: "Settings" }[sec] || "Your experience") + (j !== undefined && path.includes("bullets") ? `, point ${+j + 1}` : "");
  },

  // ---- edits
  get(path) { return path.split(".").reduce((o, k) => (o == null ? o : o[k]), this.data); },
  uniqueId(base) {
    const all = new Set([...this.known, ...this.items().flatMap((i) => [i.id, ...i.bullets.map((b) => b.id)])]);
    const slug = (base || "item").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "item";
    for (let n = 1; ; n++) { const id = n === 1 ? slug : `${slug}-${n}`; if (!all.has(id)) return id; }
  },
  newItem(sec, title = "") {
    const id = this.uniqueId(title || (sec === "projects" ? "project" : "experience"));
    return { id, title, kind: sec === "projects" ? "project" : "work", org: "", location: "", dates: "", stack: "", url: "", bullets: [] };
  },
  newPoint(it, text = "") { return { id: this.uniqueId(`${it.id.slice(0, 24)}-${it.bullets.length + 1}`), text }; },
  add(sec) {
    const it = this.newItem(sec);
    it.bullets.push(this.newPoint(it));
    this.data[sec].unshift(it);
    $("#q").value = ""; this.filter = "";
    this.sel = { sec, obj: it };
    this.drawList();
    this.pick(sec, it, "[data-path$='.title']");
  },
  addPoint(at) {
    const it = this.sel.obj, p = this.newPoint(it);
    it.bullets.splice(at, 0, p);
    this.redrawPoints();
    $(`.pt[data-key="${CSS.escape(p.id)}"] textarea`)?.focus();
  },
  redrawPoints() {
    const { sec, obj } = this.sel, base = `${sec}.${this.data[sec].indexOf(obj)}`, box = $("#editor .pts");
    glide(box, "data-key", () => { box.innerHTML = obj.bullets.map((b, j) => this.pointHtml(base, b, j)).join(""); $$("textarea", box).forEach(fitText); });
    const n = $(`#itemList [data-key="${CSS.escape(obj.id)}"] em`);
    if (n) n.textContent = obj.bullets.length;
    this.showErrors();
  },
  /** Take something out, with a chance to put it back. */
  remove(list, i, said, redraw) {
    const [gone] = list.splice(i, 1);
    redraw();
    this.changed();
    toast(said, "Undo", () => { list.splice(Math.min(i, list.length), 0, gone); this.changed(); redraw(gone); });
    return gone;
  },
  removePoint(j) {
    const it = this.sel.obj, b = it.bullets[j];
    if (!b.text.trim() && !this.known.has(b.id)) { it.bullets.splice(j, 1); return this.redrawPoints(); }
    this.remove(it.bullets, j, "Point deleted.", () => { if (this.sel.obj === it && route.view === "experience") this.redrawPoints(); });
  },
  removeItem() {
    const { sec, obj } = this.sel, list = this.data[sec], i = list.indexOf(obj);
    this.remove(list, i, `“${cut(obj.title || "Untitled", 40)}” deleted.`, (back) => {
      const next = back || list[Math.min(i, list.length - 1)] || this.items()[0];
      this.sel = next ? this.find(next.id) : { sec: "profile" };
      if (route.view !== "experience") return;
      this.drawList(); this.drawEditor();
    });
  },
  toggle(obj, key) {
    obj[key] ? delete obj[key] : (obj[key] = true);
    if (obj[key] && key === "pinned") delete obj.hidden;
    if (obj[key] && key === "hidden") delete obj.pinned;
    this.changed();
  },
  itemMenu(btn) {
    const { sec, obj: it } = this.sel, flip = (k) => () => { this.toggle(it, k); this.drawList(); this.drawEditor(); };
    menu(btn, [{ label: "Always include", hint: "On every resume", checked: it.pinned, run: flip("pinned") }, { label: "Never include", hint: "Keep it here, but don't use it", checked: it.hidden, run: flip("hidden") }, "-",
      { label: "Duplicate", icon: "plus", run: () => this.duplicate() }, { label: `Delete this ${sec === "projects" ? "project" : "experience"}`, icon: "x", danger: true, run: () => this.removeItem() }]);
  },
  duplicate() {
    const { sec, obj } = this.sel, copy = structuredClone(obj), map = {};
    copy.title += " (copy)";
    copy.id = this.uniqueId(copy.id + "-copy");
    this.data[sec].splice(this.data[sec].indexOf(obj) + 1, 0, copy);
    copy.bullets.forEach((b) => { const n = this.uniqueId(b.id + "-copy"); map[b.id] = n; b.id = n; });
    copy.bullets.forEach((b) => { if (b.alt_of) b.alt_of = map[b.alt_of]; });
    this.sel = { sec, obj: copy };
    this.changed(); this.drawList(); this.drawEditor();
  },
  pointMenu(btn, j) {
    const it = this.sel.obj, b = it.bullets[j], flip = (k) => () => { this.toggle(b, k); this.redrawPoints(); };
    const rest = it.bullets.filter((x) => x !== b && !x.alt_of && x.text.trim());
    menu(btn, [{ label: "Opening point", hint: "Shown first, whenever this is on the page", checked: b.lead, run: () => { it.bullets.forEach((x) => x !== b && delete x.lead); flip("lead")(); } },
      { label: "Always use", checked: b.pinned, run: flip("pinned") }, { label: "Never use", checked: b.hidden, run: flip("hidden") }, "-",
      { label: "Skills it shows", hint: (b.skills || []).join(", ") || "Found automatically in the text", icon: "tune", run: () => this.skillsDialog(b) },
      ...(rest.length ? [{ label: b.alt_of ? "Not another wording any more" : "This is another wording of…", icon: "link", run: () => {
        if (b.alt_of) { delete b.alt_of; this.redrawPoints(); return this.changed(); }
        menu(btn, [{ title: "Only one of the two is ever used" }, ...rest.map((x) => ({ label: cut(friendly(x.text).replace(/\*\*/g, ""), 110), run: () => { b.alt_of = x.id; this.redrawPoints(); this.changed(); } }))]);
      } }] : []), "-", { label: "Delete this point", icon: "x", danger: true, run: () => this.removePoint(j) }]);
  },
  skillsDialog(b) {
    const d = dialog(`<div class="dh"><div><h2>Skills this point shows</h2><small>Skills named in the text are found automatically. Add only ones it shows without naming.</small></div></div>
      <label>Skills, separated by commas<input id="ptSkills" value="${esc((b.skills || []).join(", "))}"></label><div class="actions" style="margin-top:18px"><button class="btn" type="button" id="ptSave">Save</button><button class="btn2" type="button" data-close>Cancel</button></div>`);
    const save = () => { b.skills = $("#ptSkills").value.split(",").map((s) => s.trim()).filter(Boolean); if (!b.skills.length) delete b.skills; d.close(); this.changed(); };
    $("#ptSave").onclick = save;
    $("#ptSkills").onkeydown = (e) => { if (e.key === "Enter") save(); };
    $("#ptSkills").focus();
  },

  // ---- the text file
  async editFile() {
    await this.flush();
    this.yaml = true;
    $("#view-experience").classList.add("detail");
    $("#editor").innerHTML = `<div class="edin">${this.top("Your experience as a text file", "For quick bulk changes. Saving checks it first.", '<button class="btn2 sm" type="button" id="closeYaml">Close</button><button class="btn sm" type="button" id="saveBank">Save</button>')}
      <div id="yamlErr"></div><textarea id="yaml" spellcheck="false" aria-label="Your experience as a text file"></textarea></div>`;
    $("#saveState").textContent = "";
    $("#yaml").value = await api("/api/bank");
    const version = this.version;
    $("#yaml").oninput = () => { this.dirty = true; $("#saveState").textContent = "Not saved yet"; };
    $("#yaml").onkeydown = (e) => { if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); document.execCommand("insertText", false, "  "); } };
    $("#closeYaml").onclick = (e) => { if (this.dirty && !confirmInline(e.target, "Closing discards your changes")) return; this.dirty = false; this.open(); };
    $("#saveBank").onclick = async () => {
      try { await api("/api/bank", { method: "PUT", body: JSON.stringify({ yaml: $("#yaml").value, version }) }); this.dirty = false; this.lines = null; await this.open(); toast("Saved."); }
      catch (e) { $("#yamlErr").innerHTML = `<div class="notice errmsg" role="alert">${esc(e.message)}${e.errors.slice(0, 8).map((x) => `<br>${esc(x.path)}: ${esc(x.message)}`).join("")}</div>`; }
    };
  },
};

function field(path, label, value, cls = "") { return `<label class="${cls}">${esc(label)}<input data-path="${path}" value="${esc(value ?? "")}"></label>`; }

// ---------------------------------------------------------------- the editor's events
$("#editor").addEventListener("input", (e) => {
  const el = e.target, path = el.dataset.path;
  if (!path || Bank.yaml) return;
  const t = el.dataset.type, at = path.lastIndexOf("."), key = path.slice(at + 1), obj = Bank.get(path.slice(0, at)), isPoint = key === "text";
  let v = el.value;
  if (isPoint && v.includes("\n")) { v = v.replace(/\s*\n\s*/g, " "); el.value = v; }
  if (t === "list") v = v.split(",").map((s) => s.trim()).filter(Boolean);
  else if (t === "lines") v = v.split("\n").map((x) => unfriendly(x.trim())).filter(Boolean);
  else if (isPoint && Bank.data.settings?.latex_bullets) v = unfriendly(v);
  obj[key] = v;
  if (el.tagName === "TEXTAREA") fitText(el);
  if (isPoint) {
    const row = el.closest(".pt");
    $("p", row).innerHTML = onPaper(el.value) || '<span class="ph">What did you do, how, and what changed because of it?</span>';
    $("[data-fit]", row).innerHTML = Bank.fitHtml(obj);
    $("[data-nud]", row).textContent = Setup.nudge(el.value);
  } else if (Bank.sel.obj) {
    const it = Bank.sel.obj, row = $(`#itemList [data-key="${CSS.escape(it.id)}"]`);
    $("#edTitle").textContent = it.title || "Untitled";
    $("#edSub").innerHTML = Bank.subline(Bank.sel.sec, it);
    if (row) { $("b", row).textContent = it.title || "Untitled"; $("small", row).textContent = it.org || it.stack || ""; }
  }
  const bad = el.closest(".invalid");
  if (bad) { bad.classList.remove("invalid"); (bad === el ? bad.nextElementSibling : $(".errmsg", bad))?.remove(); }
  Bank.changed();
});
$("#editor").addEventListener("keydown", (e) => {
  const row = e.target.closest(".pt");
  if (!row || e.target.tagName !== "TEXTAREA" || e.isComposing) return;
  const list = Bank.sel.obj.bullets, j = list.findIndex((b) => b.id === row.dataset.key);
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (e.target.value.trim()) Bank.addPoint(j + 1); }
  if (e.key === "Backspace" && !e.target.value && list.length > 1) {
    e.preventDefault();
    Bank.removePoint(j);
    const prev = $$("#editor .pt textarea")[Math.max(0, j - 1)];
    prev?.focus(); prev?.setSelectionRange(prev.value.length, prev.value.length);
  }
});
$("#editor").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || Bank.yaml) return;
  const D = Bank.data, it = Bank.sel?.obj;
  if ("back" in b.dataset) return $("#view-experience").classList.remove("detail");
  if (b.id === "details") { const on = $("#detailBox").classList.toggle("on"); Bank.detailsOpen = on; b.setAttribute("aria-expanded", on); if (on) $$("#detailBox textarea").forEach(fitText); return; }
  if (b.id === "itemMore") return Bank.itemMenu(b);
  if (b.id === "addPoint") return Bank.addPoint(it.bullets.length);
  if (b.id === "reloadBank") { Bank.dirty = false; Bank.conflict = false; Bank.errors = []; return Bank.open(); }
  if (b.id === "sameWork") {
    const others = Bank.items().filter((x) => x !== it && x.title), has = new Set(it.overlaps || []);
    return menu(b, [{ title: "Only one of them goes on a resume" }, ...others.map((o) => ({ label: o.title, hint: o.org || "", checked: has.has(o.id), run: () => { has.has(o.id) ? has.delete(o.id) : has.add(o.id); it.overlaps = [...has]; Bank.detailsOpen = true; Bank.drawEditor(); Bank.changed(); } }))], { align: "left" });
  }
  if (b.dataset.point) return Bank.pointMenu(b, +b.dataset.point);
  if (b.dataset.err) { const [sec, i] = b.dataset.err.split("."), obj = D[sec]?.[+i]; Bank.pick(sec, obj?.bullets && obj.id ? obj : undefined); return Bank.fieldFor(b.dataset.err)?.focus(); }
  if (b.dataset.add) {
    const what = b.dataset.add;
    if (what === "skills") D.skills.push({ category: "", items: [] });
    if (what === "education") D.education.push({ school: "", degree: "", location: "", dates: "", bullets: [] });
    if (what === "links") D.profile.links.push({ label: "", url: "https://", icon: "faGlobe" });
    Bank.drawEditor();
    const path = { skills: `skills.${D.skills.length - 1}.category`, education: `education.${D.education.length - 1}.school`, links: `profile.links.${D.profile.links.length - 1}.label` }[what];
    return Bank.fieldFor(path)?.focus();
  }
  if (b.dataset.del) {
    const keys = b.dataset.del.split("."), i = +keys.pop(), list = Bank.get(keys.join(".")), sec = Bank.sel.sec;
    Bank.remove(list, i, { skills: "Group removed.", education: "School removed." }[sec] || "Link removed.", () => { if (Bank.sel.sec === sec && route.view === "experience") Bank.drawEditor(); });
  }
});
sortable($("#editor"), { item: ".pt", handle: ".gb", key: "data-key", say, done: (ids) => {
  const it = Bank.sel.obj;
  it.bullets = ids.map((id) => it.bullets.find((b) => b.id === id));
  const { sec } = Bank.sel, base = `${sec}.${Bank.data[sec].indexOf(it)}`;
  $("#editor .pts").innerHTML = it.bullets.map((b, j) => Bank.pointHtml(base, b, j)).join("");      // paths follow the new order
  $$("#editor .pts textarea").forEach(fitText);
  Bank.changed();
} });
sortable($("#itemList"), { item: ".ei", handle: ".gl", key: "data-key", say, ready: () => !$("#q").value.trim() && !Bank.filter, done: (ids, box) => {
  const list = Bank.data[box.dataset.sec];
  Bank.data[box.dataset.sec] = ids.map((id) => list.find((i) => i.id === id));
  if (Bank.sel?.obj) Bank.drawEditor();
  Bank.changed();
} });

$("#itemList").addEventListener("click", (e) => {
  const id = e.target.closest("[data-pick]")?.dataset.pick;
  if (!id) return;
  if (id[0] === ":") return Bank.pick(id.slice(1));
  const f = Bank.find(id);
  if (f) Bank.pick(f.sec, f.obj);
});
$("#q").addEventListener("input", () => Bank.drawList());
$("#filterBar").addEventListener("click", (e) => { if (e.target.id === "clearFilter") { Bank.filter = ""; Bank.drawList(); $("#q").focus(); } });
document.addEventListener("keydown", (e) => { if (e.key === "s" && (e.metaKey || e.ctrlKey) && route.view === "experience") { e.preventDefault(); Bank.yaml ? $("#saveBank").click() : Bank.flush(); } });
document.addEventListener("visibilitychange", () => { if (document.hidden && Bank.dirty) Bank.flush(); });

$("#bankAdd").addEventListener("click", (e) => menu(e.currentTarget, [{ label: "Experience", hint: "A job, internship, club or research", icon: "case", run: () => Bank.add("experiences") }, { label: "Project", icon: "doc", run: () => Bank.add("projects") }, "-",
  { label: "From a resume PDF", hint: "Pick which points to bring in", icon: "up", run: () => $("#importPdf").click() }]));
$("#bankMore").addEventListener("click", (e) => menu(e.currentTarget, [{ title: "Show only" }, ...Object.entries(FILTERS).map(([k, [label]]) => ({ label, checked: Bank.filter === k, run: () => { Bank.filter = Bank.filter === k ? "" : k; Bank.drawList(); } })), "-",
  { label: "Download a backup", icon: "down", run: exportBank }, { label: "Restore from a backup", icon: "up", run: () => $("#importJson").click() }, { label: "Edit as a text file", icon: "edit", run: () => Bank.editFile() }]));

// ---------------------------------------------------------------- backup, and points from a PDF
async function exportBank() {
  await Bank.flush();
  const text = await api("/api/bank/export");
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([typeof text === "string" ? text : JSON.stringify(text, null, 2)], { type: "application/json" })), download: "resumax-experience.json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("#importJson").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  let r;
  try { r = await post("/api/bank/import", { text: await f.text() }); } catch (x) { return toast(x.message); }
  if (!r.ok) return toast("That file isn't a Resumax backup.");
  const all = r.bank.experiences.concat(r.bank.projects);
  const d = dialog(`<h2>Replace everything with this backup?</h2><p class="hint">${esc(f.name)} has ${plural(all.length, "entry").replace(/entrys$/, "entries")} and ${plural(all.reduce((s, i) => s + i.bullets.length, 0), "point")}. What you have now is kept in a backup file next to your data.</p>
    <div class="actions" style="margin-top:20px"><button class="btn" type="button" id="impYes">Replace</button><button class="btn2" type="button" data-close>Cancel</button></div>`);
  $("#impYes").onclick = async () => {
    try { await Bank.flush(); await api("/api/bank.json", { method: "PUT", body: JSON.stringify({ bank: r.bank, version: Bank.version }) }); d.close(); Bank.dirty = false; Bank.sel = Bank.lines = null; await Bank.open(); toast("Backup restored."); }
    catch (x) { d.close(); toast(x.message); }
  };
});
const readFile = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
$("#importPdf").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (f.size > 10e6) return toast("That PDF is over 10 MB. Save a smaller copy and try again.");
  dialog(`<p><span class="spin"></span> Reading ${esc(f.name)}</p>`);
  try { showDrafts(await post("/api/parse-resume", { pdf_base64: await readFile(f) }), f.name); }
  catch (x) { $("#dialog").close(); toast(x.message); }
});

const norm = (s) => plain(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function showDrafts(r, name) {
  const existing = Bank.items(), had = new Set(existing.flatMap((i) => i.bullets.map((b) => norm(b.text))));
  const drafts = r.drafts.map((d) => ({ ...d, match: existing.find((x) => norm(x.title) === norm(d.title) && (!d.org || norm(x.org || "") === norm(d.org))), bullets: d.bullets.map((t) => ({ t, dupe: had.has(norm(t)) })) }));
  const d = dialog(`<div class="dh"><div><h2>Pick what to add</h2><small>From ${esc(name)}. Points you already have are unticked.</small></div><button class="iconbtn" type="button" data-close aria-label="Close">${ic("x")}</button></div>
    <div class="drafts">${drafts.map((x, i) => `<div class="box"><b>${esc(plain(x.title))}</b> <span class="hint">${esc(plain([x.org || x.stack, x.dates].filter(Boolean).join(", ")))}</span> <span class="chip">${x.match ? "adds to what you have" : x.section === "projects" ? "new project" : "new experience"}</span>
      ${x.bullets.map((b, j) => `<label class="inline"><input type="checkbox" data-d="${i}" data-b="${j}" ${b.dupe ? "" : "checked"}><span>${esc(plain(b.t))}${b.dupe ? ' <span class="chip">already added</span>' : ""}</span></label>`).join("")}</div>`).join("") || '<p class="hint">No experience or projects could be read from this PDF.</p>'}</div>
    <div class="actions" style="margin-top:18px"><button class="btn" type="button" id="addDrafts" ${drafts.length ? "" : "disabled"}>Add ticked points</button><button class="btn2" type="button" data-close>Cancel</button></div>`, "wide");
  $("#addDrafts").onclick = () => {
    let added = 0, last = null;
    drafts.forEach((x, i) => {
      const picked = $$(`input[data-d="${i}"]:checked`, d).map((c) => x.bullets[+c.dataset.b].t);
      if (!picked.length) return;
      let it = x.match;
      if (!it) {
        it = { ...Bank.newItem(x.section, plain(x.title)), org: x.org || "", location: x.location || "", dates: x.dates || "", stack: x.stack || "" };
        if (x.section !== "projects") it.kind = /intern|co-?op/i.test(x.title) ? "internship" : "work";
        Bank.data[x.section].push(it);
      }
      for (const t of picked) { it.bullets.push(Bank.newPoint(it, t)); added++; }
      last = { sec: x.section, obj: it };
    });
    d.close();
    if (!added) return;
    if (!Bank.data.settings?.latex_bullets) Bank.data.settings = { ...(Bank.data.settings || {}), latex_bullets: true };
    Bank.sel = last;
    Bank.drawList(); Bank.drawEditor(); Bank.changed();
    toast(`Added ${plural(added, "point")}.`);
  };
}
