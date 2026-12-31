"""A brand-new user: no experience bank yet. The API behind the setup, the resume importer, and the whole
walkthrough in a real browser. No AI service is ever called."""
import json
import os
import subprocess
import sys
import time
import urllib.request

import pytest

import bank as bankmod
import importer
import llm
from conftest import JDS, ROOT, needs_tex

HOST = {"host": "127.0.0.1:8765"}
SAMPLE = ROOT / "data" / "example-bank.yaml"


@pytest.fixture
def fresh(tmp_path, monkeypatch):
    """The app as it is right after installing: no bank, no key, nothing paired."""
    from fastapi.testclient import TestClient
    monkeypatch.setenv("BANK_PATH", str(tmp_path / "data" / "experiences.yaml"))
    monkeypatch.setenv("OUTPUT_DIR", str(tmp_path / "output"))
    monkeypatch.setenv("RESUMAX_ENV", str(tmp_path / ".env"))
    monkeypatch.setenv("ENGINE", "offline")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")
    sys.modules.pop("app", None)
    import app
    c = TestClient(app.app, headers={**HOST, "x-rt-token": app.TOKEN})
    c.mod, c.env = app, tmp_path / ".env"
    yield c
    sys.modules.pop("app", None)


def tiny_bank() -> dict:
    return {"version": 2, "profile": {"first_name": "Sam", "last_name": "Okoye", "email": "sam@example.org"},
            "settings": {"template": "jakes", "latex_bullets": True}, "education": [], "skills": [], "projects": [],
            "experiences": [{"id": "shop", "title": "Shift Lead", "org": "Corner Shop", "dates": "2025",
                             "bullets": [{"id": "shop-1", "text": "Trained 6 new staff."}]}]}


# ---------------------------------------------------------------- first bank

