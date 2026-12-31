"""What the web page shows about a finished resume: its picture, the marked words, and going back to edit it."""
import bank as bankmod
import lexicon
from conftest import needs_tex
from test_compare import client  # noqa: F401  (fixture)
from test_drafts import plan
from test_pipeline import fake, wait  # noqa: F401  (fixture + helper)


def build(c, draft):
    j = c.post(f"/api/drafts/{draft['id']}/build", json={}).json()
    j = j.get("job", j)
    return wait(c.mod.store, j["id"]).result["run_id"]


def test_skill_spans_point_at_the_words():
    text = "Built a Python service on PostgreSQL"
    assert {text[s:e] for _, s, e in lexicon.skill_spans(text)} >= {"Python", "PostgreSQL"}


def test_preview_marks_and_bold(client):
    """The preview shows clean text with the asked-for words marked; the edit box keeps **bold**."""
    d = plan(client)
    assert 0 < d["asks"]["shown"] <= d["asks"]["total"]
    points = [b for s in ("experiences", "projects") for i in d["preview"][s] for b in i["bullets"]]
    assert any(b["marks"] for b in points)
    for b in points:
        assert "**" not in b["text"] and all(0 <= s < e <= len(b["text"]) for s, e in b["marks"])
    r = client.post(f"/api/drafts/{d['id']}/edit", json={"texts": {points[0]["id"]: "Wrote **Python** tests"}})
    assert r.status_code == 200, r.text
    now = next(b for s in ("experiences", "projects") for i in r.json()["preview"][s] for b in i["bullets"] if b["id"] == points[0]["id"])
    assert (now["text"], now["raw"]) == ("Wrote Python tests", "Wrote **Python** tests")


@needs_tex
def test_picture_marks_and_editing_again(client):
    d = plan(client)
    run = build(client, d)
    pic = client.get(f"/api/page/{run}?w=440")
    assert pic.status_code == 200 and pic.content.startswith(b"\x89PNG")
    assert client.get("/api/page/..%2F..%2Fdata?w=440").status_code in (400, 404)
    v = client.get(f"/api/run/{run}/view").json()
    assert v["total"] == len(v["shown"]) + len(v["left_off"]) + len(v["missing"])
    assert v["marks"] and all(0 <= m["x"] <= 1 and 0 <= m["y"] <= 1 for m in v["marks"])
    assert {m["skill"] for m in v["marks"]} <= {s["skill"] for s in v["shown"]}
    # the preview it came from opens again; without one, a new preview is made from the resume itself
    assert client.post(f"/api/run/{run}/draft").json()["draft"]["id"] == d["id"]
    (client.out / "drafts" / f"{d['id']}.json").unlink()
    again = client.post(f"/api/run/{run}/draft").json()
    if "job" in again:
        res = wait(client.mod.store, again["job"]["id"]).result
        again = {"draft": client.get(f"/api/drafts/{res['draft_id']}").json()}
    points = lambda x: {b["id"] for s in ("experiences", "projects") for i in x["preview"][s] for b in i["bullets"]}
    assert points(again["draft"]) == points(d)


def test_shared_motion_file_is_served(client):
    r = client.get("/motion.js")
    assert r.status_code == 200 and "function sortable" in r.text


def test_autosave_keeps_the_copy_from_before_you_started(tmp_path, small_bank):
    path, copy = tmp_path / "experiences.yaml", tmp_path / "experiences.backup.yaml"
    title = lambda p: bankmod.load_dict(p)["experiences"][0]["title"]
    bankmod.save(path, small_bank)
    for t in ("One", "Two", "Three"):
        small_bank["experiences"][0]["title"] = t
        bankmod.save(path, small_bank, autosave=True)
    assert title(path) == "Three" and title(copy) == "Software Intern"
    small_bank["experiences"][0]["title"] = "Four"
    bankmod.save(path, small_bank)                       # a deliberate save backs up what was there
    assert title(copy) == "Three"
