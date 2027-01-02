"""Loads the real unpacked extension in Chromium and drives it on synthetic job-site pages.

Pages are served through request interception at their real-looking URLs (greenhouse.io,
lever.co, myworkdayjobs.com, linkedin.com, simplify.jobs, ...), so the content script runs
exactly as it would there. The local server runs offline (no Claude usage).
Skipped when Playwright/Chromium aren't available.
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

from conftest import ROOT, needs_tex, BANK_FILE, _REAL

pw = pytest.importorskip("playwright.sync_api")
PAGES = ROOT / "tests" / "fixtures" / "pages"
PORT = 8799
pytestmark = needs_tex
PDF_NAME = f"{_REAL['profile']['first_name']}_{_REAL['profile']['last_name']}_Example_SoftwareEngineeringInternBackend_Resume.pdf"

SITES = {
    "https://boards.greenhouse.io/examplecorp/jobs/123": "greenhouse.html",
    "https://jobs.lever.co/acme/5f1c-uuid": "lever.html",
    "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Embedded-Software-Intern_R1": "workday_spa.html",
    "https://www.linkedin.com/jobs/search/?currentJobId=1": "linkedin_spa.html",
    "https://simplify.jobs/p/abc123/full-stack-software-engineer-intern": "simplify.html",
    "https://careers.tailspin.example/jobs/42": "jsonld.html",
    "https://blog.example.com/2026/sourdough": "not_a_job.html",
    "https://jobs.example.org/opening/1": "malformed.html",
}


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("srv")
    (tmp / "data").mkdir()
    shutil.copy(BANK_FILE, tmp / "data" / "experiences.yaml")
    env = {**os.environ, "ENGINE": "offline", "PORT": str(PORT), "BANK_PATH": str(tmp / "data" / "experiences.yaml"),
           "OUTPUT_DIR": str(tmp / "output")}
    p = subprocess.Popen([sys.executable, str(ROOT / "server" / "app.py")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    for _ in range(60):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/health", timeout=1)
            break
        except Exception:
            time.sleep(0.25)
    yield tmp
    p.terminate()


@pytest.fixture(scope="module")
def browser(server, tmp_path_factory):
    profile = tmp_path_factory.mktemp("profile")
    dl = tmp_path_factory.mktemp("downloads")
    with pw.sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(profile), headless=True, channel="chromium", accept_downloads=True, downloads_path=str(dl),
            args=[f"--disable-extensions-except={ROOT / 'extension'}", f"--load-extension={ROOT / 'extension'}"])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        sw.evaluate(f"chrome.storage.local.set({{server: 'http://127.0.0.1:{PORT}'}})")

        def serve(route):
            url = route.request.url
            for prefix, name in SITES.items():
                if url.split("?")[0].startswith(prefix.split("?")[0].rsplit("/", 1)[0]) or url.startswith(prefix):
                    return route.fulfill(path=str(PAGES / name), content_type="text/html")
            return route.fulfill(status=404, body="")
        for prefix in SITES:
            host = prefix.split("/")[2]
            ctx.route(f"https://{host}/**", serve)
        ctx.sw, ctx.dl = sw, dl
        yield ctx
        ctx.close()


def open_page(browser, url, wait=900):
    page = browser.new_page()
    page.goto(url)
    page.wait_for_timeout(wait)
    return page


def pill(page):
    return page.locator("resume-tailor-widget .pill")


def open_panel(page):
    pill(page).click()
    page.wait_for_function("""() => {
      const r = document.querySelector('resume-tailor-widget')?.shadowRoot;
      return r && !r.querySelector('#msg').textContent.includes('Reading');
    }""", timeout=15000)
    return page.evaluate("""() => {
      const r = document.querySelector('resume-tailor-widget').shadowRoot;
      return { company: r.querySelector('#company').value, role: r.querySelector('#role').value,
               jd: r.querySelector('#jd').value, src: r.querySelector('#src').textContent, msg: r.querySelector('#msg').textContent };
    }""")


@pytest.mark.parametrize("url,company,role,must", [
    ("https://boards.greenhouse.io/examplecorp/jobs/123", "Example", "Software Engineering Intern, Backend", "PostgreSQL"),
    ("https://jobs.lever.co/acme/5f1c-uuid", "Acme", "Machine Learning Intern", "PyTorch"),
    ("https://simplify.jobs/p/abc123/full-stack-software-engineer-intern", "Fabrikam", "Full Stack Software Engineer Intern", "Next.js"),
    ("https://careers.tailspin.example/jobs/42", "Tailspin Robotics", "Computer Vision Intern", "OpenCV"),
])
def test_extraction(browser, url, company, role, must):
    page = open_page(browser, url)
    assert pill(page).is_visible()
    got = open_panel(page)
    assert got["company"] == company and got["role"] == role
    assert must in got["jd"]
    for noise in ("cookies", "Sign in", "Share", "Apply for this job", "Privacy", "Submit application", "First name"):
        assert noise not in got["jd"], noise
    assert got["src"].startswith("Read ") and "may not be" not in got["src"], got["src"]
    page.close()


def test_not_a_job_page_has_no_button(browser):
    page = open_page(browser, "https://blog.example.com/2026/sourdough", wait=1500)
    assert pill(page).count() == 0 or not pill(page).is_visible()
    page.close()


def test_malformed_page_asks_for_text(browser):
    page = open_page(browser, "https://jobs.example.org/opening/1", wait=1500)
    if pill(page).count() and pill(page).is_visible():
        got = open_panel(page)
        assert "Paste" in got["msg"] or "may not be the whole posting" in got["src"], got
    page.close()


def test_spa_renders_late(browser):
    page = open_page(browser, "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Embedded-Software-Intern_R1", wait=300)
    page.wait_for_selector("resume-tailor-widget", state="attached", timeout=8000)  # shown while the page loads
    page.wait_for_selector('[data-automation-id="jobPostingDescription"]', timeout=8000)
    got = open_panel(page)
    assert got["role"] == "Embedded Software Intern" and "FreeRTOS" in got["jd"] and got["company"] == "Acme"
    page.close()


def test_linkedin_spa_navigation_updates(browser):
    page = open_page(browser, "https://www.linkedin.com/jobs/search/?currentJobId=1")
    got = open_panel(page)
    assert got["role"] == "Backend Intern" and "Go" in got["jd"]
    page.evaluate("document.querySelector('resume-tailor-widget').shadowRoot.querySelector('[data-act=close]').click()")
    page.click("#job2")
    page.wait_for_timeout(1200)
    got = open_panel(page)
    assert got["role"] == "Hardware Verification Intern" and got["company"] == "Contoso Silicon"
    assert "SystemVerilog" in got["jd"] and "PostgreSQL" not in got["jd"]
    page.close()


def popup_open(browser, url_glob):
    """What the toolbar popup's "Tailor resume to this page" button does: message the page to open the panel."""
    # the extension has no "tabs" permission, so it can't filter tabs by URL: use the newest tab (the page just opened)
    return browser.sw.evaluate("""chrome.tabs.query({})
        .then(ts => chrome.tabs.sendMessage(ts.sort((a, b) => b.id - a.id)[0].id, {type: 'openPanel'}))""")


