"""How the voice assistant's turns went, from the call log (VH-7): a plain
report before a screen in Oversight. Reads only; never what was said.

    python scripts/voice/turn_report.py            # the last 7 days
    python scripts/voice/turn_report.py --days 30

Per day: turns, how they ended, withheld sentences by reason, interrupted
and too-slow turns, time to first words and total time (p50 and p95), model
steps and tokens; and for the reliability work (VR-0): turns answered again
after a failed sentence, turns whose actions ran although a sentence before
them failed (muted, 4 Nov 2026), turns that saw earlier reads (A-109),
cut-off answers.
"""

import argparse
import sys
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from sqlalchemy import select  # noqa: E402

import app.models  # noqa: E402, F401 (every table)
from app.agents.models import AgentCall  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.platform.working_days import PAKISTAN  # noqa: E402


def percentile(values: list[int], share: float) -> str:
    if not values:
        return "-"
    ordered = sorted(values)
    return str(ordered[min(len(ordered) - 1, int(share * len(ordered)))])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--days", type=int, default=7)
    args = parser.parse_args()
    since = datetime.now(UTC) - timedelta(days=max(1, args.days))

    with SessionLocal() as session:
        rows = session.scalars(
            select(AgentCall)
            .where(AgentCall.agent == "voice", AgentCall.called_at >= since)
            .order_by(AgentCall.called_at)
        ).all()
    if not rows:
        print("No voice turns in that time.")
        return

    by_day: dict[str, list[AgentCall]] = defaultdict(list)
    for row in rows:
        by_day[row.called_at.astimezone(PAKISTAN).strftime("%Y-%m-%d")].append(row)

    print(
        f"{'day':<11}{'turns':>6}{'answered':>9}{'withheld':>9}{'failed':>7}{'off':>5}"
        f"{'cut in':>7}{'slow':>5}{'first p50/p95 ms':>18}{'total p50/p95 ms':>18}"
        f"{'steps':>6}{'tokens':>8}{'repaired':>9}{'muted':>6}{'memory':>7}{'cut off':>8}"
    )
    reasons: Counter[str] = Counter()
    repairs: Counter[str] = Counter()
    muted: Counter[str] = Counter()
    for day, turns in by_day.items():
        ended = Counter(row.result for row in turns)
        details = [row.detail or {} for row in turns]
        reasons.update(d["withheld"] for d in details if d.get("withheld"))
        repairs.update(r for d in details for r in d.get("repair_reasons", []))
        muted.update(r for d in details for r in d.get("muted_reasons", []))
        first = [d["first_words_ms"] for d in details if "first_words_ms" in d]
        total = [row.latency_ms for row in turns if row.latency_ms is not None]
        print(
            f"{day:<11}{len(turns):>6}{ended['answered']:>9}{ended['citation_failure']:>9}"
            f"{ended['provider_failed']:>7}{ended['switched_off']:>5}"
            f"{sum(1 for d in details if d.get('interrupted')):>7}"
            f"{sum(1 for d in details if d.get('deadline')):>5}"
            f"{percentile(first, 0.5) + ' / ' + percentile(first, 0.95):>18}"
            f"{percentile(total, 0.5) + ' / ' + percentile(total, 0.95):>18}"
            f"{sum(d.get('steps', 0) for d in details):>6}"
            f"{sum((r.tokens_in or 0) + (r.tokens_out or 0) for r in turns):>8}"
            f"{sum(1 for d in details if d.get('repaired')):>9}"
            f"{sum(1 for d in details if d.get('muted')):>6}"
            f"{sum(1 for d in details if d.get('restored')):>7}"
            f"{sum(1 for d in details if d.get('cut_off')):>8}"
        )
    if reasons:
        print("\nWithheld sentences, by reason:")
        for reason, count in reasons.most_common():
            print(f"  {count:>4}  {reason}")
    if repairs:
        print("\nSentences answered again, by reason:")
        for reason, count in repairs.most_common():
            print(f"  {count:>4}  {reason}")
    if muted:
        print("\nSentences not spoken while the step's actions ran, by reason:")
        for reason, count in muted.most_common():
            print(f"  {count:>4}  {reason}")


if __name__ == "__main__":
    main()
