"""Chooses the Microsoft 365 source from settings (A-57) and wraps it in the
guard. Plan R2-4A adds the real connector here; nothing that calls get_m365()
changes."""

from functools import lru_cache

from app.config import get_settings
from app.platform.m365 import Guarded, Microsoft365


@lru_cache
def get_m365() -> Microsoft365:
    source = get_settings().m365_source
    if source == "stand_in":
        from app.platform.stand_in.m365 import StandInMicrosoft365

        return Guarded(StandInMicrosoft365())
    raise ValueError(f"Unknown Microsoft 365 source: {source!r}")
