"""
Persistence facade.

Re-exports the facade module so callers write `from app import db` and get the
same interface as before the restructure. The SQL Server / DynamoDB dispatch
lives in facade.py; sql.py and sqlserver.py are the SQL Server implementation.
"""
from app.db.facade import *      # noqa: F401,F403
from app.db import facade as _facade
import sys as _sys

# Functions in facade.py rebind module-level state (the _sql handle), so expose
# the module object itself rather than only its names — otherwise a caller
# holding `db.put` would keep a stale reference after a backend switch.
_sys.modules[__name__].__dict__.update(
    {k: v for k, v in vars(_facade).items() if not k.startswith("__")})
