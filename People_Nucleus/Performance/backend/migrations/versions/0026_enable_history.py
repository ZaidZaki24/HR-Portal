"""ENABLE history for the P&O pilot (plain BRD section 8, "Migration";
Developer BRD INT-09, RAT-11 *; I-12; owner's answers A-218 to A-221 of
2 Nov 2026).

- enable_import: one load of one plan year from the ENABLE reports: the
  files (name, SHA-256, rows read and kept) and the counts. A reload of the
  year deletes the load before it, and its rows go with it.
- enable_person_year: the person's grade, division, department, job title and
  manager in that year, as ENABLE recorded them.
- enable_goal, enable_goal_link: goals as set in ENABLE, and a leader's goal
  given to a team member.
- enable_review, enable_review_goal, enable_review_competency: the H1 and H2
  self-evaluations, each goal's feedback and level, the 2025 competencies.
- enable_rating: the final rating of the year.

Kept apart from kpi and rating: no parents, unchecked weights, ENABLE's own
scales. Every table refuses UPDATE and TRUNCATE; DELETE stays for a reload.
Every table read by person has an index by person, then year (A-225).

Revision ID: 0026
Revises: 0025
Create Date: 2026-11-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0026"
down_revision: str | Sequence[str] | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = (
    "enable_import",
    "enable_person_year",
    "enable_goal",
    "enable_goal_link",
    "enable_review",
    "enable_review_goal",
    "enable_review_competency",
    "enable_rating",
)


def _id() -> sa.Column:
    return sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False)


def _ref(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.String(length=64), nullable=nullable)


def _text(name: str) -> sa.Column:
    return sa.Column(name, sa.Text(), nullable=True)


def _at(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=True)


def _import(table: str) -> list:
    return [
        sa.Column("import_id", sa.UUID(), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["import_id"],
            ["enable_import.id"],
            name=op.f(f"fk_{table}_import_id_enable_import"),
            ondelete="CASCADE",
        ),
    ]


def _one_of(table: str, column: str, values: tuple[str, ...]) -> sa.CheckConstraint:
    quoted = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(
        f"{column} IS NULL OR {column} IN ({quoted})", name=op.f(f"ck_{table}_{column}")
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "enable_import",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("files", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("counts", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        _ref("loaded_by"),
        sa.Column(
            "loaded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enable_import")),
        sa.UniqueConstraint("plan_year", name=op.f("uq_enable_import_plan_year")),
    )

    op.create_table(
        "enable_person_year",
        *_import("enable_person_year"),
        _ref("person_ref"),
        _text("grade"),
        _text("division"),
        _text("department"),
        _text("designation"),
        _ref("manager_ref", nullable=True),
        sa.PrimaryKeyConstraint("plan_year", "person_ref", name=op.f("pk_enable_person_year")),
    )
    op.create_index(
        "ix_enable_person_year_person",
        "enable_person_year",
        ["person_ref", "plan_year"],
        unique=False,
    )

    op.create_table(
        "enable_goal",
        _id(),
        *_import("enable_goal"),
        _ref("person_ref"),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        _text("description"),
        _text("excellence"),
        sa.Column("weight", sa.Numeric(5, 2), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=True),
        _at("created_on"),
        _at("submitted_on"),
        _at("manager_action_on"),
        _text("manager_comment"),
        sa.Column("due_date", sa.Date(), nullable=True),
        _text("milestones"),
        sa.Column("cascade", sa.Boolean(), nullable=True),
        sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.CheckConstraint("btrim(title) <> ''", name=op.f("ck_enable_goal_title")),
        _one_of("enable_goal", "status", ("approved", "submitted", "saved", "rejected")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enable_goal")),
    )
    op.create_index(
        "ix_enable_goal_person", "enable_goal", ["person_ref", "plan_year"], unique=False
    )

    op.create_table(
        "enable_goal_link",
        _id(),
        *_import("enable_goal_link"),
        sa.Column("goal_id", sa.UUID(), nullable=True),
        _ref("leader_person_ref"),
        sa.Column("title", sa.Text(), nullable=False),
        _text("description"),
        _ref("member_person_ref"),
        sa.Column("member_weight", sa.Numeric(5, 2), nullable=True),
        _text("member_kpi"),
        sa.Column("target_date", sa.Date(), nullable=True),
        _at("added_on"),
        _at("member_action_on"),
        sa.Column("status", sa.String(length=16), nullable=True),
        _one_of("enable_goal_link", "status", ("approved", "submitted", "saved", "rejected")),
        sa.ForeignKeyConstraint(
            ["goal_id"],
            ["enable_goal.id"],
            name=op.f("fk_enable_goal_link_goal_id_enable_goal"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enable_goal_link")),
    )
    op.create_index(
        "ix_enable_goal_link_member",
        "enable_goal_link",
        ["member_person_ref", "plan_year"],
        unique=False,
    )
    op.create_index(
        "ix_enable_goal_link_leader",
        "enable_goal_link",
        ["leader_person_ref", "plan_year"],
        unique=False,
    )

    op.create_table(
        "enable_review",
        _id(),
        *_import("enable_review"),
        sa.Column("half", sa.String(length=2), nullable=False),
        _ref("person_ref"),
        _ref("manager_ref", nullable=True),
        sa.Column("status", sa.String(length=24), nullable=True),
        _at("submitted_on"),
        _at("manager_action_on"),
        _text("employee_values_feedback"),
        sa.Column("manager_values_level", sa.String(length=16), nullable=True),
        _text("manager_values_label"),
        _text("manager_values_feedback"),
        sa.CheckConstraint("half IN ('H1', 'H2')", name=op.f("ck_enable_review_half")),
        _one_of(
            "enable_review",
            "status",
            ("closed", "submitted_by_employee", "saved_by_employee"),
        ),
        _one_of(
            "enable_review",
            "manager_values_level",
            ("embodies", "demonstrates", "compromises"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enable_review")),
        sa.UniqueConstraint(
            "plan_year",
            "half",
            "person_ref",
            name=op.f("uq_enable_review_plan_year_half_person_ref"),
        ),
    )
    op.create_index(
        "ix_enable_review_person", "enable_review", ["person_ref", "plan_year"], unique=False
    )

    op.create_table(
        "enable_review_goal",
        _id(),
        sa.Column("review_id", sa.UUID(), nullable=False),
        sa.Column("goal_id", sa.UUID(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        _text("description"),
        _text("employee_feedback"),
        _text("manager_feedback"),
        sa.Column("manager_level", sa.String(length=16), nullable=True),
        _text("manager_level_label"),
        _one_of(
            "enable_review_goal",
            "manager_level",
            ("over", "performing", "somewhat", "under", "not_initiated"),
        ),
        sa.ForeignKeyConstraint(
            ["review_id"],
            ["enable_review.id"],
            name=op.f("fk_enable_review_goal_review_id_enable_review"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["goal_id"],
            ["enable_goal.id"],
            name=op.f("fk_enable_review_goal_goal_id_enable_goal"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enable_review_goal")),
    )
    op.create_index(
        "ix_enable_review_goal_review", "enable_review_goal", ["review_id"], unique=False
    )

    op.create_table(
        "enable_review_competency",
        _id(),
        sa.Column("review_id", sa.UUID(), nullable=False),
        sa.Column("competency_set", sa.String(length=16), nullable=False),
        sa.Column("competency", sa.Text(), nullable=False),
        sa.Column("employee_score", sa.SmallInteger(), nullable=True),
        sa.Column("manager_score", sa.SmallInteger(), nullable=True),
        sa.CheckConstraint(
            "competency_set IN ('individual', 'people_manager', 'flt')",
            name=op.f("ck_enable_review_competency_competency_set"),
        ),
        sa.CheckConstraint(
            "employee_score IS NULL OR employee_score BETWEEN 0 AND 8",
            name=op.f("ck_enable_review_competency_employee_score"),
        ),
        sa.CheckConstraint(
            "manager_score IS NULL OR manager_score BETWEEN 0 AND 8",
            name=op.f("ck_enable_review_competency_manager_score"),
        ),
        sa.ForeignKeyConstraint(
            ["review_id"],
            ["enable_review.id"],
            name=op.f("fk_enable_review_competency_review_id_enable_review"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enable_review_competency")),
        sa.UniqueConstraint(
            "review_id", "competency", name=op.f("uq_enable_review_competency_review_id_competency")
        ),
    )

    op.create_table(
        "enable_rating",
        *_import("enable_rating"),
        _ref("person_ref"),
        sa.Column("code", sa.String(length=2), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.CheckConstraint("code IN ('EE', 'ME', 'NI', 'U')", name=op.f("ck_enable_rating_code")),
        sa.PrimaryKeyConstraint("plan_year", "person_ref", name=op.f("pk_enable_rating")),
    )
    op.create_index(
        "ix_enable_rating_person", "enable_rating", ["person_ref", "plan_year"], unique=False
    )

    for table in TABLES:
        op.execute(
            f"CREATE TRIGGER {table}_no_update BEFORE UPDATE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
        )


def downgrade() -> None:
    """Downgrade schema."""
    # Their triggers and indexes go with them; children first.
    for table in reversed(TABLES):
        op.drop_table(table)
