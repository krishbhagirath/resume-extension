"""Reading the employer and job title off a posting (extension/extract.js), on made-up companies.
The name ends up in the PDF's file name, so a recruiter sees it."""
import json

import pytest

from conftest import ROOT

pw = pytest.importorskip("playwright.sync_api")
JD = "About the role. Responsibilities: build services. Requirements: Python experience. " * 6
MAKE = """([url, org, og, title, h1, jd]) => {
  const d = document.implementation.createHTMLDocument(title || "");
  if (org !== null) { const s = d.createElement("script"); s.type = "application/ld+json";
    s.textContent = JSON.stringify({ "@type": "JobPosting", hiringOrganization: { name: org }, description: jd }); d.head.append(s); }
  if (og) { const m = d.createElement("meta"); m.setAttribute("property", "og:site_name"); m.content = og; d.head.append(m); }
  for (const h of h1 || []) { const e = d.createElement("h1"); e.textContent = h; d.body.append(e); }
  if (org === null) { const m = d.createElement("main"); m.textContent = jd; d.body.append(m); }
  return extractJob(d, new URL(url));
}"""


@pytest.fixture(scope="module")
def read():
    with pw.sync_playwright() as p:
        b = p.chromium.launch(channel="chromium")
        page = b.new_page()
        page.add_script_tag(content=(ROOT / "extension" / "extract.js").read_text(encoding="utf-8"))
        yield lambda url, org=None, og="", title="", h1=(), jd=JD: page.evaluate(MAKE, [url, org, og, title, list(h1), jd])
        b.close()


@pytest.mark.parametrize("url,org,og,title,jd,company", [
    # the site's slogan or page name instead of the company
    ("https://www.fabrikam.com/careers/1", None, "Build your Career at Fabrikam", "", JD, "Fabrikam"),
    ("https://x.fa.em5.oraclecloud.com/job/1", None, "Contoso Global Career Site", "", JD, "Contoso"),
    ("https://careers.fabrikam.com/1", None, "Careers at Fabrikam", "", JD, "Fabrikam"),
    ("https://jobs.example.com/1", "at Cedar & Finch", "", "", JD, "Cedar & Finch"),
    ("https://jobs.example.com/1", "At Home Tailors", "", "", JD, "At Home Tailors"),
    # the hiring software's name
    ("https://ats.rippling.com/northwind-inc/jobs/1", "Rippling Recruiting", "", "", JD, "Northwind"),
    ("https://ats.rippling.com/northwind-inc/jobs/1", None, "Rippling Recruiting", "", JD, "Northwind"),
    # legal entities
    ("https://fabrikam.wd5.myworkdayjobs.com/x/job/1", "CA01 FABRIKAM Canada Dev. Inc.", "", "", JD, "FABRIKAM"),
    ("https://adventureworks.wd1.myworkdayjobs.com/x/job/1", "207 Adventure Works Technology Canada ULC", "", "", JD, "Adventure Works"),
    ("https://parent.wd3.myworkdayjobs.com/x/job/1", "Parent Labs", "", "", JD, "Parent Labs"),       # a real name stays whole
    ("https://jobs.example.com/1", "Tailspin Toys, LLC", "", "", JD, "Tailspin Toys"),
    ("https://jobs.example.com/1", "Contoso.com Services LLC", "", "", JD, "Contoso"),
    # run-together web addresses, spelled the way the posting spells them
    ("https://wingtiptoys.wd12.myworkdayjobs.com/x/job/1", None, "", "", "At Wingtip Toys we build. " + JD, "Wingtip Toys"),
    ("https://job-boards.greenhouse.io/litware1/jobs/1", None, "", "", JD, "Litware"),
    ("https://job-boards.greenhouse.io/embed/job_app?for=litware&token=1", None, "", "", JD, "Litware"),
    ("https://careers-abc.icims.com/jobs/1/job", None, "", "", "ABC is hiring. " + JD, "ABC"),
    # a job title is never the company
    ("https://jobs.proseware.com/job/1", None, "", "Summer Intern - Technical", "Proseware is hiring. " + JD, "Proseware"),
    # names that look unusual but are right
    ("https://jobs.example.com/1", "500 Widgets", "", "", JD, "500 Widgets"),
    ("https://jobs.example.com/1", "Career Karma Labs", "", "", JD, "Career Karma Labs"),
])
def test_company(read, url, org, og, title, jd, company):
    assert read(url, org, og, title, jd=jd)["company"] == company


def test_job_board_is_never_the_employer(read):
    assert read("https://jobright.ai/jobs/info/1", og="Jobright", title="AI Intern | Jobright")["company"] == ""


def test_title_skips_page_furniture(read):
    got = read("https://www.fabrikam.com/careers/1", og="Fabrikam",
               h1=["Fabrikam homepageCareersSkip to main content", "What to Expect", "Internship, Software Engineer (Summer 2027)"])
    assert got["role"] == "Internship, Software Engineer (Summer 2027)"


def test_html_escaped_more_than_once_becomes_text(read):
    html = "<div><p>Responsibilities: build &amp; ship</p><ul><li>Python experience</li></ul></div>" + f"<p>{JD}</p>"
    for _ in range(3):
        got = read("https://jobs.example.com/1", org="Contoso", jd=html)["jd"]
        assert "build & ship" in got and "Python experience" in got and "<" not in got and "&lt;" not in got
        html = html.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
