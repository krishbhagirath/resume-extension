// @ts-check
// Floating "Tailor resume" button on job postings and application forms.
// Never submits anything: it only reads the posting, makes a PDF, and (if you click Attach)
// puts the file in the resume upload box for you to check.
(() => {
  if (window.top !== window || /** @type {any} */ (window).__resumeTailorLoaded) return;
  /** @type {any} */ (window).__resumeTailorLoaded = true;

  /** False once the extension is reloaded or updated: this copy of the script is cut off from it. */
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  /** A cut-off copy removes its button and stops watching the page, instead of throwing on every click.
   * The new copy loads when the tab is reloaded. */
  function teardown() {
    try { observer.disconnect(); } catch { /* not set up yet */ }
    host?.remove();
    host = null;
    visible = false;
  }
  /** @param {any} msg @returns {Promise<any>} */
  const send = (msg) => new Promise((res) => {
    if (!alive()) { teardown(); return res({ ok: false, error: "The extension was updated. Reload this page." }); }
    try { chrome.runtime.sendMessage(msg, (r) => res(r || { ok: false, error: chrome.runtime.lastError?.message || "No reply" })); }
    catch { res({ ok: false, error: "The extension was updated. Reload this page." }); }
  });
  const esc = escHtml;
  /** @param {string} s */
  const words = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
  const plural = (/** @type {number} */ n, /** @type {string} */ one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  /** A company's letter, on a colour that's always the same for that company. @param {string} name */
  const mono = (name) => {
    const t = [...(name || "?")].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 6;
    return `<span class="mono t${t}" aria-hidden="true">${esc((String(name || "").match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase())}</span>`;
  };

  /** @type {HTMLElement | null} */ let host = null;
  /** @type {ShadowRoot} */ let root;
  /** @type {any} */ let job = null;
  /** @type {any} */ let lastJob = null;
  /** @type {any} */ let draft = null;       // the planned resume you're editing (nothing compiled until Build PDF)
  let lastUrl = "", visible = false, polling = false, dismissedUrl = "";

  // ------------------------------------------------------------ UI
  const ICONS = { plus: "M12 5v14M5 12h14", x: "M6 6l12 12M18 6L6 18", chev: "M9 6l6 6-6 6", check: "M5 12.5l4.5 4.5L19 7.5", edit: "M5 19h3L19 8l-3-3L5 16z", back: "M15 6l-6 6 6 6",
    mark: "M4 20h16M7 16l-1-4 9-9 5 5-9 9z", down: "M12 4v11M7 11l5 5 5-5M5 20h14", doc: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6", clip: "M8 12l6-6a3.5 3.5 0 0 1 5 5l-8 8a5 5 0 0 1-7-7l7-7" };
  const SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${Object.entries(ICONS).map(([k, d]) => `<symbol id="i-${k}" viewBox="0 0 24 24"><path d="${d}"/></symbol>`).join("")}
    <symbol id="i-dots" viewBox="0 0 24 24"><path stroke-width="3" d="M6 12h.01M12 12h.01M18 12h.01"/></symbol><symbol id="i-grip" viewBox="0 0 24 24"><path stroke-width="2.6" d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></symbol></defs></svg>`;
  // The floating button: a small resume with one line highlighted
  const SHEET = `<svg class="sheet" viewBox="0 0 46 56" fill="none" stroke-linecap="round" aria-hidden="true"><path d="M8 1h21l16 16v31a7 7 0 0 1-7 7H8a7 7 0 0 1-7-7V8a7 7 0 0 1 7-7z" fill="#fff" stroke="#14161A" stroke-opacity=".18"/><path d="M29 1v11a5 5 0 0 0 5 5h11z" fill="#DDE1E6"/>
    <path d="M10 14.5h11" stroke="#14161A" stroke-width="3.2"/><path class="hl" d="M10 27.5h26" stroke="#FFE14D" stroke-width="10" stroke-linecap="butt"/><path d="M11 27.5h24M11 37h24M11 44.5h14" stroke="#14161A" stroke-width="2.6"/></svg>`;
  const STYLE = `
  :host { all: initial; }
  [hidden] { display: none !important; }
  * { box-sizing: border-box; margin: 0; font-family: "Resumax Sans", system-ui, sans-serif; }
  .wrap { position: fixed; right: 20px; bottom: 96px; z-index: 2147483646; font-size: 14.5px; line-height: 1.5; color: var(--ink); -webkit-font-smoothing: antialiased;
    --bg:#FFF; --side:#F6F7F8; --ink:#14161A; --mut:#5E646E; --line:#E4E7EB; --edge:#8A919C; --soft:#F1F3F5; --mark:#FFE14D; --hi:#FFF4B0; --ok:#17784A; --bad:#B3261E; --btn:#14161A; --btnt:#FFF; --focus:#2F6FEB;
    --pop: 0 0 0 1px rgba(20,22,26,.08), 0 34px 80px -20px rgba(20,22,26,.45); --ease: cubic-bezier(.2,.8,.2,1); color-scheme: light; }
  @media (prefers-color-scheme: dark) { .wrap { --bg:#121418; --side:#1B1E24; --ink:#F1F3F6; --mut:#9BA2AE; --line:#2A2F37; --edge:#6F7785; --soft:#20242B; --hi:#3B3510; --ok:#5FCB95; --bad:#FF9C92; --btn:#F1F3F6; --btnt:#14161A; --focus:#85ACFF;
    --pop: 0 0 0 1px rgba(255,255,255,.1), 0 34px 80px -20px rgba(0,0,0,.9); color-scheme: dark; } }
  button, input, textarea { font: inherit; color: inherit; letter-spacing: inherit; }
  button { cursor: pointer; background: none; border: 0; padding: 0; text-align: left; }
  button:disabled { cursor: default; }
  :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  b, h2, h3 { font-weight: 600; } small { color: var(--mut); font-size: 13px; }
  mark { background: var(--mark); color: #14161A; border-radius: 2px; padding: 0 2px; }
  .ic { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; flex: none; }
  .logo { width: 24px; height: 24px; background: #FFE14D; border-radius: 6px; display: inline-flex; flex-direction: column; justify-content: center; gap: 3px; padding: 0 5.5px; flex: none; } .logo i { height: 2px; background: #14161A; border-radius: 1px; } .logo i:last-child { width: 60%; }
  .mono { width: 40px; height: 40px; border-radius: 10px; display: inline-grid; place-items: center; font-weight: 650; font-size: 18px; flex: none; }
  .t0 { background: #DDEBE2; color: #1D5A3B; } .t1 { background: #DFE6F7; color: #2A4590; } .t2 { background: #F6E1D9; color: #8A3D20; } .t3 { background: #E9E0F3; color: #5B3A86; } .t4 { background: #E3E6EA; color: #3B424D; } .t5 { background: #DCEBEE; color: #1C5563; }
  .btn, .btn2 { font-weight: 600; font-size: 14.5px; border-radius: 10px; height: 42px; padding: 0 17px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; white-space: nowrap; transition: background .15s, transform .12s; }
  .btn { background: var(--btn); color: var(--btnt); } .btn:hover:not(:disabled) { background: color-mix(in srgb, var(--btn) 84%, var(--bg)); } .btn2 { background: var(--bg); box-shadow: inset 0 0 0 1px var(--line); } .btn2:hover:not(:disabled) { background: var(--soft); } .btn:active, .btn2:active { transform: scale(.98); } .btn:disabled, .btn2:disabled { opacity: .55; } .wide { width: 100%; }
  .link { text-decoration: underline; text-underline-offset: 3px; font-size: 13px; font-weight: 500; }
  .iconbtn { width: 32px; height: 32px; border-radius: 9px; display: inline-grid; place-items: center; color: var(--mut); flex: none; transition: background .15s; } .iconbtn:hover, .iconbtn[aria-expanded=true] { background: var(--soft); color: var(--ink); }
  .spin { display: inline-block; width: 14px; height: 14px; border: 2px solid color-mix(in srgb, currentColor 25%, transparent); border-top-color: currentColor; border-radius: 50%; animation: s .7s linear infinite; flex: none; vertical-align: -2px; } @keyframes s { to { transform: rotate(1turn); } }

  .pillbox { position: relative; display: flex; width: max-content; margin-left: auto; }
  .pill { position: relative; width: 46px; height: 56px; touch-action: none; user-select: none; border-radius: 9px; animation: up .35s var(--ease); }
  .sheet { position: relative; z-index: 1; display: block; width: 46px; height: 56px; overflow: visible; transform: rotate(-5deg); transition: transform .28s var(--ease); filter: drop-shadow(0 1px 1.5px rgba(20,22,26,.3)) drop-shadow(0 8px 12px rgba(20,22,26,.26)); }
  .sheet .hl { stroke-dasharray: 26; animation: ink .45s .3s var(--ease) backwards; }
  .tip { position: absolute; top: 50%; right: 34px; height: 36px; margin-top: -18px; padding: 0 24px 0 14px; display: flex; align-items: center; white-space: nowrap; border-radius: 10px; background: #14161A; color: #fff; font-size: 14px; font-weight: 600; box-shadow: 0 0 0 1px rgba(255,255,255,.16), 0 10px 24px -8px rgba(20,22,26,.5); opacity: 0; transform: translateX(14px); pointer-events: none; transition: opacity .16s, transform .28s var(--ease); }
  .left .tip { right: auto; left: 34px; padding: 0 14px 0 24px; transform: translateX(-14px); }
  .pillbox:hover .sheet, .pill:focus-visible .sheet, .hello .sheet { transform: none; } .pillbox:hover .hl { animation: ink2 .4s var(--ease); }
  .pillbox:hover .tip, .pill:focus-visible .tip, .hello .tip { opacity: 1; transform: none; pointer-events: auto; }
  .pill:active .sheet { transform: scale(.95); } .pill.dragging { cursor: grabbing; } .pill.dragging .sheet { transform: rotate(4deg) scale(1.05); } .pill.dragging .tip { opacity: 0; }
  @keyframes ink { from { stroke-dashoffset: 26; } } @keyframes ink2 { from { stroke-dashoffset: 26; } }
  .dismiss { position: absolute; top: -9px; right: -9px; z-index: 2; width: 22px; height: 22px; border-radius: 50%; background: var(--bg); color: var(--mut); box-shadow: 0 0 0 1px var(--line), 0 2px 6px rgba(20,22,26,.2); display: grid; place-items: center; opacity: 0; transition: opacity .15s; } .dismiss .ic { width: 12px; height: 12px; stroke-width: 2.4; } .pillbox:hover .dismiss, .dismiss:focus-visible { opacity: 1; }
  .panel { position: fixed; right: 20px; top: 20px; width: 408px; max-width: calc(100vw - 24px); max-height: calc(100vh - 40px); background: var(--bg); border-radius: 20px; box-shadow: var(--pop); display: flex; flex-direction: column; overflow: hidden; animation: in .26s var(--ease); }
  .panel[data-stage=edit], .panel[data-stage=built] { height: calc(100vh - 40px); }
  @keyframes in { from { opacity: 0; transform: translateX(24px); } } @keyframes up { from { opacity: 0; transform: translateY(10px); } } @keyframes fade { from { opacity: 0; } }
  .top { display: flex; align-items: center; gap: 4px; padding: 14px 12px 12px 18px; } .top h2 { flex: 1; font-size: 16.5px; letter-spacing: -.03em; margin-left: 6px; }
  .job { display: flex; gap: 12px; align-items: center; margin: 0 18px; padding: 12px; background: var(--side); border-radius: 14px; } .job > div { flex: 1; min-width: 0; }
  .job label { display: block; } .job input { display: block; width: 100%; border: 0; background: none; padding: 1px 5px; margin-left: -5px; border-radius: 6px; text-overflow: ellipsis; outline: 0; } .job input:hover { background: var(--soft); } .job input:focus { background: var(--bg); box-shadow: 0 0 0 2px var(--focus); } #role { font-weight: 600; } #company { color: var(--mut); font-size: 13.5px; } ::placeholder { color: var(--mut); opacity: .85; }
  .tag { background: #FFE14D; color: #14161A; font-weight: 600; font-size: 13.5px; border-radius: 7px; padding: 3px 9px; white-space: nowrap; }
  .scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 4px 18px 16px; }
  .src:empty { display: none; } .src { color: var(--mut); font-size: 13.5px; margin-top: 10px; } .src.warn { color: var(--ink); background: var(--hi); border-radius: 9px; padding: 8px 12px; }
  #jdWrap { display: block; margin-top: 12px; font-size: 13.5px; font-weight: 500; } #jd { display: block; width: 100%; height: 170px; margin-top: 5px; border: 1px solid var(--edge); border-radius: 10px; background: var(--bg); padding: 10px 12px; resize: vertical; outline: 0; font-weight: 400; } #jd:focus { border-color: var(--focus); box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 24%, transparent); }
  .msg { white-space: pre-wrap; margin-top: 12px; font-size: 14px; } .msg:empty { display: none; } .msg.err { color: var(--bad); } .msg.warn { background: var(--hi); border-radius: 10px; padding: 9px 13px; }
  .steps { list-style: none; padding: 0; margin-top: 14px; } .steps li { display: flex; align-items: center; gap: 11px; padding: 6px 0; color: var(--mut); } .steps .now { color: var(--ink); font-weight: 600; } .steps .done { color: var(--ink); } .steps span { width: 18px; height: 18px; display: grid; place-items: center; } .steps .done span { color: var(--ok); } .steps .spin { width: 14px; height: 14px; } .steps li:not(.now, .done) span::after { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--line); }
  .learned { color: var(--mut); font-size: 13.5px; margin-top: 12px; }
  .foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 13px 18px; border-top: 1px solid var(--line); } .foot small { display: block; } .foot .link { color: var(--ink); } .foot:empty { display: none; }

  .editor { animation: fade .2s; } .editor h3 { font-size: 14px; color: var(--mut); margin: 18px 0 8px; } .editor.busy { pointer-events: none; opacity: .6; }
  .card { border: 1px solid var(--line); border-radius: 13px; margin-bottom: 8px; background: var(--bg); } .row1 { display: flex; align-items: center; gap: 5px; padding: 8px 7px 8px 5px; line-height: 1.35; } .nm { flex: 1; min-width: 0; border-radius: 6px; } .nm b, .nm small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .grip { width: 22px; height: 28px; display: grid; place-items: center; color: var(--mut); opacity: .55; cursor: grab; touch-action: none; border-radius: 6px; flex: none; } .grip:hover, .grip:focus-visible { opacity: 1; }
  .sorting, .sorting * { cursor: grabbing !important; user-select: none; } .sorting > * { transition: transform .2s var(--ease); } .sorting > .lifted { position: relative; z-index: 5; transition: box-shadow .15s; box-shadow: 0 0 0 1px var(--line), 0 16px 34px -12px rgba(20,22,26,.4); background: var(--bg); border-radius: 12px; } .sorting > .landing { transition: transform .16s var(--ease); }
  .fold { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .24s var(--ease); } .fold > div { overflow: hidden; min-height: 0; visibility: hidden; transition: visibility .24s; border-radius: 0 0 12px 12px; } .open > .fold { grid-template-rows: 1fr; } .open > .fold > div { visibility: visible; }
  .bl { list-style: none; padding: 0; } .bl li { display: grid; grid-template-columns: 22px minmax(0, 1fr) 32px; gap: 2px 5px; align-items: start; padding: 7px 7px 7px 5px; border-top: 1px solid var(--line); background: var(--bg); font-size: 14px; } .tx { padding: 3px 6px; margin-left: -6px; border-radius: 7px; cursor: text; } .tx:hover { background: var(--soft); } .edited { display: inline-block; background: var(--soft); color: var(--mut); border-radius: 6px; padding: 0 7px; font-size: 12.5px; font-weight: 500; }
  .bl textarea { width: 100%; border: 1.5px solid var(--focus); border-radius: 8px; padding: 6px 8px; background: var(--bg); outline: 0; resize: none; overflow: hidden; } .bl .tip { grid-column: 2; font-size: 12.5px; }
  .add { display: inline-flex; align-items: center; gap: 8px; font-weight: 500; padding: 6px 10px 6px 6px; margin-left: -2px; border-radius: 9px; } .add:hover { background: var(--soft); } .fold .add { font-size: 14px; margin: 2px 0 8px 26px; }
  .done-card { display: flex; gap: 16px; margin-top: 14px; padding: 14px; background: var(--side); border-radius: 14px; animation: fade .3s; } .done-card canvas { width: 116px; aspect-ratio: 8.5 / 11; background: #fff; box-shadow: 0 1px 2px rgba(20,22,26,.12), 0 10px 26px -10px rgba(20,22,26,.4); flex: none; cursor: pointer; } .done-card > div { min-width: 0; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; } .file { font-size: 13px; overflow-wrap: anywhere; color: var(--mut); }
  .menu { position: fixed; z-index: 50; min-width: 230px; max-width: min(360px, calc(100vw - 16px)); overflow: auto; background: var(--bg); border-radius: 13px; box-shadow: 0 0 0 1px var(--line), 0 18px 44px -14px rgba(20,22,26,.45); padding: 6px; } .menu button { display: flex; gap: 10px; align-items: flex-start; width: 100%; padding: 8px 10px; border-radius: 8px; font-size: 14px; line-height: 1.4; } .menu button > span { flex: 1; } .menu button:hover, .menu button:focus { background: var(--soft); outline: 0; } .menu small { display: block; } .menu .ic { margin-top: 1px; color: var(--mut); } .menu hr { border: 0; border-top: 1px solid var(--line); margin: 6px 4px; } .mt { font-size: 13px; color: var(--mut); padding: 9px 10px 4px; }
  @media (prefers-reduced-motion: reduce) { *, ::after { animation-duration: .01ms !important; transition-duration: .01ms !important; } .spin { animation-duration: 2s !important; } }`;

  /** Resumax's own typeface, handed over as bytes so the site can't see or block it. */
  async function loadFont() {
    if ([...document.fonts].some((f) => f.family.includes("Resumax Sans"))) return;
    const r = await send({ type: "font" });
    if (!r.ok) return;
    try { document.fonts.add(await new FontFace("Resumax Sans", Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0)), { weight: "400 700" }).load()); } catch { /* the system font is fine */ }
  }

  function mount() {
    if (host) return;
    host = document.createElement("resume-tailor-widget");
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${STYLE}</style>${SPRITE}
      <div class="wrap">
        <section class="panel" hidden role="dialog" aria-label="Resumax" data-stage="start">
          <div class="top"><span class="logo" aria-hidden="true"><i></i><i></i><i></i></span><h2>Resumax</h2>
            <button class="iconbtn" data-act="more" aria-label="More options" aria-haspopup="menu">${ic("dots")}</button><button class="iconbtn" data-act="close" aria-label="Close">${ic("x")}</button></div>
          <div class="job"><span id="mono"></span><div><label><input id="role" autocomplete="off" maxlength="200" placeholder="Role" aria-label="Role"></label><label><input id="company" autocomplete="off" maxlength="120" placeholder="Company" aria-label="Company"></label></div><span class="tag" id="match" title="Things this job asks for that are on your page" hidden></span></div>
          <div class="scroll">
            <p class="src" id="src"></p>
            <label id="jdWrap" hidden>Job posting <textarea id="jd" placeholder="Paste the whole job posting here" maxlength="60000"></textarea></label>
            <p class="msg" id="msg" role="status" aria-live="polite"></p>
            <ol class="steps" id="steps" hidden></ol>
            <div id="result"></div>
          </div>
          <div class="foot" id="foot"></div>
        </section>
        <div class="pillbox">
          <button class="dismiss" data-act="dismiss" aria-label="Hide the button on this page" title="Hide on this page">${ic("x")}</button>
          <button class="pill" data-act="toggle" title="Click to open, drag to move">${SHEET}<span class="tip">Tailor resume</span></button>
        </div>
      </div>`;
    root.addEventListener("click", onClick);
    root.addEventListener("input", (e) => {
      const t = /** @type {HTMLInputElement} */ (e.target);
      if (t.id === "company" || t.id === "role") { delete t.dataset.auto; showJob(); } // keep what you typed
      if (t.id === "jd") { job = { ...(job || {}), source: "your edits", confidence: undefined }; renderSource(); }
    });
    root.addEventListener("keydown", (e) => {
      const ke = /** @type {KeyboardEvent} */ (e);
      if (ke.key === "Escape") closePanel();
      if (ke.key === "Enter" && (ke.metaKey || ke.ctrlKey) && stage() === "start") make();
      e.stopPropagation(); // keep site shortcuts from firing while typing
    });
    enableDrag();
    const ready = () => !!draft && !polling;
    sortable(root, { item: ".card", handle: ".gi", key: "data-key", ready, done: (/** @type {string[]} */ ids, /** @type {any} */ box) => {
      const sec = box.dataset.section, list = draft.preview[sec];
      draft.preview[sec] = ids.map((id) => list.find((/** @type {any} */ i) => i.id === id));
      edit({ order: { [sec]: ids } });
    } });
    sortable(root, { item: "li", handle: ".gb", key: "data-key", ready, done: (/** @type {string[]} */ ids, /** @type {any} */ box) => {
      const it = item(box.dataset.item);
      it.bullets = ids.map((id) => it.bullets.find((/** @type {any} */ b) => b.id === id));
      edit({ bullet_order: { [it.id]: ids } });
    } });
    setStage("start");
    loadFont();
    document.documentElement.appendChild(host);
    const box = $(".pillbox");     // say what it is when it first appears, then tuck the words away
    box.classList.add("hello");
    setTimeout(() => box.classList.remove("hello"), 4000);
  }

  const stage = () => panel().dataset.stage;
  /** What the panel is doing, and the buttons that go with it. @param {"start"|"setup"|"work"|"edit"|"build"|"built"} s */
  function setStage(s) {
    panel().dataset.stage = s;
    const attachable = s === "built" && !!findResumeInput();
    $("#foot").innerHTML = {
      start: '<button class="btn wide" data-act="make">Make resume</button>',
      setup: '<button class="btn wide" data-act="openApp">Set up Resumax</button>',
      work: '<button class="btn2 wide" data-act="cancel">Cancel</button>',
      edit: '<div><small id="lines"></small><button class="link" data-act="resetDraft" id="resetDraft" hidden>Undo all changes</button></div><button class="btn" data-act="build">Build PDF</button>',
      build: '<button class="btn2" data-act="cancel">Cancel</button><button class="btn" disabled><span class="spin"></span>Building</button>',
      built: `${attachable ? `<button class="btn2" data-act="attach">${ic("clip")}Attach here</button>` : `<button class="btn2" data-act="openPdf">${ic("doc")}Open</button>`}<button class="btn" data-act="download">${ic("down")}Download PDF</button>`,
    }[s];
    if (s === "edit") status();
  }
  function showJob() { $("#mono").outerHTML = mono($("#company").value).replace("<span ", '<span id="mono" '); $("#role").title = $("#role").value; }
  function showMatch() { const a = draft?.asks; $("#match").hidden = !a?.total; if (a?.total) $("#match").textContent = `${a.shown} of ${a.total}`; }

  /** @param {string} sel @returns {any} */
  const $ = (sel) => root.querySelector(sel);
  const panel = () => $(".panel");
  /** @param {string} html @param {string} [kind] */
  function setMsg(html, kind = "") { const m = $("#msg"); m.className = "msg " + kind; m.innerHTML = html; }

  // Drag the button anywhere along the right/bottom; position is remembered per site.
  function enableDrag() {
    const wrap = $(".wrap"), pill = $(".pill");
    if (alive()) chrome.storage.local.get("pos").then(({ pos = {} }) => {
      const p = pos[location.hostname];
      if (p) { wrap.style.right = p.right + "px"; wrap.style.bottom = p.bottom + "px"; side(); }
    });
    let start = null, moved = false;
    // the label opens toward the middle of the page, so it never runs off the screen
    const side = () => { const r = pill.getBoundingClientRect(); wrap.classList.toggle("left", r.left + r.width / 2 < innerWidth / 2); };
    pill.addEventListener("pointerenter", side);
    pill.addEventListener("focus", side);
    pill.addEventListener("pointerdown", (/** @type {PointerEvent} */ e) => {
      start = { x: e.clientX, y: e.clientY, right: parseFloat(getComputedStyle(wrap).right), bottom: parseFloat(getComputedStyle(wrap).bottom) };
      moved = false;
      pill.setPointerCapture(e.pointerId);
    });
    pill.addEventListener("pointermove", (/** @type {PointerEvent} */ e) => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true;
      pill.classList.add("dragging");
      wrap.style.right = Math.min(Math.max(12, start.right - dx), innerWidth - 58) + "px";
      wrap.style.bottom = Math.min(Math.max(8, start.bottom - dy), innerHeight - 68) + "px";
    });
    pill.addEventListener("pointerup", async () => {
      pill.classList.remove("dragging");
      side();
      if (moved && alive()) {
        const { pos = {} } = await chrome.storage.local.get("pos");
        pos[location.hostname] = { right: parseFloat(wrap.style.right), bottom: parseFloat(wrap.style.bottom) };
        await chrome.storage.local.set({ pos });
      }
      start = null;
    });
    // a drag isn't a click
    pill.addEventListener("click", (/** @type {Event} */ e) => { if (moved) { e.stopImmediatePropagation(); moved = false; } }, true);
  }

  function show() { mount(); if (host) host.style.display = ""; visible = true; }
  function hide() { if (host) host.style.display = "none"; visible = false; }
  function closePanel() {
    if (!host) return;
    $(".menu")?.close();
    panel().hidden = true;
    $(".pillbox").hidden = false;
  }

  async function openPanel() {
    panel().hidden = false;
    $(".pillbox").hidden = true;
    const active = await send({ type: "activeJob" });
    if (active.ok && active.active && !polling) {
      return follow(active.active.id);
    }
    if (polling || draft) return;              // reopened: everything is as you left it
    $("#result").innerHTML = "";
    setStage("start");
    setMsg('<span class="spin"></span> Reading the job posting');
    const [health, found] = await Promise.all([send({ type: "health" }), gatherJob()]);
    job = found;
    const co = $("#company"), ro = $("#role");
    if (!co.value || co.dataset.auto) { co.value = job.company || ""; co.dataset.auto = "1"; }
    if (!ro.value || ro.dataset.auto) { ro.value = job.role || ""; ro.dataset.auto = "1"; }
    $("#jd").value = job.jd || "";
    showJob();
    renderSource();
    if (!health.ok) {
      setMsg("Resumax isn't running.\nDouble-click start.bat in your Resumax folder, then open this again.", "err");
    } else if (!health.paired) {
      setMsg("Another copy of the extension is connected to Resumax. Open Resumax, go to Settings, click Disconnect it, then try again.", "err");
    } else if (health.needs_setup) {
      setMsg("Resumax doesn't know your experience yet. Setting that up takes a few minutes, once.", "warn");
      setStage("setup");
    } else if (!job.jd) {
      $("#jdWrap").hidden = false;
      setMsg("Couldn't find the posting on this page. Paste it in the box, or highlight it on the page and reopen.", "err");
      $("#jd").focus();
    } else {
      setMsg(health.problem ? `${esc(health.problem)}\nUntil then, keyword matching is used.` : "", health.problem ? "warn" : "");
      $("[data-act=make]")?.focus({ preventScroll: true });
    }
  }

  function renderSource() {
    const n = words($("#jd").value);
    const conf = job?.confidence;
    const low = conf != null && conf < 0.6;
    const src = $("#src");
    src.className = "src" + (low ? " warn" : "");
    src.innerHTML = n
      ? (low ? `This may not be the whole posting${job.issues?.length ? ": " + esc(job.issues.join(", ")) : ""}. ` : `Read ${n} words from ${esc(job?.source || "the box")}. `) +
        `<button class="link" data-act="editJd">${$("#jdWrap").hidden ? "Check text" : "Hide text"}</button>`
      : "";
    if (low) $("#jdWrap").hidden = false;
  }

  // Find the posting: this page, then the posting page this apply form came from, then what this tab saw earlier.
  async function gatherJob() {
    const j = extractJob();
    if (j.jd.length >= 200 && j.confidence >= 0.5) return j;
    const parent = location.href.replace(/\/(apply|application|applications?\/new)(\/.*)?([?#].*)?$/i, "");
    if (parent !== location.href && new URL(parent).origin === location.origin) {
      try {
        const html = await (await fetch(parent, { credentials: "include" })).text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const pj = extractJob(doc, new URL(parent));
        if (pj.jd.length >= 200) return { ...pj, company: j.company || pj.company, role: pj.role || j.role, source: "the posting page" };
      } catch { /* offline or blocked */ }
    }
    const { job: saved } = await send({ type: "recallJob" });
    if (saved?.jd && (!j.jd || j.confidence < 0.5)) return { ...saved, source: "the posting you viewed earlier in this tab", confidence: 0.75, issues: [] };
    return j;
  }

  /** @param {boolean} [forceText] @param {boolean} [fresh] */
  async function make(forceText = false, fresh = false) {
    if (polling) return;
    const jd = $("#jd").value.trim();
    if (words(jd) < 10) { $("#jdWrap").hidden = false; renderSource(); return setMsg("Paste the full job description first.", "err"); }
    $("#result").innerHTML = "";
    setMsg("");
    draft = null; lastJob = null;
    const r = await send({ type: "startJob", payload: {
      jd, company: $("#company").value.trim(), role: $("#role").value.trim(), url: location.href, mode: "plan",
      source: job?.source || "", confidence: job?.confidence ?? null, force_text: forceText, force: fresh } });
    if (!r.ok) return setMsg(esc(r.error), "err");
    await follow(r.job.id);
  }

  const STEPS = ["Reading the posting", "Matching your experience", "Choosing your points"];
  /** @param {any} j */
  const stepOf = (j) => /** @type {any} */ ({ queued: 0, analyzing: 0, matching: 1, selecting: 2 })[j.state] ?? 3;

  /** Poll the server until the job ends. Safe to call again after the panel or page is reopened.
   * Planning ends in the preview, building ends with the PDF. @param {string} id @param {boolean} [building] */
  async function follow(id, building = false) {
    polling = true;
    let at = -1, r;
    setStage(building ? "build" : "work");
    if (building) $("#editor")?.classList.add("busy");
    else { $("#src").hidden = true; $("#jdWrap").hidden = true; $("#steps").hidden = false; $("#steps").innerHTML = STEPS.map((t) => `<li><span></span>${t}</li>`).join(""); }
    try {
      for (let wait = 150; ; wait = Math.min(700, wait * 1.35)) {
        r = await send({ type: "jobStatus", id, autoDownload: false });   // you check it first, then download
        if (!r.ok) { setMsg(esc(r.error), "err"); break; }
        if (!building && stepOf(r.job) !== at) {
          at = stepOf(r.job);
          [...$("#steps").children].forEach((li, i) => { li.className = i < at ? "done" : i === at ? "now" : ""; li.firstChild.innerHTML = i < at ? ic("check") : i === at ? '<i class="spin"></i>' : ""; });
        }
        if (["completed", "failed", "cancelled"].includes(r.job.state)) break;
        await sleep(wait);
      }
    } finally {
      polling = false;
      $("#steps").hidden = true;
      $("#src").hidden = false;
      $("#editor")?.classList.remove("busy");
      setStage(building && draft ? "edit" : "start");
    }
    if (!r?.ok) return;
    const j = r.job;
    if (j.state === "cancelled") return setMsg("Cancelled.");
    if (j.state === "failed") {
      const e = j.error || {};
      setMsg(esc(e.message || "Something went wrong."), "err");
      if (e.code === "low_confidence") {
        $("#jdWrap").hidden = false;
        $("#result").innerHTML = '<button class="btn2 wide" data-act="force" style="margin-top:12px">It is the full posting. Make it anyway</button>';
      }
      return;
    }
    const res = j.result;
    if (!$("#company").value) $("#company").value = res.company || "";
    if (!$("#role").value) $("#role").value = res.role || "";
    showJob();
    setMsg("");
    $("#src").hidden = true;
    if (res.run_id) showBuilt(j);
    else await showDraft(res.draft_id, res);
  }

  // ------------------------------------------------------------ preview first, then build once
  /** @param {string} t @param {number} n */
  const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
  const SECTION = { experiences: ["Experience", "an experience"], projects: ["Projects", "a project"] };
  /** @type {Set<string>} */ const openItems = new Set();
  let pending = 0, queue = Promise.resolve();

  /** @param {string} id @returns {any} */
  const item = (id) => [...draft.preview.experiences, ...draft.preview.projects].find((i) => i.id === id);
  /** @param {string} id */
  const sectionOf = (id) => (draft.preview.experiences.some((/** @type {any} */ i) => i.id === id) ? "experiences" : "projects");
  /** This entry's unused points that would print well. @param {string} id @returns {any[]} */
  const spare = (id) => (draft.options[sectionOf(id)]?.on_page.find((/** @type {any} */ i) => i.id === id)?.spare || []).filter((/** @type {any} */ o) => !o.blocked);
  /** What could still go on: printable, and not the same work as something already there. @param {string} sec @returns {any[]} */
  const addable = (sec) => (draft.options[sec]?.unused || []).filter((/** @type {any} */ u) => !u.blocked && !u.overlaps.length);

  /** @param {string} id @param {any} [res] */
  async function showDraft(id, res) {
    const r = await send({ type: "draft", id });
    if (!r.ok) return setMsg(esc(r.error), "err");
    draft = r.draft;
    const warnings = ((res && res.warnings) || []).map((/** @type {string} */ w) => esc(w)).join("\n");
    const learned = draft.learned || {};
    const fromEdits = [["added", learned.in], ["left out", learned.out]].filter(([, t]) => t && t.length).map(([w, t]) => `${w} ${t.join(", ")}`).join("; ");
    setMsg(warnings, "warn");
    if (!openItems.size && draft.preview.experiences[0]) openItems.add(draft.preview.experiences[0].id);      // show what's inside one, so it's clear you can open them
    $("#result").innerHTML = `<div id="built"></div>${fromEdits ? `<p class="learned">From your past edits: ${esc(fromEdits)}.</p>` : ""}<div class="editor" id="editor"></div>`;
    setStage("edit");
    renderDraft();
  }

  function status() {
    if (!draft || !$("#lines")) return;
    $("#lines").textContent = pending ? "Saving" : `About ${Math.round(draft.preview.lines_used)} of ${Math.round(draft.preview.budget)} lines`;
    $("#resetDraft").hidden = !draft.changed;
    $("[data-act=build]").disabled = pending > 0;
  }

  function renderDraft() {
    const box = $("#editor");
    if (!box || !draft || box.querySelector("textarea")) return;           // don't take away a box you're typing in
    showMatch();
    status();
    glide(box, "data-key", () => {
      box.innerHTML = Object.entries(SECTION).map(([sec, [label, noun]]) => {
        const rows = draft.preview[sec] || [], more = addable(sec).length;
        if (!rows.length && !more) return "";
        return `<h3>${label}</h3><div class="sec" data-section="${sec}">${rows.map(card).join("")}</div>${more ? `<button class="add" data-act="add" data-section="${sec}" aria-haspopup="menu">${ic("plus")}Add ${noun}</button>` : ""}`;
      }).join("");
    });
  }

  /** A point's text, with the words this job asks for marked. @param {any} b */
  function marked(b) {
    let out = "", at = 0;
    for (const [s, e] of b.marks || []) { if (s < at) continue; out += esc(b.text.slice(at, s)) + `<mark>${esc(b.text.slice(s, e))}</mark>`; at = e; }
    return out + esc(b.text.slice(at));
  }

  /** @param {any} it */
  function card(it) {
    const open = openItems.has(it.id);
    return `<div class="card${open ? " open" : ""}" data-key="${esc(it.id)}"><div class="row1"><button class="grip gi" aria-label="Move ${esc(it.title)}. Use the up and down arrow keys.">${ic("grip")}</button>
        <button class="nm" data-act="toggleItem" aria-expanded="${open}"><b>${esc(it.title)}</b><small>${esc([it.org, plural(it.bullets.length, "point")].filter(Boolean).join(", "))}</small></button>
        <button class="iconbtn" data-act="itemMenu" aria-haspopup="menu" aria-label="Options for ${esc(it.title)}">${ic("dots")}</button></div>
      <div class="fold"><div><ol class="bl" data-item="${esc(it.id)}">${it.bullets.map((/** @type {any} */ b) => `<li data-key="${esc(b.id)}"><button class="grip gb" aria-label="Move this point. Use the up and down arrow keys.">${ic("grip")}</button>
          <button class="tx" data-act="editText" title="Edit the wording">${marked(b)}${b.edited ? ' <span class="edited">edited</span>' : ""}</button>
          <button class="iconbtn" data-act="pointMenu" aria-haspopup="menu" aria-label="Options for this point">${ic("dots")}</button></li>`).join("")}</ol>
        ${spare(it.id).some((o) => !o.same_as) ? `<button class="add" data-act="addPoint" aria-haspopup="menu">${ic("plus")}Add a point</button>` : ""}</div></div></div>`;
  }

  /** Send one change (null undoes them all). They run one after another, so you can keep going. @param {any} body */
  function edit(body) {
    if (!draft || polling) return;
    const id = draft.id;
    pending++;
    if (lastJob) {            // the PDF you built no longer matches
      lastJob = null;
      $("#built").innerHTML = "";
      setStage("edit");
    }
    status();
    queue = queue.then(async () => {
      const r = await send(body ? { type: "draftEdit", id, body } : { type: "draftReset", id });
      pending--;
      if (draft?.id !== id) return;
      if (r.ok) draft = r.draft;
      setMsg(r.ok ? "" : esc(r.error), "err");
      pending ? status() : renderDraft();
    });
  }

  /** @param {HTMLElement} btn @param {string} id */
  function itemMenu(btn, id) {
    const cands = (draft.options[sectionOf(id)]?.unused || []).filter((/** @type {any} */ u) => !u.blocked && u.overlaps.every((/** @type {string} */ o) => o === id));
    menu(btn, [{ label: "Remove from this resume", icon: "x", run: () => edit({ items: [{ out: id, in: null }] }) },
      ...(cands.length ? [{ title: "Replace with" }, { label: "Best fit for this job", icon: "mark", run: () => edit({ items: [{ out: id, in: "any" }] }) },
        ...cands.map((/** @type {any} */ u) => ({ label: u.title, hint: u.org || plural(u.bullets, "point"), run: () => edit({ items: [{ out: id, in: u.id }] }) }))] : [])]);
  }
  /** @param {HTMLElement} btn @param {HTMLElement} li @param {string} from */
  function pointMenu(btn, li, from) {
    const id = li.dataset.key || "", b = item(from).bullets.find((/** @type {any} */ x) => x.id === id);
    const swaps = spare(from).filter((o) => !o.same_as || o.same_as === id);
    menu(btn, [{ label: "Edit the wording", icon: "edit", run: () => openTextEditor(li) },
      ...(b.edited ? [{ label: "Go back to your saved wording", icon: "back", run: () => edit({ texts: { [id]: null } }) }] : []),
      { label: "Remove from this resume", icon: "x", run: () => edit({ bullets: [{ out: id, in: null }] }) },
      ...(swaps.length ? [{ title: "Use this instead" }, ...swaps.map((o) => ({ label: cut(o.text, 110), hint: o.same_as ? "Another wording of it" : "", run: () => edit({ bullets: [{ out: id, in: o.id }] }) }))] : [])]);
  }
  /** @param {HTMLElement} btn @param {string} sec */
  function addMenu(btn, sec) {
    menu(btn, [{ label: "Best fit for this job", icon: "mark", run: () => edit({ add: [{ section: sec, in: "any" }] }) }, "-",
      ...addable(sec).map((u) => ({ label: u.title, hint: u.org || plural(u.bullets, "point"), run: () => edit({ add: [{ section: sec, in: u.id }] }) }))], { align: "left" });
  }
  /** @param {HTMLElement} btn @param {string} id */
  function addPointMenu(btn, id) {
    menu(btn, [{ label: "Best fit for this job", icon: "mark", run: () => edit({ add_bullets: [{ item: id, in: "any" }] }) }, "-",
      ...spare(id).filter((o) => !o.same_as).map((o) => ({ label: cut(o.text, 110), run: () => edit({ add_bullets: [{ item: id, in: o.id }] }) }))], { align: "left" });
  }
  /** @param {HTMLElement} btn */
  function moreMenu(btn) {
    const run = lastJob?.result.run_id;
    menu(btn, [{ label: "Open Resumax", icon: "doc", run: () => send({ type: "openApp" }) },
      ...(run ? [{ label: "Open this PDF", icon: "doc", run: () => send({ type: "openRun", runId: run, kind: "pdf" }) }, { label: "Edit in Overleaf", hint: "Opens overleaf.com with this resume", icon: "edit", run: () => send({ type: "openRun", runId: run, kind: "overleaf" }) }] : []),
      ...(draft && !polling ? [{ label: "Start over", hint: "Read the posting and pick again", icon: "back", run: startOver }] : []), "-",
      { label: "Hide on this site", icon: "x", run: hideSite }]);
  }
  function startOver() {
    draft = lastJob = null;
    openItems.clear();
    $("#match").hidden = true;
    make(false, true);
  }
  async function hideSite() {
    if (!alive()) return teardown();
    const { hiddenSites = [] } = await chrome.storage.local.get("hiddenSites");
    await chrome.storage.local.set({ hiddenSites: [...new Set([...hiddenSites, location.hostname])] });
    closePanel();
    hide();
  }

  async function build() {
    if (!draft || polling || pending) return;
    setMsg("");
    const r = await send({ type: "draftBuild", id: draft.id, url: location.href });
    if (!r.ok) return setMsg(esc(r.error), "err");
    await follow(r.job.id, true);
  }

  /** @param {any} j */
  async function showBuilt(j) {
    lastJob = j;
    const res = j.result, sc = res.scorecard || {}, fc = res.fit_changes || { dropped: [], added: [] };
    const notes = [...(fc.dropped.length ? [`To fit one page, this was left out: ${fc.dropped.map((/** @type {any} */ b) => `“${cut(b.text, 60)}”`).join(", ")}.`] : []),
      ...(fc.added.length ? [`${plural(fc.added.length, "point")} ${fc.added.length === 1 ? "was" : "were"} added to fill the page.`] : []), ...(sc.one_page ? [] : ["This came out longer than one page."]), ...(res.warnings || [])];
    setMsg(notes.map(esc).join("\n"), "warn");
    if (!$("#built")) $("#result").innerHTML = '<div id="built"></div>';
    $("#built").innerHTML = `<div class="done-card"><canvas width="440" height="569" data-act="openPdf" role="img" aria-label="Your resume. Click to open the PDF."></canvas><div><b>${sc.one_page ? "Ready, on one page" : "Ready"}</b><span class="file">${esc(res.filename)}</span><button class="link" data-act="openPdf">Open the PDF</button></div></div>`;
    setStage("built");
    $(".scroll").scrollTop = 0;
    const p = await send({ type: "page", runId: res.run_id });          // drawn, not linked, so the site's rules can't block it
    const c = $("#built canvas");
    if (p.ok && c && lastJob === j) {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(p.base64), (x) => x.charCodeAt(0))], { type: "image/png" }));
      c.width = img.width; c.height = img.height;
      c.getContext("2d").drawImage(img, 0, 0);
    }
  }

  /** @param {HTMLElement} li */
  function openTextEditor(li) {
    const id = li.dataset.key || "", btn = /** @type {HTMLElement} */ (li.querySelector(".tx"));
    const b = [...draft.preview.experiences, ...draft.preview.projects].flatMap((i) => i.bullets).find((x) => x.id === id);
    if (!b || li.querySelector("textarea")) return;
    const ta = Object.assign(document.createElement("textarea"), { value: b.raw, maxLength: 400, rows: 1 });
    ta.setAttribute("aria-label", "Wording for this resume only");
    const tip = Object.assign(document.createElement("small"), { className: "tip", textContent: "Only this resume changes. Enter saves, Esc cancels." });
    const fit = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 3 + "px"; };
    btn.hidden = true;
    btn.after(ta, tip);
    fit();
    ta.focus();
    let over = false;
    const close = (/** @type {boolean} */ keep) => {
      if (over) return;
      over = true;
      const text = ta.value.trim();
      ta.remove(); tip.remove(); btn.hidden = false;
      if (keep && text && text !== b.raw) { btn.textContent = text.replace(/\*\*/g, ""); edit({ texts: { [id]: text } }); } else renderDraft();
    };
    ta.addEventListener("input", fit);
    ta.addEventListener("blur", () => close(true));
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); close(true); }
      if (e.key === "Escape") close(false);
    });
  }

  async function attach() {
    const input = findResumeInput();
    if (!input || !lastJob) return setMsg("No resume upload box found on this page.", "err");
    const r = await send({ type: "pdfBytes", runId: lastJob.result.run_id });
    if (!r.ok) return setMsg(esc(r.error), "err");
    const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    const file = new File([bytes], lastJob.result.filename, { type: "application/pdf" });
    const dt = new DataTransfer();
    dt.items.add(file);
    try {
      input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      setMsg("Attached. Check that the form shows it. Nothing was submitted.");
      const a = $('[data-act="attach"]');
      if (a) { a.innerHTML = ic("check") + "Attached"; a.disabled = true; }
    } catch {
      setMsg("This site blocked attaching. Upload the downloaded file by hand.", "err");
    }
  }

  /** @param {Event} e */
  async function onClick(e) {
    const el = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (e.target).closest("[data-act]"));
    const act = el?.dataset.act;
    if (!act) return;
    const of = /** @type {HTMLElement | null} */ (el.closest(".card"))?.dataset.key || "";
    if (act === "toggle") panel().hidden ? openPanel() : closePanel();
    if (act === "close") closePanel();
    if (act === "more") moreMenu(el);
    if (act === "make") make();
    if (act === "force") make(true);
    if (act === "cancel" && polling) {
      /** @type {HTMLButtonElement} */ (el).disabled = true;
      el.textContent = "Cancelling";
      const a = await send({ type: "activeJob" });
      if (a.active) await send({ type: "cancelJob", id: a.active.id });
    }
    if (act === "attach") attach();
    if (act === "download" && lastJob) {
      const r = await send({ type: "download", id: lastJob.id });
      if (!r.ok) return setMsg(esc(r.error), "err");
      el.innerHTML = ic("check") + "Downloaded";
      setTimeout(() => { if (el.isConnected) el.innerHTML = ic("down") + "Download PDF"; }, 2500);
    }
    if (act === "build") build();
    if (act === "resetDraft") edit(null);
    if (act === "toggleItem") {
      const open = !openItems.has(of);
      open ? openItems.add(of) : openItems.delete(of);
      el.closest(".card")?.classList.toggle("open", open);
      el.setAttribute("aria-expanded", String(open));
    }
    if (draft && !polling) {
      if (act === "itemMenu") itemMenu(el, of);
      if (act === "pointMenu") pointMenu(el, /** @type {HTMLElement} */ (el.closest("li")), of);
      if (act === "add") addMenu(el, el.dataset.section || "");
      if (act === "addPoint") addPointMenu(el, of);
      if (act === "editText") openTextEditor(/** @type {HTMLElement} */ (el.closest("li")));
    }
    if (act === "openPdf" && lastJob) send({ type: "openRun", runId: lastJob.result.run_id, kind: "pdf" });
    if (act === "openApp") send({ type: "openApp" });
    if (act === "editJd") { $("#jdWrap").hidden = !$("#jdWrap").hidden; renderSource(); }
    if (act === "dismiss") { dismissedUrl = location.href; hide(); }
  }

  // ------------------------------------------------------------ when to show
  /** The panel is open: you're using it, so nothing closes or hides it automatically. */
  const panelOpen = () => !!host && !panel().hidden;

  async function check() {
    if (!alive()) return teardown();
    const { showButton = true, hiddenSites = [] } = await chrome.storage.local.get(["showButton", "hiddenSites"]);
    if (!showButton || hiddenSites.includes(location.hostname) || dismissedUrl === location.href) {
      if (!panelOpen()) hide();   // opened by hand (toolbar button): it stays even where the button is hidden
      return;
    }
    const isJob = looksLikeJobPage();
    if (isJob && !visible) show();
    if (!isJob && visible && !panelOpen() && !polling) hide();
    if (isJob) {
      const j = extractJob();
      if (j.jd.length >= 200 && j.confidence >= 0.6) send({ type: "rememberJob", job: { ...j, url: location.href } });
    }
  }

  function resetPanel() {
    $("#company").value = ""; $("#role").value = ""; $("#jd").value = ""; $("#result").innerHTML = ""; $("#steps").hidden = true; $("#src").hidden = false; $("#match").hidden = true;
    setMsg(""); lastJob = null; job = null; draft = null; openItems.clear();
    showJob();
    setStage("start");
  }

  function onUrlChange() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    checks = 0;
    if (panelOpen()) {
      // Many job sites rewrite their address on their own (tracking or scroll parameters). Never close the
      // panel for that. If it's idle, look again shortly: a different posting (e.g. a LinkedIn job switch)
      // gets loaded into the open panel; the same posting is left alone. Mid-job or mid-edit: untouched.
      if (!polling && !draft && !lastJob) setTimeout(refreshPosting, 700);
      return;
    }
    if (host && !polling) { resetPanel(); closePanel(); }
    check();
  }

  async function refreshPosting() {
    if (!panelOpen() || polling || draft || lastJob) return;
    const j = extractJob();
    if (j.jd.length < 200 || j.jd.trim() === $("#jd").value.trim()) return;   // nothing new to read here
    resetPanel();
    openPanel();
  }

  // Single-page sites (LinkedIn, Workday, Simplify) change the URL and render late: watch the DOM,
  // debounced, instead of polling on a timer.
  let timer = 0;
  const schedule = (ms = 400) => { clearTimeout(timer); timer = /** @type {any} */ (setTimeout(() => { onUrlChange(); if (!visible) check(); }, ms)); };
  let checks = 0;
  const observer = new MutationObserver(() => {
    if (!alive()) return teardown();
    // some sites re-render the whole document and drop anything they didn't create: put the widget back
    if (host && visible && !host.isConnected) document.documentElement.appendChild(host);
    if (location.href !== lastUrl || (!visible && checks++ < 40)) schedule();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  addEventListener("popstate", () => schedule(50));
  /** @type {any} */ const nav = /** @type {any} */ (window).navigation;
  if (nav?.addEventListener) nav.addEventListener("navigatesuccess", () => schedule(150));
  chrome.storage.onChanged.addListener((c) => { if (c.showButton || c.hiddenSites) check(); });
  // the toolbar popup asks the page to open the panel (no "scripting" permission needed)
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || msg?.type !== "openPanel") return false;
    dismissedUrl = "";
    show();
    if (panel().hidden) openPanel();
    reply({ ok: true });
    return false;
  });
  onUrlChange();
})();
