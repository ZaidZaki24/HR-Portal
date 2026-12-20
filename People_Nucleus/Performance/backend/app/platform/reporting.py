"""A person's reporting line with what each person above them is to them
(owner, 20 Oct 2026, A-105): their Manager, their HOD, their Divisional head
and the CEO. One person can be several of these (a manager who is also the
HOD). Read from the access map; the titles label the line and grant nothing.
"""

from dataclasses import dataclass, field

from app.platform.access import Role
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory

# Far deeper than any real organisation; stops a bad manager loop in the data.
MAX_LINE = 30

MANAGER, HOD, DIVISIONAL_HEAD, CEO = "Manager", "HOD", "Divisional head", "CEO"


@dataclass(frozen=True)
class Above:
    person_ref: str
    display_name: str
    unit_ref: str
    titles: list[str] = field(default_factory=list)


def unit_name(unit_ref: str) -> str:
    """The unit's display name from the people source; its code if unnamed."""
    return get_people_directory().unit_name(unit_ref) or unit_ref


def line_above(policy: AccessMapPolicy, person_ref: str) -> list[Above]:
    """From the person's manager up to the top of the access map, nearest
    first, each with their titles relative to this person."""
    me = policy.entry(person_ref)
    if me is None:
        return []
    people = get_people_directory()
    line: list[Above] = []
    seen: set[str] = {person_ref}
    ref = me.manager_ref
    head_found = False
    while ref and ref not in seen and len(line) < MAX_LINE:
        seen.add(ref)
        entry = policy.entry(ref)
        if entry is None:
            break
        titles = []
        if not line:
            titles.append(MANAGER)
        if me.hod_ref and ref == me.hod_ref:
            titles.append(HOD)
        if not head_found and me.unit_ref in policy.units_covered_as(ref, Role.UNIT_CXO):
            titles.append(DIVISIONAL_HEAD)
            head_found = True
        if Role.GROUP_CEO in policy.roles_of(ref):
            titles.append(CEO)
        person = people.get(ref)
        line.append(Above(ref, person.display_name if person else ref, entry.unit_ref, titles))
        ref = entry.manager_ref
    return line
