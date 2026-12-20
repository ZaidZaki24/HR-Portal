import os
import shutil
import sqlite3
from sqlmodel import SQLModel, create_engine, Session

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BACKEND_DIR, "tempo.db")

sqlite_url = f"sqlite:///{DB_PATH}"
connect_args = {"check_same_thread": False}
engine = create_engine(sqlite_url, echo=False, connect_args=connect_args)

def wipe_and_recreate_db():
    """Wipes the database and recreates clean tables according to current models."""
    try:
        # Drop all tables via SQLModel
        SQLModel.metadata.drop_all(engine)
    except Exception as e:
        print(f"drop_all note: {e}")
    
    # Recreate all tables cleanly
    SQLModel.metadata.create_all(engine)
    print("All SQLite tables recreated cleanly.")

# Columns added to existing tables after first release. create_all() never alters
# an existing table, so add them in place to keep current demo data.
ADDED_COLUMNS = [
    ("audiotrack", "uploaded_by_user_id", "INTEGER"),
]

def ensure_added_columns():
    with sqlite3.connect(DB_PATH) as conn:
        for table, column, sql_type in ADDED_COLUMNS:
            existing = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
            if existing and column not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {sql_type}")

def create_db_and_tables():
    SQLModel.metadata.create_all(engine)
    ensure_added_columns()

def get_session():
    with Session(engine) as session:
        yield session
