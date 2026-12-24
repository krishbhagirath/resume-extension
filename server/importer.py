"""Turn an existing resume PDF into draft experience-bank records for you to confirm:
contact details, education, experiences, projects and skills.

Nothing is saved automatically: the web page shows the drafts and you pick what to add.
Bold text is kept as \\textbf{} so your emphasis carries over.
"""
from __future__ import annotations

import io
import re

import pdfplumber

SECTION_RE = {
    "experiences": r"^(work |professional |relevant |technical |research |industry )?experiences?\b|^(work|employment) history$|employment|internships?$",
    "projects": r"^(technical |personal |selected |academic |side |key )*projects?$",
    "education": r"^education( (and|&) \w+)?$",
    "skills": r"^(technical |core |key )?skills|technologies$|^core competencies$",
    "leadership": r"^(leadership|activities|extracurriculars?|volunteer(ing)?)",
    # recognised so their lines don't end up inside the item above them, but not imported
    "skip": r"^((professional |career )?(summary|objective|profile)|about( me)?|awards?|hono(u)?rs|certifications?|certificates|"
            r"publications?|interests|hobbies|references|languages|(relevant )?coursework)( (and|&) \w+)?$",
}
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE_RE = re.compile(r"(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}")
SITE_RE = re.compile(r"\b(?:https?://)?((?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|me|ca|co|app|ai|tech|edu|uk|xyz|page|site)(?:/[\w\-./%~]*)?)", re.I)
PLACE_RE = re.compile(r"\b([A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,2}, ?(?:[A-Z]{2}|[A-Z][a-z]+(?: [A-Z][a-z]+)?))\b")
BULLET_RE = re.compile(r"^\s*(?:[•●◦▪■○‣▸►➢·\uf0b7\uf0a7\uf0d8\-–*]\s*|o\s+(?=[A-Z]))")
LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "’": "'", "“": '"', "”": '"', "\u00a0": " "}
DATE_RE = re.compile(r"((jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+)?(19|20)\d\d\s*([-–—]|to)\s*"
                     r"(((jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+)?(19|20)\d\d|present|current)", re.I)


def _lines(pdf_bytes: bytes) -> list[dict]:
    """Lines with text (bold runs wrapped in \\textbf{}), x position and whether the line starts with a bullet."""
    out = []
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        for page in pdf.pages:
            # group characters into lines by vertical centre (bullet glyphs and symbols such as
            # the degree sign sit higher or lower than the text around them)
            rows: list[list] = []
            for ch in sorted(page.chars, key=lambda c: (c["top"] + c["bottom"]) / 2):
                mid = (ch["top"] + ch["bottom"]) / 2
                if rows and abs(mid - rows[-1][0]) <= 3.5:
                    rows[-1][1].append(ch)
                else:
                    rows.append([mid, [ch]])
            for _mid, row in rows:
                chars = sorted(row, key=lambda c: c["x0"])
                text, bold_open, prev = "", False, None
                for c in chars:
                    if prev is not None and c["x0"] - prev["x1"] > c["size"] * 4:
                        text += " \t "  # column gap (right-aligned dates / locations)
                    elif prev is not None and c["x0"] - prev["x1"] > c["size"] * 0.25:
                        text += " "
                    bold = bool(re.search(r"bold|bx|black|heavy", c["fontname"], re.I))
                    if bold != bold_open and c["text"].strip():
                        text += "\\textbf{" if bold else "}"
                        bold_open = bold
                    text += c["text"]
                    prev = c
                if bold_open:
                    text += "}"
                text = re.sub(r"\\textbf\{(\s*)\}", r"\1", text)
                text = re.sub(r"(\s+)\}", r"}\1", text)                 # spaces belong outside the bold
                text = re.sub(r"\(cid:\d+\)", "", text)                # icons with no text behind them
                for a, b in LIGATURES.items():
                    text = text.replace(a, b)
                text = text.strip()
                if text:
                    out.append({"text": text, "x": chars[0]["x0"], "x1": chars[-1]["x1"], "bullet": bool(BULLET_RE.match(re.sub(r"\\textbf\{", "", text)))})
    return out


