// Small shared pieces for the web page: talking to the server, messages and dialogs.
// Dragging, menus and motion are in motion.js, which the extension uses too.
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const TOKEN = document.querySelector('meta[name="rt-token"]').content;
const esc = escHtml;
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
const say = (text) => { $("#live").textContent = ""; requestAnimationFrame(() => ($("#live").textContent = text)); };

// a company's letter on a colour that's always the same for that company
const TINTS = 6;
const tint = (name) => [...(name || "?")].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS;
const mono = (name, extra = "") => `<span class="mono t${tint(name)} ${extra}" aria-hidden="true">${esc((String(name || "").match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase())}</span>`;

class ApiError extends Error {
  constructor(message, status, errors = [], code = "") { super(message); this.status = status; this.errors = errors; this.code = code; }
}
async function api(path, opts = {}) {
  let r;
  try { r = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", "X-RT-Token": TOKEN, ...(opts.headers || {}) } }); }
  catch { throw new ApiError("Resumax isn't running. Start it again, then try once more.", 0); }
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
const post = (path, body) => api(path, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

// ---------------------------------------------------------------- screens
/** Swap screens, moving the element named `sheet` from one to the other where the browser can. */
function morph(change) {
  if (!document.startViewTransition || calm() || document.visibilityState !== "visible") return change();
  const t = document.startViewTransition(change);
  t.ready.catch(() => {});
  return t.updateCallbackDone;
}

// ---------------------------------------------------------------- short messages, with an optional Undo
let toastTimer = 0;
function toast(text, action, run) {
  const t = $("#toast");
  clearTimeout(toastTimer);
  t.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button">${esc(action)}</button>` : ""}`;
  t.className = "on";
  const hide = () => (t.className = "");
  if (action) $("button", t).onclick = () => { hide(); run(); };
  toastTimer = setTimeout(hide, action ? 7000 : 3200);
}

// ---------------------------------------------------------------- dialogs
/** Opens a dialog; anything with data-close closes it. Returns the element. */
function dialog(html, cls = "") {
  const d = $("#dialog");
  d.className = cls;
  d.innerHTML = html;
  if (!d.open) d.showModal();
  return d;
}
$("#dialog").addEventListener("click", (e) => { if (e.target.id === "dialog" || e.target.closest("[data-close]")) $("#dialog").close(); });

/** Grow or shrink a text box to fit what's in it. */
const fitText = (ta) => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };

/** Two clicks on the same button to go ahead (no browser pop-ups). */
function confirmInline(btn, msg) {
  if (btn.dataset.armed) return true;
  const old = btn.innerHTML;
  btn.dataset.armed = "1";
  btn.textContent = "Click again to confirm";
  btn.title = msg;
  setTimeout(() => { if (!btn.isConnected) return; btn.innerHTML = old; btn.removeAttribute("title"); delete btn.dataset.armed; }, 3000);
  return false;
}
