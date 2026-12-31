# How Resumax works

## Pieces

| Piece | Where | Job |
|---|---|---|
| Chrome extension (MV3) | `extension/` | Finds postings, shows the button and panel, starts a job, polls it, downloads, attaches |
| Local server (FastAPI) | `server/app.py` | Secured API on 127.0.0.1, web page, job store |
| Pipeline | `server/tailor.py` + modules below | Posting → one-page PDF |
| Web page | `ui/` (plain HTML, CSS and JavaScript, no build step) | First-time setup, new resume, finished resumes, experience editor, settings |
| Bank | `data/experiences.yaml` | Your accomplishments (schema v2, validated by `server/bank.py`) |
| Template | `templates/jakes/` | Your Overleaf (Jake's Resume) preamble with Jinja loops and spacing knobs |

## The web page and the panel

| File | What's in it |
|---|---|
| `ui/kit.js` | Small shared helpers: messages with Undo, dialogs, screen changes |
| `ui/app.js` | Moving between screens, the New resume form, ranking engine, learning and settings |
| `ui/resume.js` | A finished resume with its highlights, the editor beside it, the Resumes list, comparing two versions |
| `ui/bank.js` | The Experience editor, importing and backups |
| `ui/setup.js` | First-time setup |
| `extension/motion.js` | Dragging, menus and gliding lists. The server also serves it to the web page, so both feel the same |
| `extension/content.js` | The button and panel, inside a shadow root so a site's styles can't reach in |

- **The page you see is the real PDF.** `GET /api/page/{id}?w=` returns its first page as a picture (`server/pageview.py`, drawn once and kept in the run folder). `GET /api/run/{id}/view` says what the job asked for, split into on the page, left off, and not in your experience, plus where each word is, so it can be highlighted.
- **Editing a finished resume:** `POST /api/run/{id}/draft` reopens the preview it was built from, or plans a new one from the same posting and your earlier changes.
- **Reordering** works with a mouse, touch, or the arrow keys on a focused handle. Motion is off when your system asks for reduced motion.
- **The Experience screen saves by itself.** Those saves keep the backup from before you started editing, instead of replacing it every second.
- **On a site with strict rules** the panel still works: its font and the page picture arrive from the extension as data, so nothing is loaded from the site's point of view.
- **Font:** Instrument Sans, included under the SIL Open Font License (`ui/fonts/OFL.txt`, `extension/OFL.txt`).

## First-time setup (`ui/setup.js`)

`setup.bat` installs everything and doesn't create a bank. The page asks `GET /api/setup` what's done; with no `data/experiences.yaml` it opens the walkthrough instead of the app.

1. **Start:** a resume PDF, typing by hand, or the sample person (`data/example-bank.yaml`). `POST /api/parse-resume` (`importer.py`) reads contact details, education, entries and skills from the PDF. Nothing is saved yet: the draft lives in the browser's local storage, so a refresh loses nothing.
2. **About you, Experience, Education and skills:** each step says what's missing next to the field. The sheet beside the form is a drawing, not the real PDF.
3. **Ranking:** `POST /api/engine` checks an API key (by listing models, which is free) and writes `ENGINE` and `ANTHROPIC_API_KEY` to `.env`, keeping your other lines. The key is never sent back to the page.
4. **Save:** `POST /api/setup/bank` creates the bank. It only ever replaces a missing bank or the sample, never a real or broken one.
5. **Chrome:** shows the folder to load and polls `/api/health` until the extension pairs. With no bank yet, the extension's panel and popup point back here.

Points are edited as plain text with `**bold**`; `friendly()` and `unfriendly()` in `app.js` convert to and from the LaTeX that's stored.

## Pipeline (`server/tailor.py`)

1. **Analyze** (`analyzer.py`, deterministic). Splits the posting into sections (required, responsibilities, preferred, about, benefits), finds skills with `lexicon.py` (aliases, longest non-overlapping match, filters for ambiguous names like C, R, Go, CAN, Spring), and weights each requirement by section, "must/required" wording, repetition, position, and the job title. It also classifies role type (backend, ML, embedded, hardware…) and scores how complete the text looks. Below 45% confidence the job stops and asks for the real posting.
2. **Score** (`retrieval.py`). Every bullet is a candidate with evidence of skills (in its own text, or only in its item's heading/stack), keyword overlap, role fit, measured results, recency, and an estimated line cost.
3. **Re-rank**. With `ENGINE=local`, the default (`semantic.py`): bullets and the job's top 15 requirements + responsibility lines are embedded with bge-small (fastembed/ONNX, offline after one download). `parts["semantic"]` = importance-weighted max cosine to those queries, rescaled within the bank (median bullet 0, best 1). Its planner weight (1.5) matches Claude's rank bonus, since it stands in for it. No Claude calls. With `ENGINE=api` (`llm.py`, off unless you add your own key): the top 40 candidates (id + text) and the top requirements go to Claude in one call with structured output (default model Haiku 5.5). Claude returns an ordered list of ids, plus the company and title. Unknown ids are dropped. Its rank adds a bonus; it can't add text. Answers are cached by prompt hash. Failure or no usage → built-in ranking, with a warning.
4. **Select** (`planner.py`). Budgeted greedy selection with diminishing returns: each requirement's coverage counts less the more it's already covered. There's a redundancy penalty, and a cost in lines against a page budget derived from the template. Constraints: max experiences/projects, min/max bullets per item, `alt_of` and `overlaps` exclusivity, pinned/hidden. An item enters the page through its `lead` (intro) point, which trimming never removes; within an item, bullets print lead first, then pinned, then by score, and a drag order from the preview wins. Recent internships get a small anchor bonus.
5. **Render + fit** (`render.py`, `layout.py`). The plan fills the template, so all text goes through `bank.safe_latex` (whitelisted formatting only). Tectonic compiles it, and pdfplumber measures the real PDF: pages, bottom gap, smallest font, text past the 0.25in edge. The loop then adjusts:
   - **Too long:** swap to shorter alternatives, then drop the lowest-value bullet, then tighten spacing within the template's bounds.
   - **Too short:** add the next best content, then relax spacing.

   It keeps the best valid attempt (up to 10 compiles; usually 1). A heading too wide for the line gets a specific error naming the line.
6. **Reword** (optional, off by default; `factcheck.py`, `linefit.py`). `linefit.py` renders every bank bullet once (cached per bank and template version) and measures lines used and last-line fill in the real PDF. Those measured line counts replace the character estimate in the page budget, and bullets with a short last line get a small penalty. Rewording only targets bullets with a short last line, or a tagged skill the job wants (at most `max_rephrase`). Each target gets a character limit (one line, or nearly two full lines). A rewording is accepted only if:
   - it keeps XYZ form (past-tense verb first, a number, the "by/using/via" method)
   - it keeps every number and unit
   - it adds no technology except from that bullet's own text, tags or notes (not the project stack)
   - it adds no new name or claim
   - it stays on topic and within its length limit

   After re-fitting, each reworded bullet is measured again; a short last line rejects it and the layout runs once more.
7. **Scorecard** (`evaluate.py`). Coverage of weighted requirements, *supported* coverage (only counting what your bank can show), unsupported requirements, share of quantified bullets, specificity, redundancy, rewording counts, one-page check. Every printed bullet has provenance: bank id, your wording or a checked rewording.

## Drafts: preview first, compile once (`server/drafts.py`)

The extension doesn't compile until you approve the content.
- **Plan job** (`POST /api/jobs` with `mode: "plan"`): `tailor.prepare()` runs steps 1-4 (analyze, score, rank, select) with no LaTeX. It saves `output/drafts/<id>.json` with the posting, the variant, the model's ranking (`llm_rank`), overrides, your order and wording, and a preview.
- **Edits** (`POST /api/drafts/{id}/edit`): run synchronously and return the new preview in about a second. The batch format is the same as the run editor (`items`, `bullets`), plus `order` (items per section), `bullet_order` (per item) and `texts` (your wording per bullet, `null` to undo). Re-planning reuses `llm_rank`, so it never calls the model. Items and bullets are checked by the same code as finished runs. Edited bullets are kept on the page, and their line count is estimated from the template's measured line width. `add: [{section, in}]` puts another item on the page (an unused id, or `"any"` = best fit): the items already in that section are pinned so nothing you can see is pushed out, and if the section is at its limit, `limits` raises `max_experiences`/`max_projects` for this draft only (`tailor.prepare(limits=...)`). `add_bullets: [{item, in}]` puts one more point under an item (an unused bullet of it that isn't another wording of a shown one, or `"any"` = its highest-scoring one by the draft's saved ranking): the item and its current points are pinned, and if the item is at `max_bullets_per_item`, `limits.bullets[item]` raises it for this draft (`Selection.item_max`). Automatic best-fit picks (items or points) never choose something you removed. `reset` returns to the first plan and clears `limits`.
- **Build** (`POST /api/drafts/{id}/build`): a job keyed by draft and revision. It re-plans exactly as previewed, then `tailor.finish()` runs the layout loop once (rewording skips your edited bullets) and writes a normal run. `fit_changes` reports anything the one-page fitting left out or added. Your wording prints as `printed: "edited"`. When the draft had changes, one pick is logged (`source: "edit"`, the first plan vs the built resume, reasons projects / bullets / layout).
- `planner.Selection.order` applies your item and bullet order in `ordered()`. Anything you didn't place keeps its usual position after the ones you did.
- The full pipeline (`tailor.run`) is `prepare` + `finish`, so the web page and the API's default mode are unchanged.

## Jobs (`server/pipeline.py`)

States: `queued → analyzing → matching → selecting → rendering → optimizing → (writing → optimizing) → completed | failed | cancelled`.

- Each job runs on a server thread (not in the extension's service worker, which Chrome can stop at any time). The extension polls `GET /api/jobs/{id}` and keeps the active job id in `chrome.storage.session`, so closing the panel or a worker restart loses nothing.
- **Idempotent:** a key over posting text, company, role, bank hash, template hash, engine, model, and reword setting. A duplicate click returns the running job; the same inputs return the finished file (unless `force`).
- **Cancel** stops between steps and between compiles. **Timeout:** 7 minutes.
- Errors carry a code (`low_confidence`, `usage_limit`, `not_signed_in`, `timeout`, `compile`, `layout`, `bank_invalid`, `interrupted`, `internal`), a plain message, and whether retrying helps.
- State is written to `output/jobs/<id>.json`; events go to `output/logs/pipeline.jsonl` (no posting text). Jobs cut off by a restart are marked `interrupted`.
- Each run folder keeps the PDF, `.tex`, and `run.json`. That holds the posting, analysis, plan, provenance, scorecard, layout history, timings, token counts, bank/template versions, the variant and swap overrides, and `bullet_scores` (each printed bullet's score and its parts). Two jobs finishing in the same second get `-2`, `-3`… folders.
- **Variants:** `POST /api/jobs` takes `variant: "claude" | "matcher"` (matcher skips the re-rank call). The variant is part of the idempotency key.

## A/B picks (`server/picks.py`)

- `POST /api/compare` starts both variants for one posting and returns `{a, b}` jobs in random order. It refuses (409) when Claude isn't available, since both would be the matcher.
- `POST /api/picks {run_a, run_b, winner: "a"|"b", reasons: [projects|bullets|skills|layout]}` appends one line to `output/picks.jsonl`. For each run it saves the variant, the mode actually used (a Claude run that fell back is `offline`), the scorecard, the items and skills line, and the per-bullet score parts from `run.json`. No posting text.
- **Swaps:** `GET /api/run/{id}/swap-options` lists the unused bullets of each printed item; with `strict_lines`, short-last-line bullets are marked blocked. `POST /api/run/{id}/swap {out, in}` (same item only) starts a job with `exclude`/`include` overrides merged from the base run. The excluded bullet is removed from the candidates and the included one is pinned. This happens after the re-rank, so the Claude prompt and its cache hit are unchanged. When the job finishes it logs a pick automatically (`source: "swap"`, the new run wins, reason `bullets`, plus `applied`: whether the swapped-in bullet actually fit).
- **Replacing a whole item:** `GET /api/run/{id}/items` lists the experiences and projects on the page and, per section, the unused visible items that could replace one. An item is marked `blocked` with strict lines on when every bullet has a short last line, and lists its `overlaps` with printed items. `POST /api/run/{id}/replace {out, in}`: `in` empty/null removes the item, letting the planner use the space; `"any"` picks the unused item in the same section with the highest built-in matcher score for the posting (sum of its 3 best bullets, no Claude call) and returns it as `replaced_with`; an item id puts in exactly that one. Same section only, and an item can't come in if it overlaps a different printed item. The request starts a job with `exclude_items`/`include_items` overrides merged from the base run. All four override lists (`include`, `exclude`, `include_items`, `exclude_items`) are part of the idempotency key and carry over between bullet swaps and item replacements. In `tailor.py` the excluded item's bullets are dropped and the included item is pinned. When the job finishes it logs a pick (`source: "swap"`, `swap.kind: "item"`, `action: remove|replace`, `chosen: auto|you`, reason `projects`). The extension doesn't download until you click Download, so you can check and replace items first.
- **Batch edits (the extension's preview editor):** `GET /api/run/{id}/edit-options` returns, per section, the items on the page with their printed bullets and `spare` bullets (that item's unused ones), plus the unused items. `POST /api/run/{id}/edit {items: [{out, in}], bullets: [{out, in}]}` applies them all in one rebuild. Item `in` is an id, `"any"` or null (remove). Named picks are resolved first, so `"any"` never takes an item you named, and each `"any"` gets a distinct best fit. Bullet `in` is a spare of the same item or null. A batch is refused if it changes something twice, picks the same item or bullet twice, changes bullets of an item that's leaving, or brings in something that can't print or is the same work as an item staying. One pick is logged per batch (`swap.kind: "batch"`, each change with `applied`).
- Bank files are never written by any of this.
- **Learning from preview edits** (`server/habits.py`): counts, per experience or project, how many edited postings you added it to, kept it on or removed it from, using the `edit` and `swap` rows of `output/picks.jsonl`. `pull = (added + kept - removed) / (added + kept + removed + 3)`, and the planner multiplies that item's value by `e^(1.6 x pull)`, so about 0.2x to 5x. Pinned items and manual changes still win. Only named additions count, and items that fell off to make room don't count as removed. Each draft and run stores the pulls it was planned with (`learned`), so later edits never move an existing preview. `GET /api/learning` lists what was learned; `POST /api/learning {on?, forget?: id|"*"}` turns it off or forgets, kept in `output/learning.json`.
- **Learned weights** (`tests/learn_weights.py`): one feature vector per resume (each score part summed over printed bullets, plus the short-last-line count). It fits `LogisticRegression(fit_intercept=False)` on `features(A) - features(B)` → winner, with each pick also added mirrored so swaps (always "B wins") don't bias it. Leave-one-out accuracy is compared with the hand-set weights scored as a linear model on the same features. Coverage is 1, `QUALITY_WEIGHTS` as set, and a short last line costs `(1 - SHORT_LINE_FACTOR)` × the mean bullet quality; evidence and recency are ungated there. If the learned weights win and there are ≥ `--min-picks` (15), they're written to `data/learned_weights.json` (git-ignored), scaled so the `QUALITY_WEIGHTS` total is unchanged, with negatives clamped to 0 and the short-line factor in 0.5–1.0. `planner.active_weights()` uses that file when it's present and valid (re-checked at most once a second), and `run.json` stats record `weights: learned | hand-set`. `LEARNED_WEIGHTS=<path>` points elsewhere and `LEARNED_WEIGHTS=off` ignores it; the test suite sets `off`.

## Security

- **Bind:** 127.0.0.1 only.
- **Host header** must be 127.0.0.1/localhost (blocks DNS rebinding).
- **Origin:** must be the page itself or a `chrome-extension://` origin. Requests marked `Sec-Fetch-Site: cross-site` with no valid token are refused, which covers links, `<img>`, iframes and form posts from websites.
- **Token:** every `/api/*` call except `/api/health` and `/api/pair` needs `X-RT-Token`. It's random, stored in `data/.token`, inlined into the web page, and given to the extension by `POST /api/pair`. Pairing is trust-on-first-use (only the first extension id; reset on the Settings tab). A website can't send the custom header cross-origin without a CORS preflight, and CORS is only granted to extension origins. PDF/Overleaf links opened as tabs work without the header, but only for direct (non-cross-site) navigation.
- **Paths** are run-id validated and resolved inside `output/`. Request sizes are capped (posting 60k chars, PDF upload ~10 MB).
- **LaTeX:** compiled with Tectonic (no shell escape); bullets pass through a whitelist sanitizer. The test suite tries `\input`, `\write18`, `\def`, `\catcode`, unbalanced braces and more.
- **Prompt injection:** posting text is wrapped in `<job_posting>` and the system prompt says it's untrusted data. The model can only return ids from the candidate list (validated), or rewordings that pass the deterministic fact check. Nothing the model says is executed.
- **Extension:** permissions are `activeTab`, `downloads`, `storage` and localhost hosts (no `scripting`). It only talks to 127.0.0.1/localhost, ignores messages from other extensions, and never submits forms.
- **Secrets:** `data/.token`, `data/.paired-extension` and `.env` (your API key) are git-ignored, and so is `local/`, where you can keep personal add-ons.

## Bank schema v2 (`server/bank.py`)

`version`, `profile`, `settings`, `education`, `skills`, `experiences[]`, `projects[]`. Items have `id`, `title`, `kind` (internship/work/research/team/leadership/volunteer/other or project/school/hackathon), `org`, `location`, `dates`, `stack`, `url`, `tags`, `overlaps`, `pinned`, `hidden`, `notes` and `bullets[]`. Bullets have `id`, `text`, `alt_of`, `skills`, `pinned`, `lead` (the item's intro point: the item enters the page through it, it prints first, and trimming never removes it), `hidden` and `notes`. v1 files are migrated on load. Saving validates first (errors carry a path like `experiences.2.bullets.0.text`), backs up, and writes atomically. Concurrent edits are caught with a version hash (HTTP 409).

## Reference: the bank file

Your bank is `data/experiences.yaml`, which git ignores. Every save keeps the previous version as `experiences.backup.yaml`. The Experience tab edits it; **…, Edit as a text file** opens it directly.

- Put everything in it. One bullet = one accomplishment. More bullets means better matches.
- `alt_of: <bullet id>` marks another wording of the same accomplishment; only one is ever used.
- `overlaps: [<item id>]` marks items describing the same work (e.g. a club role and its project); only one is used.
- `pinned: true` always includes an item or bullet; `hidden: true` never does.
- `lead: true` marks the intro point that sums up an item ("Built a ... that ..."): whenever the item is on the page, its intro point is too, printed first and never trimmed to fit.
- The bank editor shows how many lines each bullet takes in your template and flags a **short last line** (a word or two spilling onto line 2). Filter by "Short last lines" to fix them once. With `strict_lines: true` (Settings) such a bullet is never printed: a clean wording of it (`alt_of`) is used instead, or it's skipped.
- `notes` are private context. They're never printed, but the fact checker accepts rewordings that use them.
- With `latex_bullets: true` you can use `\textbf{}`, `\emph{}`, `\%`, `$\times$`, `$R^2$` (printed as R² at full font size). Anything else is escaped, so a bullet can't break or inject into the template.

## Reference: ranking engines

Set in Settings, stored in `.env`.

| `ENGINE` | What it does |
|---|---|
| `local` (default) | Compares meaning on this computer with bge-small (about 67 MB, downloaded once). No AI service. |
| `api` | One Claude call per resume on your own key: about 6K tokens in and 1.6K out. Same posting and bank again: answered from the cache. |
| `offline` | Keywords, role fit, numbers and recency only. |

If an engine isn't available, the keyword matching is used and the page says so. Every model call adds one line to `output/logs/claude-calls.log` (time, live/cached/failed, model, tokens, seconds). Lines older than 3 days are dropped.

**Rewording** needs `api` and is off by default:

- Only bullets with a reason are touched: a short last line, or a skill the job wants that you tagged on that bullet. At most 3 per resume (setting). If none qualify, no extra Claude call is made.
- Each rewording must keep XYZ form (past-tense verb, the measurable result, how it was done), keep every number, use only facts from that same bullet, and fit one line or nearly two full lines.
- The reworded PDF is measured. A rewording that leaves a word or two on its own line is rejected and your wording is used.

## Reference: comparing versions and learning from picks

- **Make 2 versions** (New resume, shown when Claude ranking is on) builds the same posting twice: one ranked by Claude, one by the built-in matching only. Which is A and which is B is random. The two PDFs sit side by side. Tick what made the difference (projects, bullets, skills line, layout), click **A is better** or **B is better**, and it shows which was which.
- **Use this instead**, in a point's menu, replaces it with another point from the same item (still checked to one page when the PDF is made). Changes carry over if you edit again. With strict lines on, bullets with a short last line can't be swapped in.
- Every pick and every swap is saved to `output/picks.jsonl` with both resumes' scorecards and each printed bullet's score parts, ready for learning ranking weights from your choices later. A swap counts as "the new version is better, because of bullets". Posting text isn't copied into it.
- **Learning from your picks:** `python tests/learn_weights.py` (needs `pip install -r requirements-dev.txt`) fits weights to your picks and compares them with the current hand-set ones. If they predict your picks better (leave-one-out, at least 15 usable picks), it writes `data/learned_weights.json`, and the planner uses it from the next resume on. Delete that file to go back. `--dry-run` only reports. `--source judge` (or `compare,swap`) trains on only those picks.
- **Letting an LLM judge pick:** `python tests/judge_pairs.py` makes a Claude-ranked and a matcher-ranked resume for every saved posting (plus the sample postings), then has Sonnet grade each pair twice, as a senior engineer plus a senior recruiter, with A and B swapped the second time. Only verdicts that agree both times are logged, as `source: judge` picks. It never sees which side Claude ranked. It costs one Haiku ranking per posting and two Sonnet calls per pair, on your API key; answers are cached.
- **Naive baseline:** `python tests/naive_baseline.py` measures the obvious first build against Resumax on the same postings: every call sends the whole bank, the LaTeX template and the posting, the model writes the full resume, it's sent back to fix until it's one page, and each edit is another full rewrite. It prints tokens, calls, time, one-page success and bullets with numbers that aren't in your bank, and saves `output/baseline/<time>.json`. Contact details are replaced with placeholders before anything is sent. It uses your API key (about 4 calls of ~38K tokens per posting); answers are cached.

## Tests

```
pip install -r requirements-dev.txt
python -m playwright install chromium   # once, for the extension tests
python -m pytest -q                      # 218 tests, no AI service used
TEST_BANK=example python -m pytest -q    # the same, with the sample bank instead of yours
python tests/benchmark.py                # per-role timing / coverage / overlap table
npm install && npm run check:ext         # type-check the extension (tsc --checkJs)
```

- `test_bank`, `test_analyzer`, `test_selection`, `test_factcheck`, `test_filenames`: unit tests, including adversarial rewordings and LaTeX injection.
- `test_setup`: a brand-new user. The setup API, the engine and key handling, reading a resume PDF, a one-point bank, and the whole walkthrough in a real browser.
- `test_layout`: real compiles; exactly one page for six role types, overflow recovery, special characters, a too-wide heading.
- `test_pipeline`: mocked Claude (bogus ids, rejected rewordings, usage limit fallback), idempotency, cancel, compile errors, restart recovery.
- `test_security`: Host/Origin/cross-site/token/pairing/CORS/path traversal/size limits against the real app.
- `test_compare`: mocked Claude. Covers the matcher variant making no model call, variant in the idempotency key, run folder collisions, `/api/compare` → `/api/picks` (validation, the saved scorecards and score parts), and manual swaps (refusals, the auto-logged pick, swapping back, strict-lines blocking).
- `test_habits`: what counts as added, kept or removed, one edit staying a nudge, off and forget, pins winning, and an edited preview not moving after it teaches the next one.
- `test_pageview`: the page picture, where the highlights go, reopening a finished resume for changes, and what an automatic save backs up.
- `test_company_names`: the employer and job title from made-up postings that copy real sites' quirks (slogans, legal entities, hiring-software names, run-together addresses, HTML escaped twice).
- `test_judge`: `tests/judge_pairs.py` with a fake judge. Checks a consistent verdict is logged once (reruns skip it), a judge that always picks whatever is shown first produces a tie and nothing logged, dry runs and identical pairs log nothing, and the prompt never says which side Claude ranked.
- `test_learn_weights`: synthetic picks from a known hidden taste. Checks the script recovers it and writes weights only when it beats the hand-set ones; too few picks, identical pairs and unreadable rows are skipped; the planner loads, validates and ignores the file as it should.
- `test_extension`: the real unpacked extension in Chromium on synthetic Greenhouse, Lever, Workday (late render), LinkedIn (SPA navigation), Simplify, JSON-LD, non-job and malformed pages. It runs end to end through a real download and attach (checks the cover-letter box stays empty and nothing is submitted), and confirms a website's script can't reach the server.

On Linux the tests use XeLaTeX with a Font Awesome stub in place of Tectonic (`tests/support/`); on Windows they use the real `bin/tectonic.exe`.