def test_nothing_set_up_yet(fresh):
    s = fresh.get("/api/setup").json()
    assert (s["bank"], s["sample"], s["paired"], s["resumes"], s["key_set"]) == (False, False, False, 0, False)
    assert s["extension_folder"].endswith("extension")
    assert fresh.get("/api/health").json()["needs_setup"] is True
    # making a resume explains what to do instead of failing on a missing file
    r = fresh.post("/api/jobs", json={"jd": JDS["backend"]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "setup_needed" and "setup" in r.json()["detail"]["message"]


def test_first_bank_is_saved_once_and_never_overwritten(fresh):
    bad = fresh.post("/api/setup/bank", json={"bank": {**tiny_bank(), "profile": {"first_name": "", "last_name": "X"}}})
    assert bad.status_code == 422 and bad.json()["detail"]["errors"] and not fresh.get("/api/setup").json()["bank"]
    assert fresh.post("/api/setup/bank", json={"bank": tiny_bank()}).status_code == 200
    s = fresh.get("/api/setup").json()
    assert s["bank"] and not s["sample"] and s["first_name"] == "Sam"
    for body in ({"bank": tiny_bank()}, {}):
        assert fresh.post("/api/setup/bank", json=body).status_code == 409
    assert "Okoye" in fresh.mod.BANK_PATH.read_text(encoding="utf-8")


def test_sample_can_be_replaced_by_your_own(fresh):
    assert fresh.post("/api/setup/bank", json={}).status_code == 200
    assert fresh.get("/api/setup").json()["sample"] is True
    assert fresh.post("/api/setup/bank", json={"bank": tiny_bank()}).status_code == 200
    assert fresh.get("/api/setup").json()["sample"] is False


def test_a_broken_bank_is_never_replaced(fresh):
    fresh.mod.BANK_PATH.parent.mkdir(parents=True, exist_ok=True)
    fresh.mod.BANK_PATH.write_text("profile: [oops", encoding="utf-8")
    assert fresh.post("/api/setup/bank", json={"bank": tiny_bank()}).status_code == 409
    assert fresh.mod.BANK_PATH.read_text(encoding="utf-8") == "profile: [oops"


# ---------------------------------------------------------------- choosing how points are ranked

def test_engine_and_key_are_saved_but_never_shown(fresh, monkeypatch):
    key = "sk-ant-test-" + "a" * 30
    seen = []
    monkeypatch.setattr(llm, "check_key", seen.append)
    fresh.env.write_text("# my notes\nENGINE=local\n# ANTHROPIC_API_KEY=\nPORT=8765\n", encoding="utf-8")
    r = fresh.post("/api/engine", json={"engine": "api", "api_key": key})
    assert r.status_code == 200 and seen == [key] and r.json()["key_set"] and key not in r.text
    assert fresh.env.read_text(encoding="utf-8") == f"# my notes\nENGINE=api\nANTHROPIC_API_KEY={key}\nPORT=8765\n"
    for path in ("/api/setup", "/api/health", "/api/diagnostics"):
        assert key not in fresh.get(path).text
    # switching back keeps the key; deleting it is a separate choice
    assert fresh.post("/api/engine", json={"engine": "local"}).json()["key_set"] is True
    assert fresh.post("/api/engine", json={"engine": "local", "api_key": ""}).json()["key_set"] is False
    assert key not in fresh.env.read_text(encoding="utf-8")


@pytest.mark.parametrize("key", ["short", "sk-ant-x\nENGINE=evil-" + "a" * 30, "has spaces in it which keys never do"])
def test_bad_keys_are_refused_before_saving(fresh, monkeypatch, key):
    monkeypatch.setattr(llm, "check_key", lambda k: pytest.fail("shouldn't get this far"))
    assert fresh.post("/api/engine", json={"engine": "api", "api_key": key}).status_code == 400
    assert not fresh.env.exists()


def test_rejected_key_is_not_saved(fresh, monkeypatch):
    def no(k):
        raise llm.LLMError("The API key wasn't accepted.")
    monkeypatch.setattr(llm, "check_key", no)
    r = fresh.post("/api/engine", json={"engine": "api", "api_key": "sk-ant-" + "b" * 30})
    assert r.status_code == 400 and "wasn't accepted" in r.json()["detail"] and not fresh.env.exists()
    assert fresh.post("/api/engine", json={"engine": "api"}).status_code == 400       # Claude ranking needs a key


def test_default_engine_uses_no_ai_service(monkeypatch):
    monkeypatch.delenv("ENGINE", raising=False)
    assert llm.engine() == "local" and not llm.available()
    monkeypatch.setenv("ENGINE", "claude-code")
    monkeypatch.setattr(llm, "personal", lambda: None)              # a published copy has no plan-login engine
    assert llm.engine() == "local"


def test_api_request_shape(monkeypatch):
    """Structured output on every object, no forced tool call (newer models reject those)."""
    import types

    import anthropic
    sent = {}

    class Fake:
        def __init__(self, **k):
            self.messages = types.SimpleNamespace(create=self.create)

        def create(self, **k):
            sent.update(k)
            return types.SimpleNamespace(stop_reason="end_turn", usage=types.SimpleNamespace(input_tokens=6000, output_tokens=1600),
                                         content=[types.SimpleNamespace(type="thinking"), types.SimpleNamespace(type="text", text='{"bullets": []}')])
    monkeypatch.setattr(anthropic, "Anthropic", Fake)
    monkeypatch.setenv("ENGINE", "api")
    monkeypatch.delenv("CLAUDE_MODEL", raising=False)
    import tailor
    data, stats = llm._api("hi", tailor.REPHRASE_SCHEMA, "sys", 30)
    schema = sent["output_config"]["format"]["schema"]
    assert data == {"bullets": []} and "tool_choice" not in sent and "tools" not in sent
    assert schema["additionalProperties"] is False and schema["properties"]["bullets"]["items"]["additionalProperties"] is False
    assert sent["model"] == "claude-haiku-5-5" and stats["est_cost_usd"] == pytest.approx(0.0014)


# ---------------------------------------------------------------- reading a resume

@needs_tex
def test_import_round_trip(tmp_path):
    """The sample person's resume, read back: contact details, school, entries and skills."""
    import tailor
    b = bankmod.load_dict(SAMPLE)
    pdf = tailor.run(b, JDS["backend"], force=True).pdf
    r = importer.parse_resume(pdf)
    p = r["profile"]
    assert (p["first_name"], p["last_name"], p["email"], p["phone"]) == ("Jordan", "Avery", "jordan.avery@example.com", "555-555-0142")
    assert [x["label"] for x in p["links"]] == ["linkedin.com/in/example", "github.com/example"]
    assert r["education"][0]["school"] == "Example University" and "Computer Engineering" in r["education"][0]["degree"]
    titles = [d["title"] for d in r["drafts"]]
    assert "Software Engineering Intern" in titles and "BudgetWise" in titles
    first = next(d for d in r["drafts"] if d["title"] == "Software Engineering Intern")
    assert first["org"] == "Harborline Freight" and first["location"] == "Toronto, ON" and len(first["bullets"]) >= 4
    assert not any(" }" in t or "cid:" in t for d in r["drafts"] for t in d["bullets"])
    assert {g["category"] for g in r["skills"]} == {"Languages", "Frameworks", "Tools"}


def test_import_without_bullet_characters():
    """Some PDFs draw the dots as shapes: indented lines are the points, and wrapped lines are joined."""
    ln = lambda t, x, x1: {"text": t, "x": x, "x1": x1, "bullet": False}
    lines = [ln("Data Analyst \t June 2023 - Present", 50, 560), ln("Co-op \t Austin, TX", 50, 560),
             ln("Automated reports, saving 11 hours a week and removing manual", 72, 540), ln("errors across five offices.", 72, 200),
             ln("Built dashboards for 40 managers.", 72, 250), ln("Research Intern \t May 2022 - Aug 2022", 50, 560)]
    importer._mark_unmarked_bullets(lines)
    assert [x["bullet"] for x in lines] == [False, False, True, False, True, False] and lines[3]["wrap"]


@pytest.mark.parametrize("line,first,last", [("Priya R. Sandoval", "Priya R.", "Sandoval"), ("JORDAN AVERY", "Jordan", "Avery"),
                                             ("Maria de la Cruz", "Maria", "de la Cruz")])
def test_names(line, first, last):
    p = importer._profile([line, "Austin, TX | (512) 555-0188 | a@example.com"], [])
    assert (p["first_name"], p["last_name"], p["location"], p["phone"]) == (first, last, "Austin, TX", "(512) 555-0188")


def test_picture_pdf_says_what_to_do(fresh, monkeypatch):
    monkeypatch.setattr(fresh.mod.importer, "parse_resume", lambda b: {"drafts": [], "pages_with_text": False})
    r = fresh.post("/api/parse-resume", json={"pdf_base64": "JVBERi0xLjQK"})
    assert r.status_code == 400 and "picture" in r.json()["detail"]


# ---------------------------------------------------------------- the example person

def test_example_bank_is_made_up():
    text = SAMPLE.read_text(encoding="utf-8")
    b = bankmod.load_dict(SAMPLE)
    assert b["profile"]["email"].endswith("@example.com")
    assert not any(w in text.lower() for w in ("krish", "bhagirath", "mcmaster", "mobilitiq", "novologic"))


@needs_tex
@pytest.mark.parametrize("name", ["backend", "ml", "embedded"])
def test_example_bank_fills_one_page(name):
    import tailor
    r = tailor.run(bankmod.load_dict(SAMPLE), JDS[name], force=True)
    assert r.measure["pages"] == 1 and r.measure["bottom_gap"] < 40


@needs_tex
def test_a_very_short_bank_still_makes_a_resume():
    import tailor
    r = tailor.run(bankmod.to_dict(bankmod.parse(tiny_bank())), JDS["backend"], force=True)
    assert r.measure["pages"] == 1


# ---------------------------------------------------------------- the walkthrough, in a browser

PORT = 8797


@pytest.fixture
def new_user(tmp_path):
    pw = pytest.importorskip("playwright.sync_api")
    env = {**os.environ, "ENGINE": "offline", "PORT": str(PORT), "BANK_PATH": str(tmp_path / "data" / "experiences.yaml"),
           "OUTPUT_DIR": str(tmp_path / "output"), "RESUMAX_ENV": str(tmp_path / ".env")}
    srv = subprocess.Popen([sys.executable, str(ROOT / "server" / "app.py")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    for _ in range(60):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/health", timeout=1)
            break
        except Exception:
            time.sleep(0.25)
    with pw.sync_playwright() as p:
        b = p.chromium.launch(channel="chromium")
        page = b.new_page(viewport={"width": 1300, "height": 850})
        page.errors, page.home = [], tmp_path
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{PORT}")
        yield page
        b.close()
    srv.terminate()
    srv.wait(10)


@needs_tex
def test_typing_everything_by_hand(new_user):
    page = new_user
    nxt, err = page.locator("[data-next]"), page.locator("#setupErr")
    page.click('[data-begin="hand"]')
    nxt.click()
    assert "first name" in err.inner_text()                         # says what's missing, and where
    page.fill('[data-p="first"]', "Sam"); page.fill('[data-p="last"]', "Okoye")
    page.fill('[data-p="email"]', "sam@example.org"); page.fill('[data-p="links"]', "https://www.linkedin.com/in/sam/")
    assert "Sam Okoye" in page.inner_text("#sheet")                 # the page fills in as you type
    nxt.click()
    page.wait_for_selector("#entries")
    nxt.click()
    assert "at least one" in err.inner_text()
    page.fill('[data-i="0"][data-k="title"]', "Shift Lead"); page.fill('[data-i="0"][data-k="org"]', "Corner Shop & Co")
    page.fill('[data-i="0"][data-j="0"]', "Helped the shop run more smoothly every day")
    assert "number" in page.inner_text('[data-note="0.0"]')         # a nudge, not a rule
    page.fill('[data-i="0"][data-j="0"]', "Cut waste by 30% using **Excel** & a $5 label printer")
    assert page.inner_text('[data-note="0.0"]') == "" and page.locator("#sheet mark").all_inner_texts() == ["30%", "$5"]
    page.press('[data-i="0"][data-j="0"]', "Enter")                 # Enter starts the next point
    page.keyboard.type("Trained 6 new staff")
    page.reload()                                                   # nothing is lost on a refresh
    page.wait_for_selector("#entries")
    assert page.input_value('[data-i="0"][data-j="1"]') == "Trained 6 new staff"
    nxt.click()
    page.wait_for_selector("[data-e]")
    page.fill('[data-g="0"][data-k="items"]', "English, Spanish")
    nxt.click()
    page.wait_for_selector(".choice")
    nxt.click()
    page.wait_for_selector(".howto")
    saved = bankmod.load_dict(page.home / "data" / "experiences.yaml")
    item = saved["experiences"][0]
    assert item["org"] == "Corner Shop & Co" and [b["text"] for b in item["bullets"]] == \
        [r"Cut waste by 30\% using \textbf{Excel} \& a \$5 label printer", "Trained 6 new staff"]
    assert saved["profile"]["links"] == [{"label": "linkedin.com/in/sam", "url": "https://linkedin.com/in/sam", "icon": "faLinkedin"}]
    assert "ENGINE=local" in (page.home / ".env").read_text(encoding="utf-8")
    # finish, then the first resume from the checklist
    nxt.click()
    page.click('[data-do="practice"]')
    page.wait_for_selector("#page .hi, #page img", timeout=90000)
    run = json.loads(next((page.home / "output").glob("*/run.json")).read_text(encoding="utf-8"))
    assert run["validation"]["one_page"] and run["filename"] == "Sam_Okoye_CedarAndFinch_SoftwareEngineeringIntern_Resume.pdf"
    page.reload()                                                   # the finished resume has its own address
    page.wait_for_selector("#page .hi, #page img")
    page.click('nav [data-view="new"]')
    page.wait_for_selector("#start h2")
    assert page.inner_text("#start h2") == "One thing left" and not page.errors


def test_looking_around_with_the_sample(new_user):
    page = new_user
    page.click('[data-begin="sample"]')
    page.wait_for_selector("#sampleBar:not([hidden])")
    page.click('nav [data-view="experience"]')
    # points are edited as plain text with **bold**, and saved with the formatting intact
    page.locator("#itemList .ei [data-pick]").first.click()
    box = page.locator('[data-path="experiences.0.bullets.0.text"]')
    assert "**Python**" in box.input_value() and "\\" not in box.input_value()
    box.fill("Grew sales 12% with **SQL**")
    saved = lambda: bankmod.load_dict(page.home / "data" / "experiences.yaml")["experiences"][0]["bullets"][0]["text"]
    for _ in range(50):                                             # it saves by itself
        if "Grew" in saved():
            break
        page.wait_for_timeout(100)
    assert saved() == r"Grew sales 12\% with \textbf{SQL}"
    page.click("#leaveSample")                                      # ready for your own details
    page.wait_for_selector("#drop")
    page.click('[data-begin="back"]')
    page.wait_for_selector("#form")
    assert not page.errors


def test_settings_show_what_was_learned(new_user):
    page = new_user
    page.click('[data-begin="sample"]')
    page.wait_for_selector("#sampleBar:not([hidden])")
    first, second = [i["id"] for i in bankmod.load_dict(page.home / "data" / "experiences.yaml")["experiences"][:2]]
    side = lambda *ids: {"items": {"experiences": list(ids), "projects": []}}
    (page.home / "output").mkdir(exist_ok=True)
    (page.home / "output" / "picks.jsonl").write_text(json.dumps(
        {"ts": "2026-01-01T10:00:00", "source": "edit", "posting_hash": "p", "a": side(first), "b": side(second),
         "changes": [{"kind": "item", "action": "replace", "out": first, "in": second, "chosen": "you"}]}), encoding="utf-8")
    page.click('nav [data-view="settings"]')
    page.wait_for_selector("#learnList li")
    assert page.locator("#learnList h4").all_inner_texts() == ["Picks more often", "Picks less often"]
    assert "You removed 1×" in page.inner_text("#learnList") and page.is_checked("#learnOn")
    page.click(f'[data-forget="{first}"]')
    page.wait_for_function("document.querySelectorAll('#learnList li').length === 1")
    page.uncheck("#learnOn")
    page.wait_for_selector(".learned.off")
    page.click('[data-forget="*"]')
    assert page.locator("#learnList li").count() == 1               # the first click only asks
    page.click('[data-forget="*"]')
    page.wait_for_selector("#learnList:has-text('Nothing yet')")
    assert not page.errors
