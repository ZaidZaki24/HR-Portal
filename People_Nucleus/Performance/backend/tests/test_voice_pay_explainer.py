"""Alex and the Pay Explainer (plan R3-5B; owner's answer A-296): the
speaker's spoken question about their own released letters goes to the
explainer and its checked answer comes back; it is kept like a typed
question, with the channel in the audit log, and refused about anyone else."""

from typing import Any

import test_pay_explainer as tpe
import test_voice
from sqlalchemy import select

from app.payexplain.models import PayQuery
from app.platform.models import AuditEntry
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = tpe.YEAR
ALI = tpe.ALI


def run(policy, actor_for, speaker: str, **args: Any):
    return actions.run("ask_pay_explainer", actions.Context(policy, actor_for(speaker), YEAR), args)


def test_the_speaker_asks_about_their_own_letter(api, session, policy, actor_for, voice_settings):
    tpe.released(api, session)
    found = run(policy, actor_for, ALI, question="How was my bonus worked out?")
    assert found.data["kind"] in ("answered", "the letter's own steps")
    assert any(f["what"] == "Your bonus" for f in found.data["facts_used"])
    row = session.scalar(select(PayQuery).where(PayQuery.asker_ref == ALI))
    assert row is not None and row.question == "How was my bonus worked out?"
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "pay_query", AuditEntry.subject_id == str(row.id)
        )
    )
    assert entry.detail["channel"] == "voice"


def test_nothing_to_ask_before_the_pay_release_date(
    api, session, policy, actor_for, voice_settings
):
    tpe.signed_off_and_approved(api, session)
    found = run(policy, actor_for, ALI, question="How was my bonus worked out?")
    assert found.data["result"] == "no_letter"


def test_a_question_about_someone_else_is_refused(api, session, policy, actor_for, voice_settings):
    tpe.released(api, session)
    found = run(policy, actor_for, ALI, question="What does my colleague earn?")
    assert found.data["kind"] == "refused"


def test_asked_aloud_the_written_rules_send_it_to_the_explainer(api, session, voice_settings):
    tpe.released(api, session)
    answer = turn(api, ALI, "How was my bonus worked out?")
    assert answer["actions"] == ["ask_pay_explainer"]
    assert "PKR" in answer["reply"]
