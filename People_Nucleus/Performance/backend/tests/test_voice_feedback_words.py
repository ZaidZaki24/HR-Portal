"""Alex reads feedback's words (A-154): exactly what the speaker's
Feedback screens show them, only when they ask for the words, quoted as the
writer's. A peer who hid their name stays hidden, even when asked by name;
upward feedback only as the combined view, once enough have answered.

People: P011 Fatima Zaidi manages P012 Ali Raza; P013 Hamza Iqbal is Ali's
peer; Zainab is outside Ali's line."""

import json
from typing import Any

import test_voice
from test_voice import ALI, HAMZA, MANAGER, PERF, ZAINAB, as_
from test_voice_capabilities import NOW_YEAR

from app.agents import stand_in_voice
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
line = test_voice.line

FROM_FATIMA = "Your merchant visit plan for Lahore was clear and well organised this month."
FROM_HAMZA = "The merchant list you shared on Monday saved our team two days of calls."


def run(policy, actor_for, person: str, args: dict[str, Any] | None = None):
    ctx = actions.Context(policy, actor_for(person), NOW_YEAR)
    return actions.run("feedback_words", ctx, args or {})


def give(api, giver: str, kind: str, text: str, **extra) -> None:
    given = api.post(
        f"{PERF}/feedback",
        json={"kind": kind, "about": ALI, "text": text, **extra},
        headers=as_(giver),
    )
    assert given.status_code == 201, given.json()


def screen_words(api, person: str, about: str) -> set[str]:
    shown = api.get(
        f"{PERF}/feedback", params={"about": about, "plan_year": NOW_YEAR}, headers=as_(person)
    )
    return {item["text"] for item in shown.json()["items"]}


def test_she_reads_the_words_the_screen_shows_quoted_as_the_writers(api, policy, actor_for):
    give(api, MANAGER, "manager", FROM_FATIMA)
    found = run(policy, actor_for, ALI)
    (item,) = found.data["feedback"]
    assert (item["from"], item["kind"], item["words"]) == (
        "Fatima Zaidi",
        "manager feedback",
        FROM_FATIMA,
    )
    assert "never judge" in found.data["how_to_say_it"]
    assert found.ui == actions.Ui("open", "/feedback")
    # The facts answer still carries no words: they come only when asked for.
    facts = actions.run("my_feedback", actions.Context(policy, actor_for(ALI), NOW_YEAR), {})
    assert FROM_FATIMA not in json.dumps(facts.data)


def test_a_hidden_name_stays_hidden_even_when_asked_by_name(api, policy, actor_for):
    give(api, HAMZA, "peer", FROM_HAMZA, show_name=False)
    (item,) = run(policy, actor_for, ALI).data["feedback"]
    assert item["from"] == "name hidden" and item["words"] == FROM_HAMZA
    assert "Hamza" not in json.dumps(run(policy, actor_for, ALI).data)
    asked = run(policy, actor_for, ALI, {"from": "Hamza Iqbal"}).data
    assert asked["count"] == 0 and asked["feedback"] == []


def test_each_person_hears_exactly_what_their_screen_shows(api, policy, actor_for):
    give(api, MANAGER, "manager", FROM_FATIMA)
    give(api, HAMZA, "peer", FROM_HAMZA, show_name=True)
    for person in (ALI, MANAGER, HAMZA, ZAINAB):
        about = {} if person == ALI else {"about": "Ali Raza"}
        heard = {item["words"] for item in run(policy, actor_for, person, about).data["feedback"]}
        assert heard == screen_words(api, person, ALI), person
    by_name = run(policy, actor_for, ALI, {"from": "Hamza"}).data["feedback"]
    assert [item["words"] for item in by_name] == [FROM_HAMZA]


def test_upward_words_only_in_the_combined_view_once_enough_answered(api, policy, actor_for):
    combined = run(policy, actor_for, MANAGER, {"kind": "upward feedback"}).data
    assert combined["upward_combined"]["words"] == "Not shown until enough people have answered."
    assert "feedback" not in combined


def test_the_stand_in_reads_words_only_when_asked(api, line):
    choose = stand_in_voice.choose
    assert choose("Read me my latest feedback") == ("feedback_words", {})
    assert choose("What did Fatima Zaidi write?") == ("feedback_words", {"from": "Fatima Zaidi"})
    assert choose("What does my upward feedback say?") == (
        "feedback_words",
        {"kind": "upward feedback"},
    )
    assert choose("Give feedback to Ali Raza")[0] == "draft_feedback"
    give(api, MANAGER, "manager", FROM_FATIMA)
    spoken = api.post(
        "/api/v1/voice/turn",
        json={
            "messages": [{"role": "user", "content": "Read me my latest feedback"}],
            "plan_year": NOW_YEAR,
        },  # feedback is given this year
        headers=as_(ALI),
    )
    assert spoken.status_code == 200, spoken.json()
    answer = spoken.json()
    assert answer["reply"].startswith("Fatima Zaidi wrote on ")
    assert answer["reply"].endswith(FROM_FATIMA)
