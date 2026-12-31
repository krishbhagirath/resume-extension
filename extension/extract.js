// @ts-check
// Reads a job posting out of a page. Shared by the floating button (content.js).
// Works on the live page or on a fetched + parsed document (apply pages that hide the posting).
//
// Order: your highlighted text -> schema.org JobPosting data -> known job-site adapters
//        -> largest block of text that reads like a posting. Navigation, forms, cookie banners,
//        buttons and similar page chrome are stripped before reading.

/**
 * @typedef {{ match: RegExp, jd: string[], role: string[], company: string[], slug?: number, sub?: boolean, name: string }} Adapter
 * @typedef {{ jd: string, company: string, role: string, source: string, confidence: number, issues: string[] }} ExtractedJob
 */

/** @type {Adapter[]} */
var RT_ATS = [
  { name: "linkedin", match: /(^|\.)linkedin\.com$/, jd: ["#job-details", ".jobs-description__content", ".jobs-box__html-content", ".description__text"],
    company: [".job-details-jobs-unified-top-card__company-name", ".topcard__org-name-link", ".jobs-unified-top-card__company-name"],
    role: [".job-details-jobs-unified-top-card__job-title", ".top-card-layout__title", ".jobs-unified-top-card__job-title", "h1"] },
  { name: "greenhouse", match: /greenhouse\.io$/, jd: [".job__description", "#content", ".job-post", "#app_body"], role: [".job__title h1", ".app-title", "h1"], company: [".company-name"], slug: 0 },
  { name: "lever", match: /lever\.co$/, jd: [".posting-page .section-wrapper.page-full-width", ".content .section-wrapper", ".posting-page"], role: [".posting-headline h2"], company: [], slug: 0 },
  { name: "workday", match: /myworkdayjobs\.com$|myworkdaysite\.com$/, jd: ['[data-automation-id="jobPostingDescription"]'], role: ['[data-automation-id="jobPostingHeader"]'], company: [], sub: true },
  { name: "ashby", match: /ashbyhq\.com$/, jd: ['[class*="descriptionText"]', '[class*="_description_"]'], role: ["h1"], company: [], slug: 0 },
  { name: "smartrecruiters", match: /smartrecruiters\.com$/, jd: ['[itemprop="description"]', ".job-sections"], role: ["h1"], company: [], slug: 0 },
  { name: "icims", match: /icims\.com$/, jd: [".iCIMS_JobContent", ".iCIMS_Expandable_Text"], role: ["h1"], company: [], sub: true },
  { name: "workable", match: /workable\.com$/, jd: ['[data-ui="job-description"]', "main"], role: ["h1"], company: [], slug: 0 },
  { name: "bamboohr", match: /bamboohr\.com$/, jd: [".BambooRich", "#js-careers-root"], role: ["h2", "h1"], company: [], sub: true },
  { name: "jobvite", match: /jobvite\.com$/, jd: [".jv-job-detail-description"], role: [".jv-header"], company: [], slug: 0 },
  { name: "indeed", match: /(^|\.)indeed\.[a-z.]+$/, jd: ["#jobDescriptionText"], role: ['[data-testid="jobsearch-JobInfoHeader-title"]', "h1"], company: ['[data-testid="inlineHeader-companyName"]', '[data-company-name="true"]'] },
  { name: "glassdoor", match: /(^|\.)glassdoor\.[a-z.]+$/, jd: ['[class*="JobDetails_jobDescription"]', "#JobDescriptionContainer"], role: ['[data-test="job-title"]', "h1"], company: ['[data-test="employer-name"]'] },
  { name: "simplify", match: /(^|\.)simplify\.jobs$/, jd: ['[data-testid="job-description"]', '[class*="job-description"]', '[class*="JobDescription"]', "#job-description", "article", "main"],
    role: ['[data-testid="job-title"]', "h1"], company: ['[data-testid="company-name"]', 'a[href^="/c/"]', 'a[href*="simplify.jobs/c/"]'] },
  { name: "rippling", match: /(^|\.)ats\.rippling\.com$/, jd: [], role: ["h1"], company: [], slug: 0 },
  { name: "eightfold", match: /\.eightfold\.ai$/, jd: [], role: ["h1"], company: [], sub: true },
  { name: "waterlooworks", match: /waterlooworks|mosaic|mcmaster/, jd: ["#postingDiv", ".postings-table", "main"], role: ["h1"], company: [] },
];

