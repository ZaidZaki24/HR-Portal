"""The owner's rule for Alex (A-188, 28 Oct 2026): an employee's email
address, phone number and address never go to the voice agent or the model.
Fields with those names are dropped from every action's result, and email
addresses and phone numbers are masked in any text the model reads, in the
person's own words, and in every spoken sentence."""

import pytest
import test_voice
from test_voice import YEAR, turn

from app.voice import actions, brain, privacy

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api


@pytest.mark.parametrize(
    ("text", "shown"),
    [
        ("Write to ali.raza@jazz.com.pk today", "Write to [email withheld] today"),
        ("Call 0300-1234567 or +92 300 1234567", "Call [phone withheld] or [phone withheld]"),
        ("Office (021) 111-222-333", "Office [phone withheld]"),
        ("Revenue 2,400,000 by 2026-02-02", "Revenue 2,400,000 by 2026-02-02"),
        ("Target 95% of 1,000 merchants", "Target 95% of 1,000 merchants"),
        ("Case ER-2027-4, PKR 240,000", "Case ER-2027-4, PKR 240,000"),
        ("Year 2027, version 12", "Year 2027, version 12"),
    ],
)
def test_contact_details_are_masked_and_figures_are_not(text, shown):
    assert privacy.mask(text) == shown


def test_contact_fields_are_dropped_wherever_they_are():
    data = {
        "name": "Ali Raza",
        "work_email": "a@b.co",
        "Phone": "0300 1234567",
        "home_address": "House 1",
        "mobileNumber": "03001234567",
        "e-mail": "x@y.z",
        "people": [{"name": "Zain", "email": "z@x.pk", "note": "ring 0321-7654321"}],
        "salary": 24_000_000,
    }
    assert privacy.scrub(data) == {
        "name": "Ali Raza",
        "people": [{"name": "Zain", "note": "ring [phone withheld]"}],
        "salary": 24_000_000,
    }


def test_every_actions_result_is_scrubbed(policy, actor_for, monkeypatch):
    def leaky(ctx, args):
        return actions.Outcome({"email": "ali@jazz.com", "said": "mail ali@jazz.com"}, ["x"])

    monkeypatch.setitem(actions.ACTIONS, "my_kpis", actions.ActionSpec("my_kpis", 1, "test", leaky))
    outcome = actions.run("my_kpis", actions.Context(policy, actor_for("P012"), YEAR), {})
    assert outcome.data == {"said": "mail [email withheld]"}


def test_the_persons_own_words_are_masked_before_the_model(monkeypatch):
    shown = brain.history_to_messages(
        [{"role": "user", "content": "My number is 0300 1234567, email me at a@b.pk"}]
    )
    assert shown == [
        {"role": "user", "content": "My number is [phone withheld], email me at [email withheld]"}
    ]


def _leaky_rule(monkeypatch):
    def rule(ctx, args):
        return actions.Outcome(
            {"topic": "weights", "rule": "Ask Ali at ali.raza@jazz.com.pk or 0300 1234567."},
            ["The portal's rules"],
        )

    monkeypatch.setitem(
        actions.ACTIONS, "explain_rule", actions.ActionSpec("explain_rule", 1, "test", rule)
    )


def test_nothing_spoken_holds_an_email_or_a_phone(api, monkeypatch, voice_settings, fresh_limits):
    _leaky_rule(monkeypatch)
    reply = turn(api, "P012", "Explain the weights rule")["reply"]
    assert "ali.raza@" not in reply and "1234567" not in reply
    assert "[email withheld]" in reply and "[phone withheld]" in reply


def test_every_spoken_sentence_is_masked_even_if_a_result_were_not(
    api, monkeypatch, voice_settings, fresh_limits
):
    # Belt and braces: with the result guard switched off, speech is still masked.
    _leaky_rule(monkeypatch)
    monkeypatch.setattr(privacy, "scrub", lambda value: value)
    reply = turn(api, "P012", "Explain the weights rule")["reply"]
    assert "ali.raza@" not in reply and "1234567" not in reply
