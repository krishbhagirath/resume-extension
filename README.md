# Resumax

**List your experience once. Get the right one-page resume for every job.**

Resumax adds a **Tailor resume** button to job postings. Click it, and it picks the points from your own experience that fit the job, lays them out on exactly one page, and gives you a PDF. It never writes new claims about you: every line is something you typed.

It runs on your own computer. It's free, and it needs no account or AI service.

![A job posting with the Resumax panel open, showing the points it chose](docs/extension.png)

## What you get

- **A page that fits the job.** Resumax reads the posting, works out what matters most, and chooses your strongest matching points.
- **Exactly one page, every time.** It measures the real PDF and adjusts until the page is full but not over.
- **You decide.** Drag points into the order you want, swap them, reword them or take them out, before or after the PDF is made.
- **See why it fits.** The words the job asked for are highlighted on your page, and Resumax tells you what's missing.
- **Works where you apply.** LinkedIn, Greenhouse, Lever, Workday, Ashby, Indeed and most company career pages. On application forms it can attach the PDF for you. It never submits anything.
- **Private.** Your experience stays in a file on your computer.

## Set it up

You need **Windows 10 or 11**, **Chrome**, and [**Python 3.10 or newer**](https://www.python.org/downloads/) (tick "Add python.exe to PATH" while installing it).

1. **Download Resumax.** Get the zip from the [latest release](https://github.com/krishbhagirath/resume-extension/releases/latest) and unzip it somewhere you'll keep it, such as Documents.
2. **Double-click `setup.bat`.** It installs everything into that folder, which takes a few minutes, then opens Resumax in your browser. If Windows says it protected your PC, click **More info**, then **Run anyway**.
3. **Follow the steps on screen.** Drop in your current resume as a PDF and Resumax fills in most of it for you. You check it, then connect Chrome.

![Setup: your details on the left, and a resume page filling in on the right](docs/setup.png)

That's it. Open a job posting and click **Tailor resume**.

Want to look around first? Choose **Just look around** on the first screen to try it with a made-up person.

<details><summary>Mac and Linux</summary>

Install [Tectonic](https://tectonic-typesetting.github.io/install.html), then run `./start.sh`. This path has had much less testing than Windows, so please open an issue if something breaks.
</details>

## Getting good resumes out of it

- **Add everything.** Resumax can only choose from what you give it. Small projects, clubs and part-time jobs all count.
- **Say what changed.** "Cut page load time by 40% by moving images to a CDN" beats "Worked on performance". Resumax points out the ones that still need a number.
- **Keep points short.** One line each is ideal. The editor shows how many lines a point takes on the page.
- **Fix its picks and it learns.** Add or remove an experience or project in a preview, and Resumax leans that way next time. See or undo what it learned in **Settings**.
- **Two ways to say the same thing?** Add both, and mark one as "another wording of" the other. Only one is ever used.

![A finished resume in Resumax](docs/resume.png)

## Better matching with Claude (optional)

By default, a small model on your computer compares your points with the posting. If you'd like Claude to make the final ranking, open **Settings** and paste your own [Claude API key](https://platform.claude.com/settings/keys).

- **What's sent:** the posting, and your 40 closest-matching points. Your name and contact details aren't.
- **What comes back:** an order for those points. Claude can't add or change text.
- **What it costs:** about $0.0014 per resume at current prices with the default model (Claude Haiku 5.5), so roughly 700 resumes for a dollar.

There's also an optional setting for light rewording, which is off to begin with. Each change has to keep your numbers and add no new facts, or your own wording is used.

## Questions

**The button doesn't show up.** Click the Resumax icon in Chrome's toolbar and choose **Tailor resume to this page**. If the page was open before you installed or updated Resumax, reload it.

**It says Resumax isn't running.** Double-click `start.bat`. To have it start with your computer, run `autostart-on.bat`.

**It can't find the posting.** Select the job description on the page and click the button again, or paste it into the box.

**How do I update?** Download the new version, copy it over your folder, and double-click `update.bat`. Then click the reload arrow on Resumax at `chrome://extensions`. Your experience and settings are kept.

**How do I back up or move my experience?** In Resumax, go to **Experience**, open the **…** menu, and choose **Download a backup**.

**How do I remove it?** Run `autostart-off.bat`, remove Resumax at `chrome://extensions`, and delete the folder.

**Is my data safe from the websites I visit?** Resumax only listens on your own computer, and every request needs a secret that only its own page and your extension have. Details are in [ARCHITECTURE.md](ARCHITECTURE.md#security).

## For developers

Resumax is a Chrome extension (Manifest V3) and a local FastAPI server. [ARCHITECTURE.md](ARCHITECTURE.md) explains how a posting becomes a page, the security model, the data format, and how to run the tests. Issues and pull requests are welcome.

## License

[MIT](LICENSE). The resume layout is based on [Jake Gutierrez's template](https://github.com/jakegut/resume), also MIT. The app's typeface is [Instrument Sans](https://github.com/Instrument/instrument-sans), under the [SIL Open Font License](ui/fonts/OFL.txt).
