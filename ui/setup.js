// First-time setup: walks a new user from an empty copy to a working one.
"use strict";

// where the words this made-up job asks for are on the sample page (left, top, width, height in %)
const SAMPLE_MARKS = [[34.56,23.72,6.25,1.36],[72.0,25.34,10.01,1.36],[48.43,25.34,4.8,1.36],[58.67,26.96,6.01,1.36],[81.9,26.96,4.42,1.36],[33.12,30.19,5.09,1.36],[40.84,45.85,5.78,1.36],[32.91,66.28,8.36,1.36],[48.63,66.28,5.15,1.36],[65.39,69.51,10.01,1.36],[37.93,73.51,3.3,1.36],[17.02,79.13,4.97,1.36],[17.22,86.36,4.97,1.36]];

const Setup = {
  KEY: "resumax-setup",
  STEPS: [["start", "Start"], ["you", "About you"], ["work", "Experience"], ["school", "Education and skills"], ["ranking", "Ranking"], ["chrome", "Chrome"]],
  step: "start", only: false, timer: null, note: "",
  s: null,

  blank() {
    return { reached: 0, profile: { first: "", last: "", email: "", phone: "", location: "", links: "" }, items: [], education: [], skills: [] };
  },
  restore() {
    try { this.s = JSON.parse(localStorage.getItem(this.KEY)) || this.blank(); } catch { this.s = this.blank(); }
  },
  keep() { try { localStorage.setItem(this.KEY, JSON.stringify(this.s)); } catch { /* private window: just not remembered */ } },
  forget() { try { localStorage.removeItem(this.KEY); } catch { /* nothing to do */ } },

  // ---- moving around
  async open(step) {
    if (!Start.info) await Start.load().catch(() => {});
    if (!this.s) this.restore();
    this.only = step === "chrome" && !!Start.info?.bank;     // reached from the app: just this one step
    document.body.classList.add("setup");
    $$(".view").forEach((v) => (v.hidden = true));
    $("#setup").hidden = false;
    document.querySelector(".menu")?.close();
    // carry on where you left off
    if (step === "start" && this.s.reached > 0 && !Start.info?.bank) step = this.STEPS[Math.min(this.s.reached, 4)][0];
    this.go(step);
  },
  go(step) {
    clearInterval(this.timer);
    this.step = step;
    const at = this.STEPS.findIndex(([id]) => id === step);
    if (!this.only) { this.s.reached = Math.max(this.s.reached, Math.min(at, 4)); this.keep(); }
    this.render();
    $("#main").scrollTop = 0;
    animate($("#setup").firstElementChild, [{ opacity: 0 }, { opacity: 1 }], 180);
    $("#setup h1")?.focus({ preventScroll: true });
  },
  leave() { clearInterval(this.timer); show("new"); },

  render() {
    const at = this.STEPS.findIndex(([id]) => id === this.step);
    const saved = !!Start.info?.bank && !Start.info?.sample;
    $("#stepsNav").hidden = this.only || this.step === "start";
    $("#setup").className = this.step === "start" ? "welcome" : "";
    $("#stepsNav").innerHTML = this.STEPS.slice(1).map(([id, name], i) => {
      const n = i + 1, can = n <= this.s.reached && !(saved && n < 5) && !(at === 5 && n < 5);
      return `<li class="${n < at ? "done" : ""}" ${n === at ? 'aria-current="step"' : ""}><button type="button" data-go="${id}" ${can && n !== at ? "" : "disabled"}>${name}</button></li>`;
    }).join("");
    const left = this["view_" + this.step]();
    if (this.step === "start") { $("#setup").innerHTML = `<div class="hero"><div class="copy">${left}</div>${this.samplePicture()}</div>`; $("#setup h1").tabIndex = -1; return; }
    const page = this.step === "chrome" ? this.chromePicture() : `<div class="sheet" id="sheet" aria-hidden="true"></div><p class="sheet-note">${this.sheetNote()}</p>`;
    $("#setup").innerHTML = `<div class="setup-grid"><div>${left}</div><div class="sheet-wrap">${page}</div></div>`;
    $("#setup h1").tabIndex = -1;
    if (this.step !== "chrome") this.drawSheet();
    if (this.step === "chrome") this.watchChrome();
  },
  sheetNote() {
    const n = this.s.items.reduce((t, i) => t + i.points.filter(Boolean).length, 0);
    return n > 26 ? `${n} points so far. Each resume uses only the ones that fit the job.` : "Your information, taking shape. Each resume will use only what fits the job.";
  },
  foot(next, { back = true } = {}) {
    const at = this.STEPS.findIndex(([id]) => id === this.step);
    return `<p class="error" id="setupErr" role="alert" style="margin-top:18px"></p><div class="setup-foot"><button class="btn" type="button" data-next>${next}</button>
      ${back ? `<button class="btn2" type="button" data-go="${this.STEPS[at - 1][0]}">Back</button>` : ""}</div>`;
  },
  fail(msg, el) {
    $("#setupErr").textContent = msg;
    if (el) { el.classList.add("invalid"); el.focus(); el.scrollIntoView({ block: "center" }); }
    return false;
  },

  // ---- step 1: how to begin
  view_start() {
    const sample = Start.info?.sample;
    return `<h1>One list of everything you've done. A new resume for every job.</h1>
      <p class="lede">Resumax reads a job posting, picks the points of yours that fit it, and sets them on exactly one page. Every word stays yours.</p>
      <div class="drop" id="drop">${ic("up")}<div><b>Drop in your current resume</b><small>PDF. It fills in most of this for you.</small></div><button class="btn" type="button" id="choose">Choose file</button></div>
      <input type="file" id="setupPdf" accept="application/pdf" hidden>
      <div class="alts"><button type="button" class="link" data-begin="hand">Type it in instead</button>
        ${sample ? '<button type="button" class="link" data-begin="back">Keep looking around</button>' : '<button type="button" class="link" data-begin="sample">Look around with a made-up person</button>'}</div>
      <p class="error" id="setupErr" role="alert"></p>`;
  },
  samplePicture() {
    return `<div class="field" aria-hidden="true"><div class="post"><div class="ph">${mono("Cedar")}<div><b>Software Engineering Intern</b><small>Cedar &amp; Finch, Toronto</small></div></div>
        <p>Build REST APIs in <mark>Python</mark> and tune <mark>PostgreSQL</mark> queries.</p><p>Ship with <mark>Docker</mark> on <mark>AWS</mark>, with <mark>Redis</mark> and <mark>Kafka</mark> a plus.</p></div>
      <div class="sheet"><img src="/sample-page.png" alt="">${SAMPLE_MARKS.map(([x, y, w, h], i) => `<i style="left:${x}%;top:${y}%;width:${w}%;height:${h}%;animation-delay:${450 + i * 60}ms"></i>`).join("")}</div></div>`;
  },
  async begin(how) {
    if (how === "back") return this.leave();
    if (how === "sample") {
      await post("/api/setup/bank", {});
      return init();
    }
    if (!this.s.items.length) this.s.items.push(this.newItem("experiences"));
    this.note = "";
    this.go("you");
  },
  async readPdf(file) {
    if (!file) return;
    const drop = $("#drop");
    if (file.type && file.type !== "application/pdf") return this.fail("That isn't a PDF. In Word or Google Docs, use Download or Save as and choose PDF.");
    if (file.size > 10e6) return this.fail("That PDF is over 10 MB. Save a smaller copy and try again.");
    $("#setupErr").textContent = "";
    drop.classList.add("reading");
    drop.innerHTML = `<span class="spin"></span><div><b>Reading ${esc(file.name)}</b><small>This takes a few seconds.</small></div>`;
    try {
      const r = await post("/api/parse-resume", { pdf_base64: await readFile(file) });
      const p = r.profile || {};
      this.s = { ...this.blank(),
        profile: { first: p.first_name || "", last: p.last_name || "", email: p.email || "", phone: p.phone || "", location: p.location || "", links: (p.links || []).map((l) => l.label).join("\n") },
        items: r.drafts.map((d) => ({ section: d.section, title: plain(d.title), org: plain(d.org), location: plain(d.location), dates: plain(d.dates), stack: plain(d.stack), url: "", points: d.bullets.map(friendly), open: false })),
        education: (r.education || []).map((e) => ({ school: e.school, degree: e.degree, location: e.location, dates: e.dates, extra: (e.bullets || []).map(friendly).join("\n") })),
        skills: (r.skills || []).map((g) => ({ category: g.category, items: g.items.join(", ") })) };
      const jobs = this.s.items.filter((i) => i.section === "experiences").length, projects = this.s.items.length - jobs;
      this.note = this.s.items.length
        ? `Found ${plural(jobs, "experience")}, ${plural(projects, "project")} and ${plural(this.s.items.reduce((t, i) => t + i.points.length, 0), "point")}. Check each step, because PDFs don't always read perfectly.`
        : "Your contact details came through, but the experience section couldn't be read. Add it by hand on the next step.";
      if (!this.s.items.length) this.s.items.push(this.newItem("experiences"));
      this.go("you");
    } catch (e) {
      this.render();
      this.fail(e.message);
    }
  },

  // ---- step 2: about you
  view_you() {
    const p = this.s.profile;
    const f = (k, label, ph = "", type = "text") => `<label>${label}<input data-p="${k}" type="${type}" value="${esc(p[k])}" placeholder="${esc(ph)}"></label>`;
    return `<h1>About you</h1><p class="lede">${this.note ? esc(this.note) : "This goes at the top of every resume."}</p>
      <div class="stack"><div class="two">${f("first", "First name")}${f("last", "Last name")}</div>
      <div class="two">${f("email", "Email", "", "email")}${f("phone", "Phone", "", "tel")}</div>
      <label>Links, one per row (LinkedIn, GitHub, your site)<textarea data-p="links" rows="3" placeholder="linkedin.com/in/your-name">${esc(p.links)}</textarea></label></div>
      ${this.foot("Next: experience")}`;
  },
  check_you() {
    const p = this.s.profile;
    if (!p.first.trim()) return this.fail("Add your first name.", $('[data-p="first"]'));
    if (!p.last.trim()) return this.fail("Add your last name.", $('[data-p="last"]'));
    if (!/^\S+@\S+\.\S+$/.test(p.email.trim())) return this.fail("Add an email address so employers can reach you.", $('[data-p="email"]'));
    return true;
  },

  // ---- step 3: experience and projects
  newItem(section) { return { section, title: "", org: "", location: "", dates: "", stack: "", url: "", points: ["", ""], open: true }; },
  view_work() {
    const list = (sec) => this.s.items.map((it, i) => (it.section === sec ? this.entry(it, i) : "")).join("");
    return `<h1>What have you done?</h1>
      <p class="lede">Add jobs, internships, research, clubs, volunteering and projects. More is better here: Resumax can only choose from what you add.</p>
      <p class="tip"><b>A strong point</b> says what you did, how you did it, and what changed. Numbers get <mark>highlighted</mark> on the page, so you can spot points that need one. To make a word bold, put two stars on each side: **Python**.</p>
      <div class="stack" id="entries" style="margin-top:18px">
        <h2 class="group-title">Experience</h2>${list("experiences")}
        <div><button class="addrow" type="button" data-new="experiences">${ic("plus")}Add an experience</button></div>
        <h2 class="group-title">Projects</h2>${list("projects")}
        <div><button class="addrow" type="button" data-new="projects">${ic("plus")}Add a project</button></div>
      </div>${this.foot("Next: education and skills")}`;
  },
  entry(it, i) {
    const proj = it.section === "projects", n = it.points.filter((x) => x.trim()).length;
    const f = (k, label, ph) => `<label>${label}<input data-i="${i}" data-k="${k}" value="${esc(it[k])}" placeholder="${esc(ph)}"></label>`;
    return `<div class="entry${it.open ? " open" : ""}"><button class="head" type="button" data-open="${i}" aria-expanded="${it.open}">${ic("chev")}
        <b>${esc(it.title || (proj ? "New project" : "New experience"))}</b><span class="hint">${esc(it.org || it.stack)}</span><span class="n">${plural(n, "point")}</span></button>
      ${it.open ? `<div class="body">
        <div class="two">${proj ? f("title", "Project name", "BudgetWise") + f("stack", "Built with", "Python, React, PostgreSQL") : f("title", "Your title", "Software Engineering Intern") + f("org", "Company or group", "Harborline Freight")}</div>
        <div class="two">${proj ? f("url", "Link (optional)", "https://github.com/you/project") : f("dates", "Dates", "May 2026 – Aug. 2026") + f("location", "Location", "Toronto, ON")}</div>
        <div class="points" data-of="${i}">${it.points.map((t, j) => `<div class="point" data-key="${j}"><button class="grip gs" type="button" aria-label="Move point ${j + 1}. Use the up and down arrow keys.">${ic("grip")}</button><textarea data-i="${i}" data-j="${j}" aria-label="Point ${j + 1}" placeholder="${j ? "Another thing you did" : "Cut page load time by 40% by moving images to a CDN"}">${esc(t)}</textarea>
          <button class="iconbtn" type="button" data-drop="${i}.${j}" aria-label="Remove point ${j + 1}">${ic("x")}</button><span class="note" data-note="${i}.${j}">${this.nudge(t)}</span></div>`).join("")}</div>
        <div class="actions"><button class="addrow" type="button" data-point="${i}">${ic("plus")}Add a point</button><span class="grow"></span><button class="link" type="button" data-remove="${i}">Remove this ${proj ? "project" : "experience"}</button></div></div>` : ""}</div>`;
  },
  nudge(t) {
    const x = t.trim();
    if (x.length < 25) return "";
    if (x.length > 600) return "Too long. Split it into two points.";
    if (!/\d/.test(x)) return "Can you add a number? How many, how much, how fast?";
    if (x.length > 230) return "That's over two lines on the page. Shorter points are easier to fit.";
    return "";
  },
  check_work() {
    const used = this.s.items.filter((i) => i.title.trim() || i.org.trim() || i.points.some((x) => x.trim()));
    const bad = (i, msg, sel) => { this.s.items[i].open = true; this.render(); return this.fail(msg, $(sel)); };
    for (const [i, it] of this.s.items.entries()) {
      if (!used.includes(it)) continue;
      const what = it.title.trim() || (it.section === "projects" ? "this project" : "this experience");
      if (!it.title.trim()) return bad(i, `Give ${what} a ${it.section === "projects" ? "name" : "title"}.`, `[data-i="${i}"][data-k="title"]`);
      if (!it.points.some((x) => x.trim().length >= 3)) return bad(i, `Add at least one point to ${what}.`, `[data-i="${i}"][data-j="0"]`);
      const long = it.points.findIndex((x) => x.length > 600);
      if (long >= 0) return bad(i, `One point in ${what} is too long. Split it into two.`, `[data-i="${i}"][data-j="${long}"]`);
      if (it.url.trim() && !/^https?:\/\/\S+$/.test(it.url.trim())) it.url = "https://" + it.url.trim().replace(/^\/+/, "");
    }
    if (!used.length) { if (!this.s.items.length) this.s.items.push(this.newItem("experiences")); return bad(0, "Add at least one experience or project.", '[data-i="0"][data-k="title"]'); }
    this.s.items = used;
    return true;
  },

  // ---- step 4: education and skills
  view_school() {
    const s = this.s;
    if (!s.education.length) s.education.push({ school: "", degree: "", location: "", dates: "", extra: "" });
    if (!s.skills.length) s.skills.push({ category: "Languages", items: "" }, { category: "Tools", items: "" });
    const f = (i, k, label, ph) => `<label>${label}<input data-e="${i}" data-k="${k}" value="${esc(s.education[i][k])}" placeholder="${esc(ph)}"></label>`;
    return `<h1>Education and skills</h1><p class="lede">Education is on every resume. Skills are reordered for each job, so the ones it asks for come first.</p>
      <div class="stack">${s.education.map((_, i) => `<div class="entry"><div class="body" style="padding-top:15px">
          <div class="two">${f(i, "school", "School", "Example University")}${f(i, "location", "Location", "Toronto, ON")}</div>
          <div class="two">${f(i, "degree", "Degree", "BSc, Computer Science")}${f(i, "dates", "Dates", "Sep. 2023 – Apr. 2027")}</div>
          <label>Extra lines, one per row (GPA, awards, courses)<textarea data-e="${i}" data-k="extra" rows="${Math.min(6, Math.max(2, s.education[i].extra.split("\n").reduce((n, x) => n + Math.ceil((x.length + 1) / 62), 0)))}">${esc(s.education[i].extra)}</textarea></label>
          ${s.education.length > 1 ? `<div><button class="link" type="button" data-school="${i}">Remove this school</button></div>` : ""}</div></div>`).join("")}
        <div><button class="addrow" type="button" data-school="new">${ic("plus")}Add another school</button></div>
        <h2 class="group-title">Skills</h2>
        ${s.skills.map((g, i) => `<div class="lrow skill"><label>Group<input data-g="${i}" data-k="category" value="${esc(g.category)}" placeholder="Languages"></label>
          <label>Skills, separated by commas<input data-g="${i}" data-k="items" value="${esc(g.items)}" placeholder="Python, SQL, Java"></label>
          <button class="iconbtn" type="button" data-group="${i}" aria-label="Remove this group">${ic("x")}</button></div>`).join("")}
        <div><button class="addrow" type="button" data-group="new">${ic("plus")}Add a group</button></div>
      </div>${this.foot("Next: ranking")}`;
  },
  check_school() {
    const e = this.s.education.findIndex((x) => !x.school.trim() && (x.degree.trim() || x.dates.trim()));
    if (e >= 0) return this.fail("Add the school's name.", $(`[data-e="${e}"][data-k="school"]`));
    const g = this.s.skills.findIndex((x) => x.items.trim() && !x.category.trim());
    if (g >= 0) return this.fail("Name this group of skills, for example Languages or Tools.", $(`[data-g="${g}"][data-k="category"]`));
    return true;
  },

  // ---- step 5: ranking, then save
  view_ranking() {
    return `<h1>How should Resumax choose your points?</h1><p class="lede">Both ways only pick from what you wrote. You can switch any time in Settings.</p>
      <div class="stack" id="setupEngine">${Engine.html(Start.info || { engine: "local" })}</div>${this.foot("Save and connect Chrome")}`;
  },
  toBank() {
    const s = this.s, ids = new Set();
    const id = (base) => {
      const slug = base.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28).replace(/-$/, "") || "item";
      let out = slug;
      for (let n = 2; ids.has(out); n++) out = `${slug}-${n}`;
      ids.add(out);
      return out;
    };
    const items = (sec) => s.items.filter((i) => i.section === sec).map((i) => {
      const key = id(sec === "projects" ? i.title : i.org || i.title);
      return { id: key, title: i.title.trim(), kind: sec === "projects" ? "project" : /intern|co-?op/i.test(i.title) ? "internship" : /research/i.test(i.title) ? "research" : /volunteer/i.test(i.title) ? "volunteer" : "work",
        org: i.org.trim(), location: i.location.trim(), dates: i.dates.trim(), stack: i.stack.trim(), url: i.url.trim(),
        // the first point usually introduces a project, so it opens that project on the page
        bullets: i.points.map((t) => t.trim()).filter((t) => t.length >= 3).map((t, j) => ({ id: id(`${key}-${j + 1}`), text: unfriendly(t), ...(sec === "projects" && j === 0 ? { lead: true } : {}) })) };
    });
    const links = s.profile.links.split(/[\n,]+/).map((x) => x.trim().replace(/^https?:\/\/(www\.)?|\/$/g, "")).filter(Boolean).slice(0, 5).map((l) => ({
      label: l, url: "https://" + l, icon: /linkedin\.com/i.test(l) ? "faLinkedin" : /github\.com/i.test(l) ? "faGithub" : "faGlobe" }));
    return { version: 2,
      profile: { first_name: s.profile.first.trim(), last_name: s.profile.last.trim(), email: s.profile.email.trim(), phone: s.profile.phone.trim(), location: s.profile.location.trim(), links },
      settings: { template: "jakes", latex_bullets: true, max_experiences: 4, max_projects: 4, max_bullets_per_item: 5, min_bullets_per_item: 2, keep_bank_order: "experiences" },
      education: s.education.filter((e) => e.school.trim()).map((e) => ({ school: e.school.trim(), degree: e.degree.trim(), location: e.location.trim(), dates: e.dates.trim(), bullets: e.extra.split("\n").map((x) => unfriendly(x.trim())).filter(Boolean) })),
      experiences: items("experiences"), projects: items("projects"),
      skills: s.skills.map((g) => ({ category: g.category.trim(), items: g.items.split(",").map((x) => x.trim()).filter(Boolean) })).filter((g) => g.category && g.items.length) };
  },
  async check_ranking() {
    try {
      // the key is checked first, so a typo doesn't leave you half set up
      await Engine.save();
      await post("/api/setup/bank", { bank: this.toBank() });
    } catch (e) {
      const more = (e.errors || []).slice(0, 4).map((x) => `\n${x.path}: ${x.message}`).join("");
      return this.fail(e.message + more, e.errors?.length ? null : $("#apiKey:not([hidden])"));
    }
    this.forget();
    await Start.load();
    await Bank.load().catch(() => {});
    return true;
  },

  // ---- step 6: Chrome
  view_chrome() {
    const folder = Start.info?.extension_folder || "the extension folder";
    return `<h1>Put the button on job pages</h1><p class="lede">The Chrome extension adds a Tailor resume button to job postings. Resumax isn't in the Chrome Web Store yet, so you add it by hand, once.</p>
      <ol class="howto">
        <li><div><span><b>Open Chrome's extensions page.</b> Paste this into the address bar:</span><span class="copy"><code id="extUrl">chrome://extensions</code><button class="btn2 sm" type="button" data-copy="extUrl">Copy</button></span></div></li>
        <li><div><span><b>Turn on Developer mode</b> with the switch at the top right.</span></div></li>
        <li><div><span><b>Click Load unpacked</b> and choose this folder:</span><span class="copy"><code id="extPath">${esc(folder)}</code><button class="btn2 sm" type="button" data-copy="extPath">Copy</button></span>
          <button class="link" type="button" data-folder>Show me the folder</button></div></li>
        <li><div><span><b>Pin it.</b> Click the puzzle piece next to the address bar, then the pin beside Resumax.</span></div></li>
      </ol>
      <div class="linkstate" id="linkState" role="status"></div>
      <p class="error" id="setupErr" role="alert"></p>
      <div class="setup-foot"><button class="btn" type="button" data-next>${this.only ? "Done" : "Finish"}</button><span class="hint" id="laterHint">You can also do this later.</span></div>`;
  },
  chromePicture() {
    // the extensions page, drawn, with the two places to click marked by the highlighter
    return `<svg viewBox="0 0 520 330" width="100%" role="img" style="max-width:560px;display:block;margin:6px auto 0"><title>Where to click on Chrome's extensions page</title>
      <desc>Developer mode is a switch at the top right. Load unpacked is the first button under the title bar.</desc>
      <rect x=".5" y=".5" width="519" height="329" rx="12" fill="var(--bg)" stroke="var(--line)"/>
      <path d="M0 40H520" stroke="var(--line)"/><circle cx="20" cy="20" r="4.5" fill="var(--line)"/><circle cx="36" cy="20" r="4.5" fill="var(--line)"/><circle cx="52" cy="20" r="4.5" fill="var(--line)"/>
      <rect x="76" y="10" width="424" height="20" rx="10" fill="var(--soft)"/><text x="90" y="24.5" font-size="11.5" fill="var(--mut)">chrome://extensions</text>
      <text x="22" y="69" font-size="15" font-weight="600" fill="var(--ink)">Extensions</text>
      <rect x="352" y="51" width="150" height="28" rx="5" fill="var(--mark)"/><text x="362" y="69.5" font-size="13" font-weight="600" fill="#14161A">Developer mode</text>
      <rect x="467" y="57.5" width="27" height="15" rx="7.5" fill="#14161A"/><circle cx="486" cy="65" r="5" fill="var(--mark)"/>
      <path d="M0 90H520M0 134H520" stroke="var(--line)"/>
      <rect x="20" y="99" width="118" height="27" rx="5" fill="var(--mark)"/><text x="33" y="117" font-size="13" font-weight="600" fill="#14161A">Load unpacked</text>
      <text x="156" y="117" font-size="13" fill="var(--mut)">Pack extension</text><text x="262" y="117" font-size="13" fill="var(--mut)">Update</text>
      <rect x="20" y="154" width="236" height="112" rx="9" fill="none" stroke="var(--line)"/><rect x="35" y="170" width="28" height="28" rx="6" fill="var(--mark)"/>
      <path d="M42 178.500h14M42 184h14M42 189.500h14" stroke="#14161A" stroke-width="2.2"/>
      <text x="75" y="183" font-size="13.5" font-weight="600" fill="var(--ink)">Resumax</text><rect x="75" y="193" width="160" height="6" rx="3" fill="var(--soft)"/><rect x="75" y="206" width="120" height="6" rx="3" fill="var(--soft)"/>
      <rect x="272" y="154" width="228" height="112" rx="9" fill="none" stroke="var(--line)" stroke-dasharray="4 4"/>
      <text x="22" y="300" font-size="12.5" fill="var(--mut)">Resumax appears here once it's loaded.</text></svg>`;
  },
  watchChrome() {
    const paint = (on) => {
      const el = $("#linkState");
      if (!el) return;
      el.className = "linkstate" + (on ? " on" : "");
      el.innerHTML = on ? "Chrome is connected. Open any job posting to see the button." : '<span class="spin"></span> Waiting for the extension. This changes by itself when it connects.';
      $("#laterHint").hidden = on;
    };
    paint(!!Start.info?.paired);
    if (Start.info?.paired) return;
    this.timer = setInterval(async () => {
      const h = await api("/api/health").catch(() => null);
      if (h?.paired) { clearInterval(this.timer); if (Start.info) Start.info.paired = true; paint(true); }
    }, 1500);
  },
  check_chrome() { this.leave(); return false; },

  async next() {
    const btn = $("#setup [data-next]");
    $$("#setup .invalid").forEach((el) => el.classList.remove("invalid"));
    $("#setupErr").textContent = "";
    btn.disabled = true;
    const ok = await this["check_" + this.step]();
    btn.disabled = false;
    if (ok) this.go(this.STEPS[this.STEPS.findIndex(([id]) => id === this.step) + 1][0]);
  },

  // ---- the page that builds itself
  drawSheet() {
    const el = $("#sheet");
    if (!el) return;
    const s = this.s, p = s.profile, filled = (t) => t.trim(), lines = (t) => t.split("\n").map((x) => x.trim()).filter(Boolean);
    const items = (sec) => s.items.filter((i) => i.section === sec && (i.title || i.org || i.points.some(Boolean))).map((i) => ({ ...i, points: i.points.filter(filled) }));
    el.innerHTML = paper({ name: `${p.first} ${p.last}`.trim(), contact: [p.phone, p.email, ...lines(p.links)].filter(filled),
      edu: s.education.filter((e) => e.school || e.degree).map((e) => ({ ...e, lines: lines(e.extra) })), work: items("experiences"), proj: items("projects"), skills: s.skills.filter((g) => filled(g.items)) }, onPaper);
  },
};