def panel_state(page):
    return page.evaluate("""() => {
      const w = document.querySelector('resume-tailor-widget');
      return { shown: !!w && w.style.display !== 'none',
               open: !!w && !w.shadowRoot.querySelector('.panel').hidden,
               role: w?.shadowRoot.querySelector('#role').value || '' };
    }""")


def test_opened_by_hand_stays_open_when_the_site_rewrites_its_url(browser):
    """A page the detector misses: you open the panel from the toolbar, then the site tweaks its URL
    (tracking or scroll parameters). The panel must not close or vanish."""
    page = open_page(browser, "https://blog.example.com/2026/sourdough")
    assert not pill(page).is_visible()                                   # not detected as a job
    assert popup_open(browser, "https://blog.example.com/*")["ok"]
    page.wait_for_timeout(400)
    assert panel_state(page)["open"] and panel_state(page)["shown"]
    for i in range(3):                                                    # the site rewrites its address
        page.evaluate(f"history.replaceState({{}}, '', location.pathname + '?utm_source=x&pos={i}')")
        page.evaluate("document.body.appendChild(document.createElement('div'))")
        page.wait_for_timeout(700)
    st = panel_state(page)
    assert st["open"] and st["shown"], st
    page.close()


def test_opened_by_hand_on_a_hidden_site_stays_open(browser):
    page = open_page(browser, "https://blog.example.com/2026/sourdough")
    browser.sw.evaluate("chrome.storage.local.set({hiddenSites: ['blog.example.com']})")
    try:
        popup_open(browser, "https://blog.example.com/*")
        page.wait_for_timeout(400)
        page.evaluate("history.replaceState({}, '', location.pathname + '#comments')")
        page.evaluate("document.body.appendChild(document.createElement('div'))")
        page.wait_for_timeout(900)
        st = panel_state(page)
        assert st["open"] and st["shown"], st
    finally:
        browser.sw.evaluate("chrome.storage.local.set({hiddenSites: []})")
        page.close()


