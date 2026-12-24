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

from conftest import ROOT, needs_tex, BANK_FILE

pw = pytest.importorskip("playwright.sync_api")
PAGES = ROOT / "tests" / "fixtures" / "pages"
PORT = 8799
pytestmark = needs_tex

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
    ("https://boards.greenhouse.io/examplecorp/jobs/123", "Examplecorp", "Software Engineering Intern, Backend", "PostgreSQL"),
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
    assert "looks like the whole posting" in got["src"], got["src"]
    page.close()


def test_not_a_job_page_has_no_button(browser):
    page = open_page(browser, "https://blog.example.com/2026/sourdough", wait=1500)
    assert pill(page).count() == 0 or not pill(page).is_visible()
    page.close()


def test_malformed_page_asks_for_text(browser):
    page = open_page(browser, "https://jobs.example.org/opening/1", wait=1500)
    if pill(page).count() and pill(page).is_visible():
        got = open_panel(page)
        assert "Paste" in got["msg"] or "may be incomplete" in got["src"], got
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
    """After a resume, the main button becomes "Start over"; switching jobs used to crash the reset."""
    page = open_page(browser, "https://www.linkedin.com/jobs/search/?currentJobId=1")
    R = "document.querySelector('resume-tailor-widget').shadowRoot"
    open_panel(page)
    page.evaluate(f"{R}.querySelector('.primary[data-act=make]').click()")
    page.wait_for_function(f"() => /^Preview ready/.test({R}.querySelector('#msg').textContent)", timeout=60000)
    page.evaluate(f"{R}.querySelector('[data-act=close]').click()")
    page.click("#job2")
    page.wait_for_timeout(1200)
    # the old job is cleared and the button is back to "Make resume" (the crash left both stale)
    st = page.evaluate(f"""() => ({{ role: {R}.querySelector('#role').value, msg: {R}.querySelector('#msg').textContent,
        make: {R}.querySelector('[data-act=make]')?.textContent || null,
        startOver: !!{R}.querySelector('[data-act=startOver]'), pill: !{R}.querySelector('.pillbox').hidden }})""")
    assert st == {"role": "", "msg": "", "make": "Make resume", "startOver": False, "pill": True}, st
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
    R = "document.querySelector('resume-tailor-widget').shadowRoot"
    msg = f"{R}.querySelector('#msg').textContent"
    cards = f"[...{R}.querySelectorAll('#editor .card')].map(c => c.dataset.item)"
    runs = lambda: list((server / "output").glob("*/run.json"))
    page.evaluate(f"{R}.querySelector('.primary[data-act=make]').click()")
    # 1. preview first: what will go on the page, with nothing compiled or downloaded yet
    page.wait_for_function(f"() => /^Preview ready/.test({msg}) && {cards}.length > 1", timeout=120000)
    assert not runs() and browser.sw.evaluate("chrome.downloads.search({}).then(x => x.length)") == 0
    before = page.evaluate(cards)

    # 1b. dropdown rows are readable in both themes: text never the same color as the list behind it
    for scheme in ("dark", "light"):
        page.emulate_media(color_scheme=scheme)
        got = page.evaluate(f"""() => {{
          const opts = [...{R}.querySelectorAll('#editor select.act option')];
          // each row has its own solid background (not see-through to the browser's white list) and a different text color
          const same = opts.filter(o => {{ const s = getComputedStyle(o);
            return s.color === s.backgroundColor || s.backgroundColor === 'rgba(0, 0, 0, 0)' || s.backgroundColor === 'transparent'; }});
          return [opts.length, same.length, getComputedStyle({R}.querySelector('.wrap')).colorScheme]; }}""")
        assert got[0] > 0 and got[1] == 0 and got[2] == scheme, (scheme, got)
    page.emulate_media(color_scheme="light")

    # 2. remove an item: re-planned right away, still no PDF
    out = before[0]
    page.evaluate(f"""() => {{ const sel = {R}.querySelector('#editor .card select[data-kind=item]');
      sel.value = 'remove'; sel.dispatchEvent(new Event('change', {{bubbles: true}})); }}""")
    page.wait_for_function(f"() => /^Updated/.test({msg}) && !{cards}.includes({json.dumps(out)})", timeout=30000)
    assert not runs()

    # 2b. "+ Add an experience" (best fit): one more experience card, still nothing compiled
    exp_cards = f"{R}.querySelectorAll('#editor .sec[data-section=experiences] .card').length"
    n = page.evaluate(exp_cards)
    add = f"{R}.querySelector('#editor select[data-kind=add][data-section=experiences]')"
    assert page.evaluate(f"!!{add}"), "the + Add row should be there"
    page.evaluate(f"() => {{ const s = {add}; s.value = 'any'; s.dispatchEvent(new Event('change', {{bubbles: true}})); }}")
    page.wait_for_function(f"() => /^Updated/.test({msg}) && {exp_cards} === {n + 1}", timeout=30000)
    assert not runs()

    # 2c. "+ Add a point" inside a card: that card gets one more bullet
    target = page.evaluate(f"""() => {{ const c = [...{R}.querySelectorAll('#editor .card')].find(c => c.querySelector('select[data-kind=addBullet]'));
      if (!c) return null;
      c.querySelector('[data-act=toggleItem]').click();
      const s = c.querySelector('select[data-kind=addBullet]');
      const n = c.querySelectorAll('li').length;
      s.value = 'any'; s.dispatchEvent(new Event('change', {{bubbles: true}}));
      return [c.dataset.item, n]; }}""")
    if target:
        item, n_b = target
        page.wait_for_function(f"""() => /^Updated/.test({msg}) &&
            {R}.querySelectorAll('#editor .card[data-item="{item}"] li').length === {n_b + 1}""", timeout=30000)
        assert not runs()
        page.evaluate(f"""{R}.querySelector('#editor .card[data-item="{item}"] [data-act=toggleItem]').click()""")   # close it again

    # 3. drag the last card of a section above the first
    sec = page.evaluate(f"""() => [...{R}.querySelectorAll('#editor .sec')].map(s => [s.dataset.section,
        [...s.querySelectorAll('.card')].map(c => c.dataset.item)]).find(([_, ids]) => ids.length > 1)""")
    if sec:
        name, ids = sec
        grips = page.locator(f"resume-tailor-widget .sec[data-section={name}] .card .row1 .grip")
        grips.nth(len(ids) - 1).drag_to(grips.nth(0))
        page.wait_for_function(f"""() => /^Updated/.test({msg}) &&
            [...{R}.querySelectorAll('#editor .sec[data-section={name}] .card')][0].dataset.item === {json.dumps(ids[-1])}""",
            timeout=30000)

    # 4. reword a bullet with the pencil
    first = page.evaluate(f"""() => {{ const c = {R}.querySelector('#editor .card');
      c.querySelector('[data-act=toggleItem]').click();
      const li = c.querySelector('li'); li.querySelector('[data-act=editText]').click();
      li.querySelector('textarea').value = 'Built and tested backend REST services in Python used by product teams.';
      li.querySelector('[data-act=saveText]').click(); return li.dataset.bullet; }}""")
    page.wait_for_function(f"""() => /^Updated/.test({msg}) &&
        {R}.querySelector('#editor li[data-bullet="' + {json.dumps(first)} + '"] .tag')?.textContent === 'edited'""", timeout=30000)
    assert not runs()

    # 5. build once, then download and attach
    page.evaluate(f"{R}.querySelector('[data-act=build]').click()")
    page.wait_for_function(f"() => /^Ready:/.test({msg})", timeout=120000)
    assert "Krish_Bhagirath_Examplecorp_SoftwareEngineeringInternBackend_Resume.pdf" in page.evaluate(msg)
    assert len(runs()) == 1
    built = json.loads(runs()[0].read_text(encoding="utf-8"))
    assert out not in [e["id"] for e in built["selection"]["experiences"] + built["selection"]["projects"] if e["bullet_ids"]]
    prov = {p["bullet_id"]: p for p in built["provenance"]}
    if first in prov:
        assert prov[first]["printed"] == "edited"
    assert browser.sw.evaluate("chrome.downloads.search({}).then(x => x.length)") == 0
    page.evaluate(f"{R}.querySelector('[data-act=download]').click()")
    page.wait_for_function(f"() => /^Downloaded/.test({R}.querySelector('#msg').textContent)", timeout=15000)
    assert "Downloaded Krish_Bhagirath_Examplecorp_SoftwareEngineeringInternBackend_Resume.pdf" in \
        page.evaluate(f"{R}.querySelector('#msg').textContent")
    # downloaded through chrome.downloads, complete, right name
    for _ in range(40):
        items = browser.sw.evaluate("chrome.downloads.search({}).then(x => x.map(d => [d.filename, d.state, d.error || '', d.url]))")
        if items and items[-1][1] == "complete":
            break
        time.sleep(0.25)
    assert items[-1][1] == "complete", items
    # (Playwright stores managed downloads under a GUID; the name Chrome was given is checked via the message above)
    assert items[-1][3].endswith("?download=true")
    assert Path(items[-1][0]).read_bytes().startswith(b"%PDF")
    # attach to the resume box (not the cover letter), and never submit
    page.evaluate("document.querySelector('resume-tailor-widget').shadowRoot.querySelector('[data-act=attach]').click()")
    page.wait_for_timeout(800)
    assert page.evaluate("document.getElementById('resume').files[0]?.name") == "Krish_Bhagirath_Examplecorp_SoftwareEngineeringInternBackend_Resume.pdf"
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
