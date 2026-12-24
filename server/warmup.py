"""Makes one test resume (from your bank, or the sample one before you have a bank). setup.bat runs this so
Tectonic downloads its LaTeX packages once and the matching model is ready. Uses no AI service."""
import os
import sys
import warnings
from pathlib import Path

os.environ["ENGINE"] = "offline"
# the model download prints warnings that look like errors but don't matter here
os.environ.update(HF_HUB_DISABLE_SYMLINKS_WARNING="1", HF_HUB_DISABLE_PROGRESS_BARS="1", HF_HUB_VERBOSITY="error")
warnings.filterwarnings("ignore")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import bank as bankmod  # noqa: E402
import tailor  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
JD = """Software Engineering Intern
Requirements:
- Experience with Python and one of Java, C++ or TypeScript
- Familiarity with REST APIs, SQL databases and Git
- Writing unit tests and debugging
Nice to have: React, Docker, cloud (AWS or GCP)
Responsibilities: build and test features with your team, review code, write documentation."""

mine = ROOT / "data" / "experiences.yaml"
bank = bankmod.load_dict(mine if mine.exists() else ROOT / "data" / "example-bank.yaml")
print("Making a test resume (the first one takes a minute while LaTeX packages download)...")
res = tailor.run(bank, JD, title="Software Engineering Intern", company="Test", force=True)
out = ROOT / "output" / "_setup_test" / "test.pdf"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_bytes(res.pdf)
print(f"Test resume OK: {out}  ({res.measure.get('pages')} page, {res.stats['compiles']} compile(s))")

print("Getting the matching model ready (about 67 MB, once)...")
try:
    import semantic
    semantic._load_model()
    print("Matching model OK.")
except Exception as e:  # keyword matching still works without it
    print(f"Skipped: {e}. Resumax uses keyword matching until it can download.")