def test_linkedin_switching_jobs_with_the_panel_open(browser):
    page = open_page(browser, "https://www.linkedin.com/jobs/search/?currentJobId=1")
    assert open_panel(page)["role"] == "Backend Intern"
    page.click("#job2")
    page.wait_for_function("""() => document.querySelector('resume-tailor-widget')
        .shadowRoot.querySelector('#role').value === 'Hardware Verification Intern'""", timeout=8000)
    st = panel_state(page)
    assert st["open"] and st["shown"]
    page.close()


def test_switching_jobs_after_making_a_resume_resets_cleanly(browser):
    """The old job's points must not stay behind when the site moves on to another job."""
    page = open_page(browser, "https://www.linkedin.com/jobs/search/?currentJobId=1")
    R = "document.querySelector('resume-tailor-widget').shadowRoot"
    open_panel(page)
    page.evaluate(f"{R}.querySelector('[data-act=make]').click()")
    page.wait_for_function(f"() => {R}.querySelectorAll('#editor .card').length > 1", timeout=60000)
    page.evaluate(f"{R}.querySelector('[data-act=close]').click()")
    page.click("#job2")
    page.wait_for_timeout(1200)
    st = page.evaluate(f"""() => ({{ role: {R}.querySelector('#role').value, msg: {R}.querySelector('#msg').textContent,
        make: {R}.querySelector('[data-act=make]')?.textContent || null,
        cards: {R}.querySelectorAll('.card').length, pill: !{R}.querySelector('.pillbox').hidden }})""")
    assert st == {"role": "", "msg": "", "make": "Make resume", "cards": 0, "pill": True}, st
    page.close()


def test_widget_comes_back_if_the_site_removes_it(browser):
    """Some sites re-render the whole document and drop elements they didn't create."""
    page = open_page(browser, "https://jobs.lever.co/acme/5f1c-uuid")
    open_panel(page)
    page.evaluate("document.querySelector('resume-tailor-widget').remove()")
    page.evaluate("document.body.appendChild(document.createElement('div'))")
    page.wait_for_timeout(300)
    st = panel_state(page)
    assert st["shown"] and st["open"], st
    page.close()


def test_dismiss_and_hide(browser):
    page = open_page(browser, "https://jobs.lever.co/acme/5f1c-uuid")
    page.evaluate("document.querySelector('resume-tailor-widget').shadowRoot.querySelector('[data-act=dismiss]').click()")
    page.wait_for_timeout(200)
    assert not pill(page).is_visible()
    page.close()


