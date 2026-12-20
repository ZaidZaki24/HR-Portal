"""Plan 2A: scorecards and team KPIs (docs/domain_model.md).

team_kpi.unit_ref: the unit a unit-wide team KPI is given across (a unit CXO
may cover more than one unit); required exactly when assign_scope is "unit".
notification.kind gains "kpi_given": a team KPI given to someone (R-01).

Revision ID: 0005
Revises: 0004
Create Date: 2026-10-08
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0005"
down_revision: str | Sequence[str] | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'dev_sample')"
NEW_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', 'dev_sample')"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("team_kpi", sa.Column("unit_ref", sa.String(length=64), nullable=True))
    op.create_check_constraint(
        op.f("ck_team_kpi_unit_scope"),
        "team_kpi",
        "(assign_scope = 'unit') = (unit_ref IS NOT NULL)",
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM notification WHERE kind = 'kpi_given'")
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    op.drop_constraint(op.f("ck_team_kpi_unit_scope"), "team_kpi", type_="check")
    op.drop_column("team_kpi", "unit_ref")