// Page chrome that is never part of a posting.
var RT_NOISE = "script, style, noscript, template, svg, nav, header, footer, form, aside, button, select, input, textarea, iframe, " +
  "[role=navigation], [role=banner], [role=contentinfo], [role=dialog], [aria-hidden=true], [hidden], " +
  "[class*=cookie], [id*=cookie], [class*=consent], [class*=share], [class*=breadcrumb], [class*=similar-jobs], [class*=recommend]";
var RT_BLOCK = "p, li, br, h1, h2, h3, h4, h5, h6, div, section, article, tr, dt, dd, ul, ol";
var RT_JUNK_LINE = /^(apply( now| for this job)?|save( job)?|share( this job)?|report( this)? job|easy apply|sign in|log in|back to (jobs|search)|show (more|less)|see more|copy link|follow|…more|\d+ (applicants|views))$/i;

/** @param {string} s */
function rtClean(s) {
  return (s || "").replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** @param {string} slug */
function rtTitleCase(slug) {
  return decodeURIComponent(slug || "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

// Sites that host other companies' postings: their own name is never the employer.
var RT_HOSTS = /linkedin|indeed|glassdoor|greenhouse|lever\b|workday|ashby|simplify|icims|smartrecruiters|workable|bamboohr|jobvite|rippling|oraclecloud|eightfold|avature|successfactors|taleo|jobright|ziprecruiter|wellfound|handshake|waterlooworks|ultipro|paylocity|dayforce|adp\.com/i;
var RT_LEGAL = /[,\s]+(inc|incorporated|llc|ltd|limited|corp|corporation|co|plc|gmbh|ulc|lp|llp|s\.?a\.?)\.?\s*$/i;
var RT_JOB_WORDS = /\b(intern(ship)?s?|co-?op|engineer(ing)?|developer|analyst|scientist|manager|associate|specialist|technician|position|opening|vacancy|job|summer|winter|fall|spring)\b/i;

/** "Build your Career at Tesla" -> "Tesla", "Ford Global Career Site" -> "Ford", "Amazon.com Services LLC" -> "Amazon".
 * @param {string} name */
function rtCleanCompany(name) {
  let n = rtClean(name).split("\n")[0]
    .replace(/^at\s+(?=\S)/, "")          // "at Fabrikam", but not a company called "At Home"
    .replace(/^(build (your|a) career|careers?|jobs?|work(ing)?|life|opportunities|join us|current openings)\s+(at|with)\s+/i, "")
    .replace(/[\s|:–-]*\b((global|external|corporate|early)\s+)?(careers?|jobs?|job board|job search)(\s+(web)?(site|page|portal|home|cent(er|re)))?\s*$/i, "");
  for (let i = 0; i < 2; i++) n = n.replace(RT_LEGAL, "");
  return n.replace(/\.com services$/i, "").replace(/[\s.,|:–-]+$/, "").trim().slice(0, 80);
}

/** How the page itself spells a run-together name: "capitalone" -> "Capital One". "" when it never appears.
 * @param {string} slug @param {string[]} texts */
function rtRespell(slug, texts) {
  const letters = slug.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (letters.length < 3 || letters.length > 40) return "";
  const re = new RegExp("(?<![A-Za-z0-9])" + letters.split("").join("[ &.'’-]{0,3}") + "(?![A-Za-z0-9])", "gi");
  for (const t of texts) {
    /** @type {Map<string, number>} */
    const seen = new Map();
    for (const m of (t || "").match(re) || []) if (/^[A-Z0-9]/.test(m) && /[A-Z]/.test(m)) seen.set(m, (seen.get(m) || 0) + 1);
    if (seen.size) return [...seen].sort((a, b) => b[1] - a[1])[0][0];
  }
  return "";
}

/** A name from a web address: "addepar1" -> "Addepar", "exacare-inc" -> "Exacare", spelled the page's way if it can be.
 * @param {string} slug @param {string[]} texts */
function rtFromSlug(slug, texts) {
  let s = slug || "";
  try { s = decodeURIComponent(s); } catch { /* keep it as it is */ }
  s = s.replace(/[-_ ](inc|llc|ltd|corp|co)\.?$/i, "").replace(/([a-z])\d{1,2}$/i, "$1").replace(/(.{4})(operating)?llc$/i, "$1");
  return rtRespell(s, texts) || rtTitleCase(s);
}

/** The company's own part of an address: "jobs.nexteraenergy.com" -> "nexteraenergy". "" on job-hosting sites. @param {string} host */
function rtDomainName(host) {
  const parts = host.replace(/^www\./, "").split(".");
  while (parts.length > 1 && parts[parts.length - 1].length <= 3) parts.pop();        // .com, .co.uk
  const last = parts.length > 1 && /^(jobs|careers|work|tech|example)$/.test(parts[parts.length - 1]) ? parts[parts.length - 2] : parts[parts.length - 1];
  const name = (last || "").replace(/^(weare|joinus|join)(?=.{3})/, "").replace(/(.)(careers|jobs)$/, "$1");
  return RT_HOSTS.test(host.split(".").slice(-2).join(".")) ? "" : name;
}

/** Workday gives the legal entity, often with an internal code ("CA01 NVIDIA Canada Dev. Inc."). The address has the
 * everyday name, so use the part of the entity that matches it. @param {string} name @param {string} tenant */
function rtWorkdayCompany(name, tenant) {
  const n = name.replace(/^([A-Z]{1,3}\d{1,4}|\d{2,5})\s+(?=[A-Z])/, "");
  const formal = n !== name || RT_LEGAL.test(n);
  return (formal && rtRespell(tenant, [n])) || n;
}

/** Page furniture that some sites put in their heading, instead of the job title. @param {string} role */
function rtBadRole(role) {
  return !role || /skip to (main )?content|home ?page|cookie|^(careers?|jobs?|job details?|search|menu)$|^what to expect|consider before submitting/i.test(role);
}

/** Readable text of an element without page chrome. @param {Element | null} el */
function rtText(el) {
  if (!el) return "";
  const copy = /** @type {Element} */ (el.cloneNode(true));
  copy.querySelectorAll(RT_NOISE).forEach((n) => n.remove());
  copy.querySelectorAll(RT_BLOCK).forEach((n) => n.append("\n"));
  const lines = rtClean(copy.textContent || "").split("\n").filter((ln) => !RT_JUNK_LINE.test(ln.trim()));
  return rtClean(lines.join("\n"));
}

/** @param {string} html */
function rtHtmlToText(html) {
  const read = (/** @type {string} */ h) => rtText(new DOMParser().parseFromString(`<div>${h}</div>`, "text/html").body);
  let t = read(html);
  // some sites escape their HTML two or three times
  for (let i = 0; i < 3 && /(<|&lt;)\/?(p|div|li|ul|br|span|strong|h\d)\b[^>]*?(>|&gt;)/i.test(t); i++) t = read(t);
  return t;
}

/** How much this text looks like a complete posting (0..1), with reasons when it doesn't. @param {string} jd @param {string} source */
function rtConfidence(jd, source) {
  const issues = [];
  const words = jd ? jd.split(/\s+/).length : 0;
  let c = { selection: 0.95, "page data": 0.9, adapter: 0.85, "the posting page": 0.8, earlier: 0.75, heuristic: 0.6 }[source] ?? 0.5;
  if (words < 40) { c -= 0.45; issues.push("very short"); }
  else if (words < 80) { c -= 0.2; issues.push("short"); }
  else if (words < 150) { c -= 0.08; }
  if (words > 3500) { c -= 0.2; issues.push("very long (may include other page text)"); }
  const cues = [/responsibilit|what you('ll| will) do|the role|day[- ]to[- ]day/i, /qualifications?|requirements?|what you('ll)? (need|bring)|must have|you have/i,
    /experience|skills?|degree|knowledge of/i];
  const hits = cues.filter((r) => r.test(jd)).length;
  if (hits < 2) { c -= 0.25; issues.push("no requirements or responsibilities section found"); }
  if (/cookie|privacy policy|sign in to|create (an )?account|captcha/i.test(jd.slice(0, 400))) { c -= 0.2; issues.push("starts with site text, not the posting"); }
  return { confidence: Math.max(0, Math.min(1, Math.round(c * 100) / 100)), issues };
}

/**
 * @param {Document} [doc]
 * @param {Location | URL} [loc]
 * @returns {ExtractedJob}
 */
function extractJob(doc = document, loc = location) {
  const live = doc === document;
  /** @param {string} sel */
  const text = (sel) => { try { return rtText(doc.querySelector(sel)); } catch { return ""; } };
  /** @param {string[] | undefined} sels */
  const first = (sels) => { for (const s of sels || []) { const t = text(s); if (t) return t; } return ""; };
  /** @param {string} s */
  const oneLine = (s) => rtClean(s).split("\n")[0].trim();
  const out = { jd: "", company: "", role: "", source: "", confidence: 0, issues: /** @type {string[]} */ ([]) };
  let kind = "";
  const host = loc.hostname;

  // 1) Text you highlighted always wins.
  if (live) {
    const picked = rtClean(String(window.getSelection() || ""));
    if (picked.length > 200) { out.jd = picked; out.source = "your selection"; kind = "selection"; }
  }

  // 2) schema.org JobPosting data, which many job boards include.
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(s.textContent || "");
      const list = Array.isArray(data) ? data : data["@graph"] || [data];
      const job = list.find((d) => d && [].concat(d["@type"]).includes("JobPosting"));
      if (!job) continue;
      if (!out.jd && typeof job.description === "string") { out.jd = rtHtmlToText(job.description); out.source = "page data"; kind = "page data"; }
      out.role = out.role || oneLine(String(job.title || ""));
      const org = job.hiringOrganization;
      out.company = out.company || oneLine(typeof org === "string" ? org : String(org?.name || ""));
      break;
    } catch { /* malformed JSON-LD: ignore */ }
  }

  // 3) Known job sites.
  const site = RT_ATS.find((s) => s.match.test(host));
  let slug = "";     // the company's part of the address on a job site
  if (site) {
    if (!out.jd) { const t = first(site.jd); if (t.length > 200) { out.jd = t; out.source = site.name; kind = "adapter"; } }
    out.role = out.role || oneLine(first(site.role));
    out.company = out.company || oneLine(first(site.company));
    const parts = loc.pathname.split("/").filter(Boolean);
    slug = site.sub ? host.split(".")[0].replace(/^([a-z]*careers|[a-z]*jobs|external|intern)-/, "") : site.slug === undefined ? "" : parts[site.slug] === "embed" ? new URLSearchParams(loc.search).get("for") || "" : parts[site.slug] || "";
    if (/^rippling recruiting$/i.test(out.company)) out.company = "";     // the hiring software, not the employer
    if (site.name === "workday" && out.company) out.company = rtWorkdayCompany(out.company, slug);
  }

  // 4) Fallback: the smallest block that still holds the posting (avoids grabbing the whole page).
  if (!out.jd) {
    let best = "", bestScore = 0;
    for (const el of doc.querySelectorAll("main, article, [role=main], section, div")) {
      const raw = (el.textContent || "").length;
      if (raw < 300 || raw > 40000) continue;
      const rawText = el.textContent || "";
      if (!/responsib|what you('ll| will) do|qualif|requirement/i.test(rawText)) continue;  // cheap check before cleaning
      const t = rtText(el);
      const cues = [/responsib|what you('ll| will) do/i, /qualif|requirement|what you (need|bring)/i, /experience|skills/i].filter((r) => r.test(t)).length;
      if (cues < 2) continue;
      const score = cues * 1000 - Math.abs(t.length - 3500) / 10;  // postings are usually 1.5k-6k chars
      if (score > bestScore) { best = t; bestScore = score; }
    }
    if (best.length > 200) { out.jd = best; out.source = "page text"; kind = "heuristic"; }
  }

  // Company from its part of a job site's address, then page metadata, then the site's own address.
  if (!out.company && slug) out.company = rtFromSlug(slug, [doc.title || "", out.jd]);
  out.company = rtCleanCompany(out.company);
  if (!out.company) {
    const og = doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content") || "";
    const title = doc.title || "";
    const domain = rtDomainName(host);
    const guesses = [
      RT_HOSTS.test(og) ? "" : og,
      title.match(/ at ([^|\-–]+)/i)?.[1] || "",
      rtRespell(domain, [title, out.jd]),
      title.match(/^([^|\-–]+?)\s[-–|]/)?.[1] || "",
      rtTitleCase(domain),
    ].map(rtCleanCompany);
    out.company = guesses.find((g) => g && !RT_JOB_WORDS.test(g) && !RT_HOSTS.test(g)) || "";
  }
  if (rtBadRole(out.role)) {
    const heads = [...doc.querySelectorAll("h1, h2")].slice(0, 12).map((h) => oneLine(rtText(h)));
    const og = doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || "";
    const h1 = oneLine(text("h1"));
    out.role = !rtBadRole(h1) ? h1 : [...heads, og.split("|")[0], (doc.title || "").split("|")[0]].map(oneLine).find((r) => !rtBadRole(r) && RT_JOB_WORDS.test(r)) || "";
  }
  out.role = out.role.slice(0, 120);
  out.jd = out.jd.slice(0, 20000);
  const q = rtConfidence(out.jd, kind);
  out.confidence = out.jd ? q.confidence : 0;
  out.issues = out.jd ? q.issues : ["no posting text found"];
  return out;
}

/** Is this page a job posting or an application form? @param {Document} [doc] @param {Location | URL} [loc] */
function looksLikeJobPage(doc = document, loc = location) {
  const host = loc.hostname, path = loc.pathname + loc.search;
  if (/(^|\.)linkedin\.com$/.test(host)) return /\/jobs\//.test(path) && /currentJobId=|\/jobs\/view\//.test(path);
  if (/(^|\.)indeed\./.test(host)) return /viewjob|vjk=|jk=/.test(path);
  if (/(^|\.)glassdoor\./.test(host)) return /job-listing|jobListingId|\/Job\//i.test(path);
  if (/(^|\.)simplify\.jobs$/.test(host)) return /^\/p\/|\/jobs?\/[\w-]+/.test(loc.pathname) || /jobId=/.test(loc.search);
  if (RT_ATS.some((s) => s.match.test(host))) return true;
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) if (/JobPosting/.test(s.textContent || "")) return true;
  if (!/job|career|position|opening|posting|apply|vacanc|intern/i.test(host + path)) return false;
  const body = (doc.body?.textContent || "").slice(0, 40000);
  const hits = [/responsibilit/i, /qualification|requirement/i, /apply|application/i, /experience/i].filter((r) => r.test(body)).length;
  return hits >= 3;
}

/** The file input on an application form where a resume goes. @param {Document} [doc] */
function findResumeInput(doc = document) {
  const inputs = /** @type {HTMLInputElement[]} */ ([...doc.querySelectorAll('input[type="file"]')]);
  if (!inputs.length) return null;
  const RESUME = /resume|résumé|\bcv\b|curriculum/i, OTHER = /cover|transcript|portfolio|photo|image|additional/i;
  /** @param {string} text @param {number} weight */
  const score = (text, weight) => (RESUME.test(text) ? weight : 0) - (OTHER.test(text) ? weight : 0);
  const scored = inputs.map((el) => {
    const own = [el.id, el.name, el.getAttribute("aria-label"), el.getAttribute("data-automation-id"),
      el.id ? doc.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : ""].join(" ");
    let s = score(own, 4);
    let p = el.parentElement;
    for (let i = 0; i < 5 && p && p.querySelectorAll('input[type="file"]').length === 1; i++, p = p.parentElement) {
      s += score((p.textContent || "").slice(0, 300), 2);
    }
    return { el, s };
  }).sort((a, b) => b.s - a.s);
  if (scored[0].s > 0) return scored[0].el;
  return inputs.length === 1 ? inputs[0] : null;
}
