"""Names said aloud (app/voice/names.py) and what Alex does with them, and
the grounding check's rules for what it may say before it has read
anything (4 Nov 2026).

Made-up names only. Speech-to-text writes a name as it sounds: "Hamza Naim"
for "Hamza Naeem", "Shahryr" for "Shaharyar". A name that fits one person
clearly is taken; several, or a loose fit, are asked about; a misheard
first name alone is always asked about."""

import pytest
import test_voice
from test_voice import ALI, MANAGER, YEAR, Scripted, converse_with

from app.agents.voice_providers import TextDelta, ToolCall
from app.voice import actions, names
from app.voice.grounding import Grounds, announces, sentences

# The voice tests' fixtures: their settings and fresh limits apply here too.
voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
line = test_voice.line


@pytest.fixture
def api(client, dev_sign_in):
    return client


PEOPLE = [
    ("R1", "Hamza Naeem"),
    ("R2", "Hamza Iqbal"),
    ("R3", "Shaharyar Khan"),
    ("R4", "Ali Raza"),
    ("R5", "Ali Raza"),
    ("R6", "Khalid Mehmood"),
    ("R7", "Hassan Ali"),
    ("R8", "Hussain Ali"),
    ("R9", "Muhammad Abdul Rehman Siddiqui"),
    ("R10", "زینب حسین"),
]


def find(said: str, people=PEOPLE, **kwargs) -> names.Match:
    return names.find(said, people, **kwargs)


# ---- the same name, spelled as heard ----------------------------------------------------


@pytest.mark.parametrize(
    ("heard", "written"),
    [
        ("naim", "naeem"),
        ("shahryr", "shaharyar"),
        ("sidiqi", "siddiqui"),
        ("choudhary", "chaudhry"),
        ("mohammed", "muhammad"),
        ("kureshi", "qureshi"),
        ("mahvish", "mehwish"),
        ("aisha", "ayesha"),
        ("shazad", "shahzad"),
        ("tarik", "tariq"),
        ("hamzah", "hamza"),
    ],
)
def test_spellings_that_sound_the_same_fit(heard, written):
    assert names.word_score(heard, written) >= names.CLOSE


@pytest.mark.parametrize(
    ("heard", "written"),
    [("ali", "alia"), ("sana", "sara"), ("zain", "zainab"), ("naeem", "nadeem"), ("asad", "saad")],
)
def test_other_names_do_not_fit_closely(heard, written):
    assert names.word_score(heard, written) < names.CLOSE


# ---- one person: taken -------------------------------------------------------------------


def test_the_name_as_written_is_taken():
    assert find("Hamza Iqbal") == names.Match("exact", "R2")
    assert find("Khalid") == names.Match("exact", "R6")


def test_a_misheard_surname_is_matched_to_the_one_person_it_sounds_like():
    # The reported failure: "Hamza Naeem" heard as "Hamza Naim".
    assert find("Hamza Naim") == names.Match("close", "R1")
    assert find("Shahryr Khan") == names.Match("close", "R3")
    assert find("Muhammad Abdul Rehman Sidiqi") == names.Match("close", "R9")


def test_the_words_may_come_in_another_order():
    assert find("Naim Hamza") == names.Match("close", "R1")


def test_politeness_around_a_name_is_not_part_of_it():
    assert find("Khalid sahab").ref == "R6"
    assert find("Mr. Hamza Iqbal").ref == "R2"
    assert find("Hamza Iqbal's").ref == "R2"


def test_a_word_inside_another_word_is_not_the_name():
    # "Ali" is in "Khalid", but is not Khalid.
    found = find("Ali")
    assert "R6" not in found.candidates and found.ref != "R6"


# ---- several, or loosely: asked ----------------------------------------------------------


def test_a_misheard_first_name_alone_is_asked_about_never_taken():
    found = find("Shahryr")
    assert found.kind == "choose" and found.candidates == ["R3"]


def test_two_people_who_fit_alike_are_both_offered():
    found = find("Hasan Ali")  # Hassan or Hussain: the sounds cannot tell
    assert found.kind == "choose" and set(found.candidates) == {"R7", "R8"}


def test_the_same_name_twice_is_asked_about():
    found = find("Ali Raza")
    assert found.kind == "choose" and set(found.candidates) == {"R4", "R5"}


