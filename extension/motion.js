// @ts-check
// Small pieces of movement shared by Resumax's web page and the extension's panel: lists that glide when they
// change, dragging to reorder (mouse, touch, pen or arrow keys), and menus. Works inside a shadow root too.
"use strict";

/** @param {any} s @returns {string} */
const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** An icon from the page's <symbol> list. @param {string} name */
const ic = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
/** @param {number} ms @returns {Promise<void>} */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.2,.8,.2,1)";

/** @param {any} el @param {Keyframe[]} frames */
const animate = (el, frames, ms = 220) => (calm() || !el?.animate ? null : el.animate(frames, { duration: ms, easing: EASE }));

/** Redraw a list and let everything that stayed glide to its new place; new things fade in. */
function glide(box, key, redraw) {
  const id = (el) => el.getAttribute(key);
  const was = new Map([...box.querySelectorAll(`[${key}]`)].map((el) => [id(el), el.getBoundingClientRect()]));
  redraw();
  if (!was.size || calm()) return;
  for (const el of [...box.querySelectorAll(`[${key}]`)]) {
    const now = el.getBoundingClientRect(), old = was.get(id(el));
    if (!now.height) continue;
    if (!old) animate(el, [{ opacity: 0, transform: "scale(.98)" }, { opacity: 1, transform: "none" }], 260);
    else if (old.height) {
      // a point inside an entry that moved already travels with it
      const host = el.parentElement.closest(`[${key}]`), h0 = host && was.get(id(host)), h1 = host && host.getBoundingClientRect();
      const dy = old.top - now.top - (h0 ? h0.top - h1.top : 0);
      if (Math.abs(dy) > 1) animate(el, [{ transform: `translateY(${dy}px)` }, { transform: "none" }], 280);
    }
  }
}

// ---------------------------------------------------------------- drag to reorder
/** Drag rows by their handle (mouse, touch or pen), or focus the handle and use the arrow keys.
 * done(ids, box) gets the new order; ids come from the `key` attribute.
 * @param {any} root
 * @param {{item: string, handle: string, key: string, done: (ids: string[], box: any, el: any) => void, ready?: () => boolean, say?: (text: string) => void}} opts */
function sortable(root, { item, handle, key, done, ready = () => true, say = (_) => {} }) {
  const rowsOf = (el) => [...el.parentElement.children].filter((x) => x.matches(item) && !x.hidden);
  const finish = (box, rows, from, to, focus) => {
    const el = rows[from], order = rows.slice();
    order.splice(to, 0, order.splice(from, 1)[0]);
    const next = order[to + 1];
    next ? box.insertBefore(el, next) : order[to - 1].after(el);
    const id = el.getAttribute(key);
    say(`Moved to position ${to + 1} of ${rows.length}`);
    done(order.map((x) => x.getAttribute(key)), box, el);
    if (focus) root.querySelector(`[${key}="${CSS.escape(id)}"] ${handle}`)?.focus();
  };
  root.addEventListener("keydown", (e) => {
    const h = e.target.closest(handle);
    if (!h || !["ArrowUp", "ArrowDown"].includes(e.key) || !ready()) return;
    e.preventDefault();
    const el = h.closest(item), box = el.parentElement, rows = rowsOf(el), from = rows.indexOf(el);
    const to = from + (e.key === "ArrowUp" ? -1 : 1);
    if (to < 0 || to >= rows.length) return;
    const was = rows.map((x) => x.getBoundingClientRect().top);
    finish(box, rows, from, to, true);
    rows.forEach((x, i) => { if (!x.isConnected) return; const dy = was[i] - x.getBoundingClientRect().top; if (dy) animate(x, [{ transform: `translateY(${dy}px)` }, { transform: "none" }], 200); });
  });
  root.addEventListener("pointerdown", (e) => {
    const h = e.target.closest(handle);
    if (!h || e.button || !ready()) return;
    const el = h.closest(item), box = el.parentElement, rows = rowsOf(el), from = rows.indexOf(el);
    if (rows.length < 2) return;
    e.preventDefault();
    h.focus({ preventScroll: true });
    let scroller = box;
    while (scroller && scroller !== document.documentElement && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    scroller ||= document.documentElement;
    const rects = rows.map((x) => x.getBoundingClientRect()), y0 = e.clientY, s0 = scroller.scrollTop;
    const step = rects[from].height + Math.max(0, rects[1].top - rects[0].bottom);
    let to = from, y = y0, on = false, raf = 0;
    const place = () => {
      const dy = Math.max(rects[0].top - rects[from].top - 14, Math.min(rects.at(-1).bottom - rects[from].bottom + 14, y - y0 + scroller.scrollTop - s0));
      const top = rects[from].top + dy, bottom = rects[from].bottom + dy;
      to = from;
      while (to + 1 < rows.length && bottom > rects[to + 1].top + rects[to + 1].height / 2) to++;
      if (to === from) while (to > 0 && top < rects[to - 1].top + rects[to - 1].height / 2) to--;
      el.style.transform = `translateY(${dy}px)`;
      rows.forEach((x, i) => { if (x !== el) x.style.transform = from < i && i <= to ? `translateY(${-step}px)` : to <= i && i < from ? `translateY(${step}px)` : ""; });
    };
    const scroll = () => {      // near an edge, the list scrolls by itself
      const r = scroller === document.documentElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
      const by = y < r.top + 48 ? -9 : y > r.bottom - 48 ? 9 : 0;
      if (by) { scroller.scrollTop += by; place(); }
      raf = requestAnimationFrame(scroll);
    };
    const move = (ev) => {
      y = ev.clientY;
      if (!on) {
        if (Math.abs(y - y0) < 4) return;
        on = true;
        box.classList.add("sorting");
        el.classList.add("lifted");
        raf = requestAnimationFrame(scroll);
      }
      place();
    };
    const end = async (ev) => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); removeEventListener("keydown", stop, true);
      cancelAnimationFrame(raf);
      if (!on) return;
      if (ev.type !== "pointerup") { to = from; rows.forEach((x) => (x.style.transform = "")); }
      const land = to > from ? rects[to].bottom - rects[from].bottom : rects[to].top - rects[from].top;
      el.classList.add("landing");
      el.style.transform = `translateY(${land}px)`;
      await sleep(calm() ? 0 : 160);
      box.classList.remove("sorting");
      el.classList.remove("lifted", "landing");
      rows.forEach((x) => (x.style.transform = ""));
      if (to !== from) finish(box, rows, from, to, false);
    };
    const stop = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); end(ev); } };
    addEventListener("pointermove", move); addEventListener("pointerup", end); addEventListener("pointercancel", end); addEventListener("keydown", stop, true);
  });
}