// ---------------------------------------------------------------- events
$("#stepsNav").addEventListener("click", (e) => { const to = e.target.dataset?.go; if (to) Setup.go(to); });
$("#setup").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset, s = Setup.s;
  const redraw = (sel) => { Setup.keep(); Setup.render(); if (sel) $(sel)?.focus(); };
  if (b.id === "choose") return $("#setupPdf").click();
  if (d.begin) return Setup.begin(d.begin).catch((x) => Setup.fail(x.message));
  if ("next" in d) return Setup.next();
  if (d.go) return Setup.go(d.go);
  if (d.open) { const it = s.items[+d.open]; it.open = !it.open; return redraw(`[data-open="${d.open}"]`); }
  if (d.new) { s.items.forEach((i) => (i.open = false)); s.items.push(Setup.newItem(d.new)); return redraw(`[data-i="${s.items.length - 1}"][data-k="title"]`); }
  if (d.point) { s.items[+d.point].points.push(""); return redraw(`[data-i="${d.point}"][data-j="${s.items[+d.point].points.length - 1}"]`); }
  if (d.drop) { const [i, j] = d.drop.split(".").map(Number); s.items[i].points.splice(j, 1); if (!s.items[i].points.length) s.items[i].points.push(""); return redraw(`[data-i="${i}"][data-j="${Math.max(0, j - 1)}"]`); }
  if (d.remove) { const it = s.items[+d.remove]; if (it.points.some((x) => x.trim()) && !confirmInline(b, `Remove ${it.title || "this"} and its points`)) return; s.items.splice(+d.remove, 1); return redraw(); }
  if (d.school) { d.school === "new" ? s.education.push({ school: "", degree: "", location: "", dates: "", extra: "" }) : s.education.splice(+d.school, 1); return redraw(); }
  if (d.group) { d.group === "new" ? s.skills.push({ category: "", items: "" }) : s.skills.splice(+d.group, 1); return redraw(); }
  if (d.copy) {
    try { await navigator.clipboard.writeText($("#" + d.copy).textContent); b.textContent = "Copied"; }
    catch { getSelection().selectAllChildren($("#" + d.copy)); b.textContent = "Press Ctrl+C"; }
    setTimeout(() => (b.textContent = "Copy"), 1800);
  }
  if ("folder" in d) post("/api/setup/open-extension-folder").catch((x) => Setup.fail(x.message));
});
$("#setup").addEventListener("input", (e) => {
  const el = e.target, d = el.dataset, s = Setup.s;
  el.classList.remove("invalid");
  if (d.p) s.profile[d.p] = el.value;
  else if (d.j !== undefined) { s.items[+d.i].points[+d.j] = el.value; const n = $(`[data-note="${d.i}.${d.j}"]`); if (n) n.textContent = Setup.nudge(el.value);
    el.closest(".points").parentElement.parentElement.querySelector(".n").textContent = plural(s.items[+d.i].points.filter((t) => t.trim()).length, "point"); }
  else if (d.i !== undefined) {
    s.items[+d.i][d.k] = el.value;
    if (d.k === "title") el.closest(".entry").querySelector(".head b").textContent = el.value || "Untitled";
  } else if (d.e !== undefined) s.education[+d.e][d.k] = el.value;
  else if (d.g !== undefined) s.skills[+d.g][d.k] = el.value;
  else return;
  Setup.keep();
  Setup.drawSheet();
});
$("#setup").addEventListener("change", (e) => { if (e.target.id === "setupPdf") Setup.readPdf(e.target.files[0]); });
$("#setup").addEventListener("keydown", (e) => {
  // Enter in a point starts the next one, like a bulleted list
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  const d = e.target.dataset;
  if (d.j !== undefined) {
    e.preventDefault();
    Setup.s.items[+d.i].points.splice(+d.j + 1, 0, "");
    Setup.keep(); Setup.render();
    $(`[data-i="${d.i}"][data-j="${+d.j + 1}"]`)?.focus();
  }
});
for (const type of ["dragover", "dragleave", "drop"]) $("#setup").addEventListener(type, (e) => {
  const drop = $("#drop");
  if (!drop) return;
  e.preventDefault();
  drop.classList.toggle("over", type === "dragover");
  if (type === "drop") Setup.readPdf(e.dataTransfer.files[0]);
});
sortable($("#setup"), { item: ".point", handle: ".gs", key: "data-key", say, done: (ids, box) => {
  const it = Setup.s.items[+box.dataset.of];
  it.points = ids.map((j) => it.points[+j]);
  Setup.keep(); Setup.render();
} });