def test_end_to_end_download_and_attach(browser, server):
    page = open_page(browser, "https://boards.greenhouse.io/examplecorp/jobs/123")
    open_panel(page)
    w = page.locator("resume-tailor-widget")
    R = "document.querySelector('resume-tailor-widget').shadowRoot"
    cards = f"[...{R}.querySelectorAll('#editor .card')].map(c => c.dataset.key)"
    saved = f"{R}.querySelector('[data-act=build]')?.disabled === false"            # every change has reached the server
    settled = lambda js: page.wait_for_function(f"() => {saved} && ({js})", timeout=30000)
    runs = lambda: list((server / "output").glob("*/run.json"))
    w.locator("[data-act=make]").click()
    # 1. preview first: what will go on the page, with nothing compiled or downloaded yet
    settled(f"{cards}.length > 1")
    assert not runs() and browser.sw.evaluate("chrome.downloads.search({}).then(x => x.length)") == 0
    before = page.evaluate(cards)
    assert " of " in w.locator("#match").inner_text() and w.locator("#editor mark").count() > 0

    # 1b. menus are readable in both themes, and Esc closes the menu but not the panel
    for scheme in ("dark", "light"):
        page.emulate_media(color_scheme=scheme)
        w.locator("[data-act=itemMenu]").first.click()
        got = page.evaluate(f"""() => {{ const m = {R}.querySelector('.menu'), s = getComputedStyle(m);
          return [m.querySelectorAll('button').length, s.color, s.backgroundColor, getComputedStyle({R}.querySelector('.wrap')).colorScheme]; }}""")
        assert got[0] > 0 and got[1] != got[2] and "rgba(0, 0, 0, 0)" != got[2] and got[3] == scheme, (scheme, got)
        page.keyboard.press("Escape")
        assert w.locator(".menu").count() == 0 and w.locator(".panel").is_visible()

    # 2. remove an item: re-planned right away, still no PDF
    out = before[0]
    w.locator("[data-act=itemMenu]").first.click()
    w.locator(".menu button", has_text="Remove from this resume").click()
    settled(f"!{cards}.includes({json.dumps(out)})")
    assert not runs()

    # 2b. "Add an experience" (best fit): one more experience card
    exp_cards = f"{R}.querySelectorAll('#editor .sec[data-section=experiences] .card').length"
    n = page.evaluate(exp_cards)
    w.locator("[data-act=add][data-section=experiences]").click()
    w.locator(".menu button", has_text="Best fit").click()
    settled(f"{exp_cards} === {n + 1}")

    # 2c. "Add a point" inside a card: that card gets one more
    card = w.locator("#editor .card:has([data-act=addPoint])")
    if card.count():
        key, n_b = card.first.get_attribute("data-key"), card.first.locator("li").count()
        if "open" not in card.first.get_attribute("class").split():
            card.first.locator("[data-act=toggleItem]").click()
        card.first.locator("[data-act=addPoint]").click()
        w.locator(".menu button", has_text="Best fit").click()
        settled(f"""{R}.querySelectorAll('#editor .card[data-key="{key}"] li').length === {n_b + 1}""")
    assert not runs()

    # 3. reorder: with the arrow keys, then by dragging
    sec = page.evaluate(f"""() => [...{R}.querySelectorAll('#editor .sec')].map(s => [s.dataset.section,
        [...s.querySelectorAll('.card')].map(c => c.dataset.key)]).find(([_, ids]) => ids.length > 1)""")
    if sec:
        name, ids = sec
        order = f"[...{R}.querySelectorAll('#editor .sec[data-section={name}] .card')].map(c => c.dataset.key).join()"
        w.locator(f".sec[data-section={name}] .card .gi").first.press("ArrowDown")
        moved = [ids[1], ids[0], *ids[2:]]
        settled(f"{order} === {json.dumps(','.join(moved))}")
        for c in w.locator(".card.open [data-act=toggleItem]").all()[::-1]:
            c.click()
        page.wait_for_timeout(400)
        a, b = (w.locator(f".sec[data-section={name}] .card .gi").nth(i).bounding_box() for i in (0, 1))
        page.mouse.move(a["x"] + 8, a["y"] + 8)
        page.mouse.down()
        page.mouse.move(a["x"] + 8, b["y"] + b["height"] + 6, steps=12)
        page.mouse.up()
        settled(f"{order} === {json.dumps(','.join(ids))}")

    # 4. reword a point: click it, type, Enter
    one = w.locator("#editor .card").first
    if "open" not in one.get_attribute("class").split():
        one.locator("[data-act=toggleItem]").click()
    first = one.locator("li").first.get_attribute("data-key")
    one.locator("li .tx").first.click()
    one.locator("textarea").fill("Built and tested backend REST services in **Python** used by product teams.")
    one.locator("textarea").press("Enter")
    settled(f"""{R}.querySelector('#editor li[data-key="{first}"] .edited')""")
    assert "**" not in one.locator("li .tx").first.inner_text()
    assert not runs()

    # 5. build once, then download and attach
    w.locator("[data-act=build]").click()
    w.locator("#built canvas").wait_for(timeout=120000)
    assert PDF_NAME in page.evaluate(f"{R}.querySelector('#built .file').textContent")
    assert len(runs()) == 1
    built = json.loads(runs()[0].read_text(encoding="utf-8"))
    assert out not in [e["id"] for e in built["selection"]["experiences"] + built["selection"]["projects"] if e["bullet_ids"]]
    prov = {p["bullet_id"]: p for p in built["provenance"]}
    if first in prov:
        assert prov[first]["printed"] == "edited"
    assert browser.sw.evaluate("chrome.downloads.search({}).then(x => x.length)") == 0
    page.evaluate(f"{R}.querySelector('[data-act=download]').click()")
    w.locator("[data-act=download]", has_text="Downloaded").wait_for(timeout=15000)
    # downloaded through chrome.downloads, complete, right name
    for _ in range(40):
        items = browser.sw.evaluate("chrome.downloads.search({}).then(x => x.map(d => [d.filename, d.state, d.error || '', d.url]))")
        if items and items[-1][1] == "complete":
            break
        time.sleep(0.25)
    assert items[-1][1] == "complete", items
    # (Playwright stores managed downloads under a GUID; the name is checked on the panel above)
    assert items[-1][3].endswith("?download=true")
    assert Path(items[-1][0]).read_bytes().startswith(b"%PDF")
    # attach to the resume box (not the cover letter), and never submit
    page.evaluate("document.querySelector('resume-tailor-widget').shadowRoot.querySelector('[data-act=attach]').click()")
    page.wait_for_timeout(800)
    assert page.evaluate("document.getElementById('resume').files[0]?.name") == PDF_NAME
    assert page.evaluate("document.getElementById('cover_letter').files.length") == 0
    assert page.evaluate("window.submitted") is False
    page.close()