// ---------------------------------------------------------------- menus
/** items: {label, hint?, icon?, checked?, danger?, disabled?, run} | {title} | "-" @param {any} anchor @param {any[]} items */
function menu(anchor, items, { align = "right" } = {}) {
  const home = anchor.closest(".wrap") || document.body;      // .wrap: the extension's panel
  const already = home.querySelector(".menu");
  if (already) { const same = already.anchor === anchor; already.close(); if (same) return; }
  const el = /** @type {any} */ (document.createElement("div"));
  el.className = "menu";
  el.setAttribute("role", "menu");
  el.innerHTML = items.map((it, i) => it === "-" ? "<hr>" : it.title ? `<div class="mt">${escHtml(it.title)}</div>`
    : `<button type="button" role="${"checked" in it ? "menuitemcheckbox" : "menuitem"}" ${"checked" in it ? `aria-checked="${!!it.checked}"` : ""} data-i="${i}" class="${it.danger ? "danger" : ""}" ${it.disabled ? "disabled" : ""}>
      ${it.icon ? ic(it.icon) : ""}<span>${escHtml(it.label)}${it.hint ? `<small>${escHtml(it.hint)}</small>` : ""}</span>${"checked" in it ? `<span class="ck">${it.checked ? ic("check") : ""}</span>` : ""}</button>`).join("");
  home.append(el);
  const a = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  const below = innerHeight - a.bottom - 14, up = below < Math.min(h, 240) && a.top > below;
  el.style.maxHeight = Math.max(140, up ? a.top - 14 : below) + "px";
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, align === "left" ? a.left : a.right - w)) + "px";
  el.style.top = (up ? a.top - 6 - Math.min(h, a.top - 14) : a.bottom + 6) + "px";
  el.style.transformOrigin = `${align === "left" ? "left" : "right"} ${up ? "bottom" : "top"}`;
  animate(el, [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }], 140);
  const opts = /** @type {HTMLElement[]} */ ([...el.querySelectorAll("button:not(:disabled)")]);
  el.anchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  const away = (e) => { if (![el, anchor].some((x) => e.composedPath().includes(x))) el.close(); };
  const gone = (e) => { if (!e.composedPath().includes(el)) el.close(); };
  el.close = (focus) => {
    el.remove(); anchor.removeAttribute("aria-expanded");
    removeEventListener("pointerdown", away, true); removeEventListener("scroll", gone, true); removeEventListener("resize", el.close);
    if (focus) anchor.focus();
  };
  addEventListener("pointerdown", away, true); addEventListener("scroll", gone, true); addEventListener("resize", el.close);
  el.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; el.close(true); items[+b.dataset.i].run(); });
  el.addEventListener("keydown", (e) => {
    const at = opts.indexOf(el.getRootNode().activeElement);
    const go = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: opts.length - 1 }[e.key];
    if (go !== undefined) { e.preventDefault(); opts[(go + opts.length) % opts.length]?.focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); el.close(true); }
    else if (e.key.length === 1) opts.slice(at + 1).concat(opts).find((b) => b.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()))?.focus();
  });
  opts[0]?.focus({ preventScroll: true });
}
