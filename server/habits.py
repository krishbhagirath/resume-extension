"""Learns which experiences and projects you like from the changes you make to previews.

Every resume you edited is already logged in output/picks.jsonl (the plan Resumax started from, what you
ended up with, and what you changed). For each item this counts, over the postings you edited:

  added    you put it on by name
  kept     Resumax picked it and it was still there when you built the PDF
  removed  you took it off

  pull   = (added + kept - removed) / (added + kept + removed + PRIOR)       between -1 and 1
  factor = e^(STRENGTH * pull)     multiplies the item's value when the page is planned (about 0.2x to 5x)

PRIOR keeps a single edit to a nudge. Nothing is ruled out: an item you usually remove still gets in when it
fits a posting much better than the rest. Items pinned in your bank, and changes you make to a preview, always win.

Checked by replaying 41 real edited postings in date order, learning only from the earlier ones. On the later half,
wrong picks per resume fell from 2.05 to 0.90 and missed items from 2.52 to 1.71. Results level off above a strength
of 1.6; scoring by similar kinds of job instead didn't help. Single points aren't learned: too few edits to go on.

Each draft and run keeps the pulls it was planned with, so later edits never change an existing preview.
On/off and "forget" are kept in output/learning.json. Your edits themselves are never deleted.
"""
from __future__ import annotations

import json
import math
import threading
from datetime import datetime
from pathlib import Path

STRENGTH = 1.6
PRIOR = 3
SOURCES = ("edit", "swap")    # changes you made by hand; A/B picks and judge scores don't name items
_lock = threading.Lock()
_cache: dict[str, tuple] = {}


def _state_file(out: Path) -> Path:
    return out / "learning.json"


def state(out: Path) -> dict:
    """{"on": bool, "forget": {item id or "*": time}}. A missing or broken file means on, nothing forgotten."""
    try:
        d = json.loads(_state_file(out).read_text(encoding="utf-8"))
        return {"on": bool(d.get("on", True)), "forget": {str(k): str(v) for k, v in (d.get("forget") or {}).items()}}
    except (OSError, ValueError, AttributeError):
        return {"on": True, "forget": {}}


def update(out: Path, on: bool | None = None, forget: str | None = None) -> dict:
    """Turn learning on or off, or forget what was learned so far about one item ("*" = everything)."""
    with _lock:
        s = state(out)
        if on is not None:
            s["on"] = on
        if forget:
            now = datetime.now().isoformat(timespec="seconds")
            s["forget"] = {"*": now} if forget == "*" else {**s["forget"], forget: now}
        f = _state_file(out)
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(s, indent=1), encoding="utf-8")
        tmp.replace(f)
    return s


def _changes(row: dict) -> list[dict]:
    swap = row.get("swap") or {}
    found = row.get("changes") or swap.get("changes") or ([swap] if swap else [])
    return [c for c in found if isinstance(c, dict) and c.get("kind") == "item"]


def _items(side: dict) -> set[str]:
    return {i for ids in (side.get("items") or {}).values() for i in ids}


def _rows(out: Path) -> list[dict]:
    """The logged edits, trimmed to what's needed here. Re-read only when the log changes."""
    f = out / "picks.jsonl"
    try:
        st = f.stat()
    except OSError:
        return []
    key = (st.st_mtime_ns, st.st_size)
    hit = _cache.get(str(f))
    if hit and hit[0] == key:
        return hit[1]
    rows = []
    for line in f.read_text(encoding="utf-8").splitlines():
        try:
            r = json.loads(line)
            if r.get("source") not in SOURCES:
                continue
            ch = _changes(r)
            rows.append({"ts": r["ts"], "posting": r.get("posting_hash") or r["ts"],
                         "before": _items(r["a"]), "after": _items(r["b"]),
                         "outs": {c.get("out") for c in ch},
                         "ins": {c.get("in") for c in ch if c.get("chosen") == "you"}})
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    _cache[str(f)] = (key, rows)
    return rows


def counts(out: Path) -> dict[str, dict]:
    """item id -> {"added", "kept", "removed"}: how many postings you did each on. A posting you came back to
    counts once, from where it started to where it ended up."""
    forget = state(out)["forget"]
    since = forget.get("*", "")
    postings: dict[str, list[dict]] = {}
    for r in _rows(out):
        if r["ts"] > since:
            postings.setdefault(r["posting"], []).append(r)
    tally: dict[str, dict] = {}
    for rows in postings.values():
        before, after = rows[0]["before"], rows[-1]["after"]
        outs = set().union(*[r["outs"] for r in rows])
        ins = set().union(*[r["ins"] for r in rows])
        for kind, ids in (("removed", (before - after) & outs), ("added", (after - before) & ins),
                          ("kept", before & after)):
            for i in ids:
                if rows[-1]["ts"] > forget.get(i, ""):
                    tally.setdefault(i, {"added": 0, "kept": 0, "removed": 0})[kind] += 1
    return tally


def pull(c: dict) -> float:
    up, down = c["added"] + c["kept"], c["removed"]
    return round((up - down) / (up + down + PRIOR), 3)


def pulls(out: Path) -> dict[str, float]:
    """What to plan the next resume with: item id -> pull. Empty when learning is off."""
    if not state(out)["on"]:
        return {}
    return {i: p for i, c in counts(out).items() if (p := pull(c))}


def factor(p: float) -> float:
    return math.exp(STRENGTH * max(-1.0, min(1.0, p)))


def apply(items: dict, learned: dict[str, float]) -> dict:
    """The planner's item info with each item's value scaled by what was learned about it."""
    out = {}
    for iid, info in items.items():
        f = factor(learned.get(iid, 0.0))
        out[iid] = info if f == 1.0 else {**info, "kind_factor": info["kind_factor"] * f,
                                          "anchor": info.get("anchor", 0.0) * f}
    return out
