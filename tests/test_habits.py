"""Learning which experiences and projects you like from the changes you make to previews (server/habits.py)."""
import json

import pytest

import habits
import tailor
from conftest import JDS, needs_tex
from test_compare import bigger_bank, client, fake, picks_rows  # noqa: F401  (fixtures + helpers)
from test_drafts import items, plan
from test_pipeline import wait


def row(before, after, changes, posting="p1", ts="2026-01-01T10:00:00", source="edit", **extra):
    side = lambda ids: {"items": {"experiences": list(ids), "projects": []}}
    return {"ts": ts, "source": source, "winner": "b", "posting_hash": posting, "a": side(before), "b": side(after),
            "changes": changes, **extra}


def write(out, *rows):
    out.mkdir(parents=True, exist_ok=True)
    (out / "picks.jsonl").write_text("\n".join(r if isinstance(r, str) else json.dumps(r) for r in rows), encoding="utf-8")
    habits._cache.clear()


def swap(out, in_, chosen="you"):
    return {"kind": "item", "action": "replace", "out": out, "in": in_, "chosen": chosen}


def test_counts_what_you_did(tmp_path):
    write(tmp_path,
          row("ab", "bc", [swap("a", "c")]),
          row("ab", "bd", [swap("a", "d", "auto")], "p2"),                 # you didn't choose d
          row("abx", "ab", [{"kind": "order", "action": "items"}], "p3"),  # x fell off to make room: not your doing
          row("ab", "z", [], "p4", source="judge"), "not json", row("ab", "b", None, "p5") | {"a": None})
    c = habits.counts(tmp_path)
    assert c["a"] == {"added": 0, "kept": 1, "removed": 2} and c["b"]["kept"] == 3
    assert c["c"] == {"added": 1, "kept": 0, "removed": 0} and not {"d", "x", "z"} & set(c)


def test_one_posting_counts_once(tmp_path):
    write(tmp_path, row("ab", "b", [{"kind": "item", "out": "a", "in": None}], ts="2026-01-01T10:00:00"),
          row("b", "ab", [{"kind": "item", "out": None, "in": "a", "chosen": "you"}], ts="2026-01-01T10:05:00"))
    assert habits.counts(tmp_path)["a"] == {"added": 0, "kept": 1, "removed": 0}      # you changed your mind


def test_older_one_off_replacements_count(tmp_path):
    r = row("ab", "bc", None, source="swap", swap=swap("a", "c"))
    write(tmp_path, r)
    assert habits.counts(tmp_path)["a"]["removed"] == 1 and habits.counts(tmp_path)["c"]["added"] == 1


def test_one_edit_is_a_nudge_and_many_add_up():
    pull = lambda n: habits.pull({"added": 0, "kept": 0, "removed": n})
    assert pull(1) == -0.25 and 0.6 < habits.factor(pull(1)) < 0.7
    assert habits.factor(pull(500)) > 0.2 - 0.01                    # never ruled out
    assert habits.factor(-pull(500)) < 5 and habits.factor(0) == 1


def test_off_and_forget(tmp_path):
    write(tmp_path, row("ab", "bc", [swap("a", "c")]))
    assert set(habits.pulls(tmp_path)) == {"a", "b", "c"}
    habits.update(tmp_path, on=False)
    assert habits.pulls(tmp_path) == {} and habits.counts(tmp_path)
    habits.update(tmp_path, on=True, forget="a")
    assert set(habits.pulls(tmp_path)) == {"b", "c"}
    habits.update(tmp_path, forget="*")
    assert habits.pulls(tmp_path) == {}
    with (tmp_path / "picks.jsonl").open("a", encoding="utf-8") as f:      # later edits count again
        f.write("\n" + json.dumps(row("ab", "b", [{"kind": "item", "out": "a", "in": None}], "p9", "2099-01-01T00:00:00")))
    assert habits.pulls(tmp_path)["a"] < 0
    (tmp_path / "learning.json").write_text("broken", encoding="utf-8")
    assert habits.state(tmp_path) == {"on": True, "forget": {}}


def test_planning_leans_your_way_but_the_job_still_decides(small_bank):
    small_bank["settings"]["max_experiences"] = 1
    pick = lambda jd, learned=None: [i for i, ids in tailor.prepare(small_bank, JDS[jd], force=True, learned=learned)
                                     .sel.chosen.items() if ids and i in ("acme", "lab")]
    assert pick("backend") == ["acme"]
    assert pick("backend", {"acme": -0.9, "lab": 0.9}) == ["lab"]
    assert pick("backend", {"acme": -0.25}) == ["acme"]             # one edit doesn't beat a clear match
    effect = tailor.prepare(small_bank, JDS["backend"], force=True, learned={"acme": -0.9, "lab": 0.9}).stats["learned"]
    assert effect["in"] == ["lab"] and effect["out"] == ["acme"]
    small_bank["experiences"][0]["pinned"] = True                   # a pin in your bank always wins
    assert pick("backend", {"acme": -0.9, "lab": 0.9}) == ["acme"]


@needs_tex
def test_edits_teach_the_next_resume_not_this_one(client, small_bank):
    bigger_bank(client, small_bank)
    d = plan(client)
    assert d["learned"] == {}                                       # nothing to go on yet
    out = items(d, "experiences")[0]
    r = client.post(f"/api/drafts/{d['id']}/edit", json={"items": [{"out": out, "in": None}]})
    assert r.status_code == 200, r.text
    before = r.json()["preview"]
    job = client.post(f"/api/drafts/{d['id']}/build").json()
    j = wait(client.mod.store, job["id"])
    assert j.state == "completed", j.error
    assert len(picks_rows(client.out)) == 1

    got = client.get("/api/learning").json()
    row_ = next(i for i in got["items"] if i["id"] == out)
    assert got["on"] and row_["removed"] == 1 and row_["pull"] < 0 and row_["title"]
    # the preview you already have doesn't move when you edit it again, and reopening the posting returns it
    ids = [b["id"] for s in ("experiences", "projects") for it in before[s] for b in it["bullets"]]
    again = client.post(f"/api/drafts/{d['id']}/edit", json={"bullet_order": {items({"preview": before}, "experiences")[0]: []}}).json()
    assert [b["id"] for s in ("experiences", "projects") for it in again["preview"][s] for b in it["bullets"]] == ids
    assert plan(client)["id"] == d["id"]
    # a different posting starts from what you taught it
    d2 = plan(client, jd=JDS["fullstack"])
    saved = json.loads((client.out / "drafts" / f"{d2['id']}.json").read_text(encoding="utf-8"))
    assert saved["learned"][out] == row_["pull"]


def test_learning_api(client, small_bank):
    write(client.out, row(["acme", "gone"], ["gone"], [{"kind": "item", "out": "acme", "in": None}]))
    assert [i["id"] for i in client.get("/api/learning").json()["items"]] == ["acme"]     # deleted items aren't shown
    assert client.post("/api/learning", json={"on": False}).json()["on"] is False
    assert client.post("/api/learning", json={"forget": "nope"}).status_code == 400
    assert client.post("/api/learning", json={"forget": "acme", "on": True}).json() == {"on": True, "items": []}
    assert client.post("/api/learning", json={"on": False}, headers={"X-RT-Token": "wrong"}).status_code == 401
