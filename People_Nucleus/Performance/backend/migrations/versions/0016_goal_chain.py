"""Goals that follow the reporting chain (owner, 20 Oct 2026, A-105).

- kpi_version.parent_kpi_id: a KPI may link to a goal of the person's direct
  manager, as well as to a scorecard line or a team KPI; still at most one.
- scorecard_line.supports_line_id: a unit or function line names the
  JazzWorld line it supports.
- access_map.hod_ref: the person's head of department, from the people
  source; it labels the reporting line only.

Revision ID: 0016
Revises: 0015
Create Date: 2026-10-20
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0016"
down_revision: str | Sequence[str] | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TWO_PARENTS = "num_nonnulls(parent_line_id, parent_team_kpi_id) <= 1"
THREE_PARENTS = "num_nonnulls(parent_line_id, parent_team_kpi_id, parent_kpi_id) <= 1"


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("kpi_version", sa.Column("parent_kpi_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_kpi_version_parent_kpi_id_kpi"), "kpi_version", "kpi", ["parent_kpi_id"], ["id"]
    )
    op.create_index(
        op.f("ix_kpi_version_parent_kpi_id"), "kpi_version", ["parent_kpi_id"], unique=False
    )
    op.drop_constraint(op.f("ck_kpi_version_one_parent"), "kpi_version", type_="check")
    op.create_check_constraint(op.f("ck_kpi_version_one_parent"), "kpi_version", THREE_PARENTS)

    op.add_column("scorecard_line", sa.Column("supports_line_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_scorecard_line_supports_line_id_scorecard_line"),
        "scorecard_line",
        "scorecard_line",
        ["supports_line_id"],
        ["id"],
    )
    op.create_index(
        op.f("ix_scorecard_line_supports_line_id"),
        "scorecard_line",
        ["supports_line_id"],
        unique=False,
    )

    op.add_column("access_map", sa.Column("hod_ref", sa.String(length=64), nullable=True))


def downgrade() -> None:
    """Downgrade schema. Links to a manager's goal and to a JazzWorld line go
    with their columns; the KPIs and lines themselves stay."""
    op.drop_column("access_map", "hod_ref")

    op.drop_index(op.f("ix_scorecard_line_supports_line_id"), table_name="scorecard_line")
    op.drop_constraint(
        op.f("fk_scorecard_line_supports_line_id_scorecard_line"),
        "scorecard_line",
        type_="foreignkey",
    )
    op.drop_column("scorecard_line", "supports_line_id")

    op.drop_constraint(op.f("ck_kpi_version_one_parent"), "kpi_version", type_="check")
    op.drop_index(op.f("ix_kpi_version_parent_kpi_id"), table_name="kpi_version")
    op.drop_constraint(op.f("fk_kpi_version_parent_kpi_id_kpi"), "kpi_version", type_="foreignkey")
    op.drop_column("kpi_version", "parent_kpi_id")
    op.create_check_constraint(op.f("ck_kpi_version_one_parent"), "kpi_version", TWO_PARENTS)