def _mark_unmarked_bullets(lines: list[dict]) -> None:
    """Some PDFs draw bullet dots as shapes, so the text has none. If no line has a marker, treat text
    indented past the headings as bullets, and join a line to the one above when that one ran full width."""
    if not lines or any(ln["bullet"] for ln in lines):
        return
    left, right = min(ln["x"] for ln in lines), max(ln["x1"] for ln in lines)
    prev = None
    for ln in lines:
        if ln["x"] >= left + 9 and prev is not None:
            wraps = prev.get("in_list") and prev["x1"] > left + (right - left) * 0.85 \
                and not _plain(prev["text"]).rstrip().endswith(".")
            ln["in_list"] = True
            ln["bullet"] = not wraps
            ln["wrap"] = wraps
        prev = ln


def _plain(t: str) -> str:
    return re.sub(r"\\textbf\{([^}]*)\}", r"\1", t).replace(" \t ", "  ")


def _escape_text(t: str) -> str:
    # escape LaTeX specials in non-command text so drafts are valid latex_bullets text
    t = re.sub(r"(?<!\\)([%$&#_])", r"\\\1", t)
    return t.replace("×", "$\\times$")


def _links(pdf_bytes: bytes) -> list[str]:
    """Web links behind clickable text on the first page (icons and short labels often hide the address)."""
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        found = [h.get("uri") or "" for h in (pdf.pages[0].hyperlinks if pdf.pages else [])]
    return [u for u in dict.fromkeys(found) if re.match(r"^https?://", u)]


def _profile(head: list[str], uris: list[str]) -> dict:
    """Name and contact details from the lines above the first section heading."""
    text = "  ".join(head)
    prof = {"first_name": "", "last_name": "", "email": "", "phone": "", "location": "", "links": []}
    for ln in head:
        words = re.sub(r"[^\w\s.'-]", " ", ln, flags=re.UNICODE).split()
        if 2 <= len(words) <= 5 and not re.search(r"[\d@/]|\.com", ln) and not PLACE_RE.fullmatch(ln.strip()):
            # small caps come out as "JORDAN AVERY"; normal names are left as they are
            words = [w.title() if w.isupper() and len(w) > 2 else w for w in words]
            cut = 2 if len(words) > 2 and re.fullmatch(r"[A-Z]\.?", words[1]) else 1      # a middle initial stays with the first name
            prof["first_name"], prof["last_name"] = " ".join(words[:cut]), " ".join(words[cut:])
            break
    if m := EMAIL_RE.search(text):
        prof["email"] = m.group(0)
    rest = EMAIL_RE.sub(" ", text)
    if m := PHONE_RE.search(rest):
        prof["phone"] = m.group(0).strip()
    if m := PLACE_RE.search(rest):
        prof["location"] = m.group(1)
    urls, seen = [], set()
    for u in uris + [m.group(1) for m in SITE_RE.finditer(rest)]:
        label = re.sub(r"^https?://(www\.)?|^www\.|/$", "", u)
        if label.lower() in seen or label.lower() == prof["email"].split("@")[-1]:
            continue
        seen.add(label.lower())
        host = label.split("/")[0].lower()
        icon = "faLinkedin" if "linkedin" in host else "faGithub" if "github.com" in host else "faGlobe"
        # sites linked from project titles aren't yours: keep profile pages and links printed in the header
        if icon == "faGlobe" and label.lower() not in rest.lower():
            continue
        if icon == "faGithub" and label.count("/") > 1:
            continue
        urls.append({"label": label, "url": u if u.startswith("http") else "https://" + u, "icon": icon})
    prof["links"] = urls[:4]
    return prof