def test_website_cannot_use_server(browser):
    """A page script on a job site can't read or drive the local server."""
    page = open_page(browser, "https://jobs.lever.co/acme/5f1c-uuid")
    res = page.evaluate(f"""async () => {{
      const out = {{}};
      for (const [k, opts] of [["get", {{}}], ["post", {{method: "POST", headers: {{"Content-Type": "application/json"}}, body: JSON.stringify({{jd: "x".repeat(300)}})}}]]) {{
        try {{ const r = await fetch("http://127.0.0.1:{PORT}/api/" + (k === "get" ? "bank" : "jobs"), opts); out[k] = r.status; }}
        catch (e) {{ out[k] = "blocked"; }}
      }}
      try {{ await fetch("http://127.0.0.1:{PORT}/api/pair", {{method: "POST"}}); out.pair = "readable"; }} catch {{ out.pair = "blocked"; }}
      return out;
    }}""")
    assert res["get"] in ("blocked", 403) and res["post"] in ("blocked", 403), res
    assert res["pair"] == "blocked", res
    page.close()


def test_button_label_tucks_away_and_stays_on_screen(browser):
    """The button says what it does, then only shows the little resume. Its label always opens inward."""
    page = open_page(browser, "https://jobs.lever.co/acme/5f1c-uuid")
    label = lambda: page.evaluate("""() => {
      const t = document.querySelector('resume-tailor-widget').shadowRoot.querySelector('.tip'), b = t.getBoundingClientRect();
      return { seen: getComputedStyle(t).opacity === '1', inside: b.left >= 0 && b.right <= innerWidth }; }""")
    try:
        assert pill(page).inner_text().strip() == "Tailor resume"
        assert label() == {"seen": True, "inside": True}
        page.wait_for_timeout(4000)
        assert not label()["seen"]
        pill(page).hover()
        page.mouse.down()
        page.mouse.move(300, 400, steps=4)
        page.mouse.move(2, 400, steps=4)                     # all the way to the left edge
        page.mouse.up()
        assert page.locator("resume-tailor-widget .panel").is_hidden()    # a drag isn't a click
        page.mouse.move(500, 50)
        pill(page).hover()
        page.wait_for_timeout(500)
        assert label() == {"seen": True, "inside": True}
    finally:
        browser.sw.evaluate("chrome.storage.local.remove('pos')")
        page.close()


def test_zz_stale_copy_after_extension_update_cleans_up(browser):
    """Runs last: reloads the extension, like a Chrome update or a reload in chrome://extensions. The copy of
    the script left in an already-open tab must remove its button (no "Extension context invalidated" errors).
    (Reloading the tab then loads the current copy in real Chrome; this test browser doesn't restart an
    unpacked extension after chrome.runtime.reload(), so that last step isn't checked here.)"""
    page = open_page(browser, "https://jobs.lever.co/acme/5f1c-uuid")
    assert pill(page).is_visible()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    try:
        browser.sw.evaluate("chrome.runtime.reload()")
    except Exception:
        pass                                   # the worker goes away mid-call
    page.wait_for_timeout(1500)
    page.evaluate("document.body.appendChild(document.createElement('div'))")   # any page activity
    page.wait_for_timeout(500)
    assert page.evaluate("document.querySelector('resume-tailor-widget')") is None
    assert not [e for e in errors if "context invalidated" in e], errors
    page.close()