def test_who_is_near_the_speaker_comes_first_but_is_not_chosen():
    found = find("Hamza", near=["R2"])
    assert found.kind == "choose" and found.candidates[0] == "R2"


def test_a_label_said_back_picks_that_person():
    labels = {"R4": "Ali Raza (Finance)", "R5": "Ali Raza (JazzCash, reports to you)"}
    assert find("Ali Raza (JazzCash, reports to you)", labels=labels).ref == "R5"
    assert find("Ali Raza (Finance)", labels=labels).ref == "R4"


def test_a_typed_start_of_a_name_is_offered_not_taken():
    assert find("Shah") == names.Match("choose", candidates=["R3"])


def test_many_people_with_one_name_say_how_many_more():
    many = [(f"M{i}", f"Muhammad {s}") for i, s in enumerate("ABCDEFG")]
    found = find("Muhammad", many)
    assert found.kind == "choose" and len(found.candidates) == 5 and found.more == 2


# ---- nobody, or somebody else: never taken -----------------------------------------------


def test_a_surname_that_is_another_name_is_not_taken():
    # Only Hamza Nadeem: "Hamza Naeem" is someone else, however close.
    found = find("Hamza Naeem", [("N1", "Hamza Nadeem"), ("N2", "Sara Khan")])
    assert found.kind in ("choose", "none") and found.ref is None


def test_a_name_that_fits_nobody_is_not_found():
    assert find("Bilal Ahmed").kind == "none"
    assert find("Zainab").kind == "none"  # Urdu script is not compared
    assert find("Zainab", [("Z1", "Zain Abbas")]).kind == "none"
    assert find("").kind == "none" and find("sahab").kind == "none"


# ---- in Alex's actions -----------------------------------------------------------------


def test_a_misheard_name_reads_the_person_and_says_whom(api, policy, actor_for, line):
    ctx = actions.Context(policy, actor_for(MANAGER), YEAR)
    outcome = actions.run("person_progress", ctx, {"person": "Ali Rezza"})
    assert outcome.data["person"] == "Ali Raza"
    assert outcome.data["names_matched"] == [{"you_heard": "Ali Rezza", "portal_name": "Ali Raza"}]


def test_a_misheard_name_is_asked_about_before_pay_is_read(api, policy, actor_for):
    ctx = actions.Context(policy, actor_for(MANAGER), YEAR)
    outcome = actions.run("pay_records", ctx, {"person": "Ali Rezza"})
    assert outcome.data["result"] == "ambiguous"
    assert outcome.data["candidates"] == ["Ali Raza (JazzCash, reports to you)"]


def test_the_people_offered_say_what_tells_them_apart(api, policy, actor_for):
    ctx = actions.Context(policy, actor_for(MANAGER), YEAR)
    outcome = actions.run("find_person", ctx, {"person": "Ayesha"})
    assert outcome.data["result"] == "ambiguous" and "ask" in outcome.data
    assert outcome.data["candidates"] == [
        "Ayesha Rahman (Office of the Group CEO)",
        "Ayesha Noor (Jazz Mobile (Consumer))",
    ]
    again = actions.run("find_person", ctx, {"person": outcome.data["candidates"][1]})
    assert again.data.get("person") == "Ayesha Noor"


def test_a_candidate_said_back_reads_that_person(api, policy, actor_for, line):
    ctx = actions.Context(policy, actor_for(MANAGER), YEAR)
    asked = actions.run("pay_records", ctx, {"person": "Ali Rezza"})
    again = actions.run("person_progress", ctx, {"person": asked.data["candidates"][0]})
    assert again.data["person"] == "Ali Raza" and "names_matched" not in again.data


def test_nobody_by_that_name_asks_for_the_name_again(api, policy, actor_for):
    ctx = actions.Context(policy, actor_for(MANAGER), YEAR)
    outcome = actions.run("person_progress", ctx, {"person": "Bilal Ahmed Khan"})
    assert outcome.data["result"] == "not_found" and "ask" in outcome.data


# ---- what may be said before anything is read --------------------------------------------


def test_saying_what_it_is_about_to_do_may_repeat_the_persons_words(session):
    # 4 Nov 2026: these were refused, the repair said them again, and the
    # turn ended before anything was read.
    grounds = Grounds(session)
    grounds.heard("What was Ali Raza's actual for March?")
    assert grounds.problem("I'll look up Ali Raza's March actual.") is None
    assert grounds.problem("Preparing the feedback card for Ali Raza now.") is None