def _education(rows: list[dict]) -> list[dict]:
    """School lines, then degree lines, then any bullets, repeated per school."""
    out: list[dict] = []
    cur: dict | None = None
    for ln in rows:
        plain = _plain(ln["text"]).strip()
        if ln["bullet"]:
            if cur is not None:
                cur["bullets"].append(_escape_text(BULLET_RE.sub("", ln["text"].replace(" \t ", " "))))
            continue
        left, _, right = plain.partition("  ")
        date = DATE_RE.search(plain) or re.search(r"((expected|graduat\w*|class of)\s*:?\s*)?([A-Z][a-z]{2,8}\.? )?(19|20)\d\d", plain)
        left = left.replace(date.group(0), "").strip(" ,|") if date else left.strip(" ,|")
        place = right.replace(date.group(0), "").strip(" ,|") if date else right.strip(" ,|")
        if cur is None or cur["bullets"] or (cur["degree"] and re.search(r"universit|college|institute|school|academy", left, re.I)):
            cur = {"school": left, "degree": "", "location": place, "dates": "", "bullets": []}
            out.append(cur)
        elif not cur["degree"]:
            cur["degree"] = left
            cur["location"] = cur["location"] or place
        elif left:
            cur["bullets"].append(_escape_text(plain))
        if date and not cur["dates"]:
            cur["dates"] = date.group(0)
    return [e for e in out if e["school"]]


def parse_resume(pdf_bytes: bytes) -> dict:
    lines = _lines(pdf_bytes)
    _mark_unmarked_bullets(lines)
    top_lines: list[str] = []
    school_rows: list[dict] = []
    section = None
    drafts: list[dict] = []
    skills: list[dict] = []
    current = None
    for ln in lines:
        plain = _plain(ln["text"]).strip()
        low = plain.lower().strip(": ")
        hit = next((s for s, pat in SECTION_RE.items() if re.match(pat, low) and len(low) < 40), None)
        if hit:
            section, current = hit, None
            continue
        if section is None:
            top_lines.append(plain)
            continue
        if section == "education":
            school_rows.append(ln)
        if section in ("education", "skip"):
            continue
        if section == "skills":
            row = BULLET_RE.sub("", plain)
            m = re.match(r"^([^:]{2,40}):\s*(.+)$", row)
            items = [i.strip(" .") for i in re.split(r"[,;•|]", m.group(2) if m else row) if i.strip(" .")]
            if m:
                skills.append({"category": m.group(1).strip(), "items": items})
            elif skills:                                 # a wrapped line belongs to the group above it
                skills[-1]["items"] += items
            elif items:
                skills.append({"category": "Skills", "items": items})
            continue
        if ln["bullet"]:
            if current is None:
                current = {"section": "projects" if section == "projects" else "experiences", "title": "Untitled",
                           "org": "", "location": "", "dates": "", "stack": "", "bullets": []}
                drafts.append(current)
            current["bullets"].append(_escape_text(BULLET_RE.sub("", ln["text"].replace(" \t ", " ")).replace("\\textbf{• ", "\\textbf{")))
            continue
        if ln.get("wrap") and current and current["bullets"]:
            current["bullets"][-1] += " " + _escape_text(ln["text"])
            continue
        if current and current["bullets"] and not ln["bullet"] and ln["x"] > 40 and not DATE_RE.search(plain) \
                and len(plain) < 120 and current["bullets"][-1][-1:] not in ".":
            current["bullets"][-1] += " " + _escape_text(ln["text"])  # wrapped bullet line
            continue
        # a heading line: new item, or the second line of the current one
        date = DATE_RE.search(plain)
        if current is None or current["bullets"]:
            current = {"section": "projects" if section == "projects" else "experiences", "title": "", "org": "", "location": "",
                       "dates": "", "stack": "", "bullets": []}
            drafts.append(current)
            left, _, right = plain.partition("  ")
            head = DATE_RE.sub("", left).strip(" |")
            if right and not DATE_RE.search(right):
                current["location"] = right.strip()
            if "|" in head:
                t, _, stack = head.partition("|")
                current["title"], current["stack"] = t.strip(" ↗"), stack.strip()
            else:
                current["title"] = head
        else:
            left, _, right = plain.partition("  ")
            current["org"] = DATE_RE.sub("", left).strip(" |")
            if right.strip() and not DATE_RE.search(right):
                current["location"] = right.strip()
        if date:
            current["dates"] = date.group(0)
    drafts = [d for d in drafts if d["bullets"] and d["title"]]
    return {"drafts": drafts, "skills": skills, "profile": _profile(top_lines, _links(pdf_bytes)),
            "education": _education(school_rows), "pages_with_text": bool(lines)}
