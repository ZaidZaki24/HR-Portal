"""Alembic environment. Manages our own database only, never the people-data
source (owner decision, T-06). Connects as the owner role
(PERF_MIGRATION_DATABASE_URL); the running application never has that role."""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool

from app.config import get_settings
from app.models import Base

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# Procrastinate's tables are created by migration 0001 from its own SQL, so
# autogenerate must not try to drop them.
PROCRASTINATE_PREFIX = "procrastinate_"


def include_object(obj, name, type_, reflected, compare_to):
    return not (type_ == "table" and name and name.startswith(PROCRASTINATE_PREFIX))


def run_migrations_offline() -> None:
    context.configure(
        url=get_settings().migration_database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_object=include_object,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    engine = create_engine(get_settings().migration_database_url, poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_object=include_object,
            compare_type=True,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