def test_an_announcement_that_asserts_something_is_still_checked(session):
    grounds = Grounds(session)
    grounds.heard("Is my KPI at 90%?")
    assert not announces("I'll check: yes, it's at 90%.")
    assert grounds.problem("I'll check: yes, it's at 90%.") is not None
    assert grounds.problem("Let me check, your KPI is at 90%.") is not None


def test_a_number_still_arriving_is_not_cut_at_its_point():
    # "75.0%" streamed as "75." and "0%": "0% of target" failed the check.
    assert sentences("It is at 75.") == ([], "It is at 75.")
    assert sentences("It is at 75.0% of target. Next") == (["It is at 75.0% of target."], " Next")
    assert sentences("Done.") == (["Done."], "")


def test_how_many_items_a_list_held_may_be_said(session):
    grounds = Grounds(session)
    grounds.read('{"people": [' + ",".join(f'{{"person": "P{i}"}}' for i in range(14)) + "]}")
    assert grounds.problem("There are 14 people in your team.") is None
    assert grounds.problem("There are 15 people in your team.") is not None


def test_a_state_read_from_a_field_name_may_be_said(session):
    grounds = Grounds(session)
    grounds.read('{"scorecard": "JazzCash 2027", "is_locked": true}')
    assert grounds.problem("The JazzCash scorecard is locked.") is None


def test_what_follows_a_goals_name_is_not_another_goal(session):
    grounds = Grounds(session)
    grounds.read('{"kpis": [{"kpi": "Onboard merchants in Lahore", "weight": "20%"}]}')
    said = 'You have one active goal for 2027: "Onboard merchants in Lahore", weighted 20%.'
    grounds.add("2027")
    assert grounds.problem(said) is None
    assert grounds.problem("Your goals are Onboard merchants in Lahore and Grow Karachi.")
    quoted = 'Waiting for you is one KPI: "Onboard merchants in Lahore" from Ali Raza.'
    grounds.read('{"person": "Ali Raza"}')
    assert grounds.problem(quoted) is None
    assert grounds.problem('Your KPIs are "Onboard merchants in Lahore" and "Grow Karachi".')


def test_a_target_after_a_colon_is_not_the_target(session):
    # "of target: 300" was taken as "the target is 300" (4 Nov 2026, K-01).
    grounds = Grounds(session)
    grounds.read(
        '{"kpis": [{"kpi": "Onboard merchants in Lahore", "target": "400 merchants", '
        '"latest_actual": "300 merchants", "progress_percent_of_target": "75.0%"}]}'
    )
    assert grounds.problem("You're at 75.0% of target: 300 merchants against 400.") is None
    assert grounds.problem("The target on your Lahore KPI is 400 merchants.") is None
    assert grounds.problem("The target is 300 merchants.") is not None


def test_a_rules_figures_may_be_said_as_the_rule_says_them(session):
    grounds = Grounds(session)
    grounds.read('{"kpis": [{"kpi": "Onboard merchants in Lahore", "weight": "20%"}]}')
    grounds.read('{"rule": "Each KPI carries between 5% and 40% of a person\'s weight."}')
    assert grounds.problem("Each KPI carries between 5% and 40% of your weight.") is None
    assert grounds.problem("Onboard merchants in Lahore has a weight of 40%.") is not None


def test_saying_it_cannot_may_name_whom_it_was_asked_about(session):
    grounds = Grounds(session)
    grounds.heard("Read me Ali Raza's check-in transcript")
    assert grounds.problem("I can't read Ali Raza's check-in transcript.") is None
    assert grounds.problem("I can't, but Ali Raza is at 90%.") is not None


# ---- a sentence refused before an action: the action still runs --------------------------


def test_a_refused_sentence_before_an_action_does_not_stop_the_action(
    api, monkeypatch, policy, actor_for, line
):
    model = Scripted(
        [
            [TextDelta("You are at 99% already. "), ToolCall("t1", "my_kpis", {})],
            [TextDelta("Onboard merchants in Lahore is at 75.0% of target.")],
        ]
    )
    result = converse_with(monkeypatch, policy, actor_for(ALI), model, "How am I doing?")
    assert result.result == "answered" and result.actions == ["my_kpis"]
    assert result.text == "Onboard merchants in Lahore is at 75.0% of target."
    # The model is not shown the words it was not let say.
    assert "99%" not in str(model.seen[-1])
