"""Chooses the people source from settings. Plan 4A adds the Oracle HCM source
here; nothing that calls get_people_directory() changes."""

from functools import lru_cache

from app.config import get_settings
from app.platform.people import PeopleDirectory


@lru_cache
def get_people_directory() -> PeopleDirectory:
    source = get_settings().people_source
    if source == "stand_in":
        from app.platform.stand_in.people import StandInPeopleDirectory

        return StandInPeopleDirectory()
    raise ValueError(f"Unknown people source: {source!r}")
