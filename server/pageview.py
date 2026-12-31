"""The finished page as the web page shows it: a picture of the PDF, plus where the words the job asked for are.

Pictures are made once per run and kept in its folder (page-<width>.png). Nothing here changes a resume.
"""
from __future__ import annotations

import io
import re
import threading
from pathlib import Path

import pdfplumber

import lexicon

WIDTHS = (440, 1600)               # a list thumbnail, and the full page on a sharp screen
_lock = threading.Lock()           # the PDF renderer isn't thread-safe


def picture(run_dir: Path, pdf: Path, width: int) -> Path:
    """The first page as a PNG, at the closest supported width that's big enough."""
    width = next((w for w in WIDTHS if w >= width), WIDTHS[-1])
    out = run_dir / f"page-{width}.png"
    with _lock:
        if out.exists() and out.stat().st_mtime >= pdf.stat().st_mtime:
            return out
        import pypdfium2                       # comes with pdfplumber
        doc = pypdfium2.PdfDocument(str(pdf))
        try:
            page = doc[0]
            img = page.render(scale=width / page.get_width()).to_pil().convert("L" if width == WIDTHS[0] else "RGB")
        finally:
            doc.close()
        tmp = out.with_suffix(".tmp")
        img.save(tmp, "PNG", compress_level=6)
        tmp.replace(out)
    return out


def _lines(words: list[dict]) -> list[list[dict]]:
    rows: list[list[dict]] = []
    for w in sorted(words, key=lambda w: (w["bottom"], w["x0"])):
        if rows and abs(rows[-1][0]["bottom"] - w["bottom"]) < 3:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w["x0"]) for r in rows]


def marks(pdf: Path, skills: list[str]) -> list[dict]:
    """Where each asked-for skill is named on the first page, as fractions of the page."""
    want = set(skills)
    with pdfplumber.open(io.BytesIO(pdf.read_bytes())) as doc:
        page = doc.pages[0]
        w, h = float(page.width), float(page.height)
        words = page.extract_words(x_tolerance=1.5, keep_blank_chars=False)
    out = []
    for row in _lines(words):
        text, at = "", []
        for word in row:
            text += " " if text else ""
            at.append((len(text), len(text) + len(word["text"]), word))
            text += word["text"]
        if "@" in text:                        # the contact line names sites, not skills
            continue
        for skill, start, end in lexicon.skill_spans(text):
            if skill not in want:
                continue
            for s, e, word in at:              # one mark per word, so wide gaps between words stay clean
                if s >= end or e <= start:
                    continue
                per = (word["x1"] - word["x0"]) / max(1, e - s)
                # don't paint the comma or bracket stuck to the word
                left, right = max(s, start), min(e, end)
                out.append({"skill": skill, "x": round((word["x0"] + per * (left - s)) / w, 4),
                            "y": round(word["top"] / h, 4), "w": round(per * (right - left) / w, 4),
                            "h": round((word["bottom"] - word["top"]) / h, 4)})
    return out


def needs(meta: dict, names: dict[str, str]) -> dict:
    """What the job asks for, split into: on the page (and where), left off, and not in your experience."""
    sc = meta.get("scorecard") or {}
    reqs = list(dict.fromkeys(r["skill"] for r in (meta.get("analysis") or {}).get("requirements") or []))
    covered = set(sc.get("covered") or [])
    where: dict[str, list[str]] = {}
    for b in meta.get("bullet_scores") or []:
        for s in b.get("covers") or []:
            where.setdefault(s, []).append(names.get(b["item"], b["item"]))
    for p in meta.get("provenance") or []:
        for s in lexicon.find_skills(re.sub(r"\\[a-z]+\{|[{}\\]", "", p.get("text") or p.get("source") or "")):
            where.setdefault(s, []).append(names.get(p["item_id"], p["item_id"]))
    for g in (meta.get("selection") or {}).get("skills") or []:
        for i in g["items"]:
            where.setdefault(lexicon.canonical(i) or i, []).append("Skills")
    missing = set(sc.get("unsupported") or [])
    full = len(sc.get("unsupported") or []) >= 12      # the scorecard lists at most 12
    left = [r for r in reqs if r not in covered]
    return {"total": len(reqs),
            "shown": [{"skill": r, "where": list(dict.fromkeys(where.get(r, [])))[:3]} for r in reqs if r in covered],
            "left_off": [r for r in left if r not in missing and not full],
            "missing": [r for r in left if r in missing or full]}
