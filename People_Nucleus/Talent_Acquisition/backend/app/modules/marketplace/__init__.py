"""
Internal Talent Marketplace.

The "hire from within first" layer of Nucleus: existing employees carry a talent
profile (skills, aspirations, availability), internal opportunities (roles, gigs,
mentorships, rotations) are opened against the same skills model the ATS uses to
screen external applicants, and one AI matcher connects the two — so a manager
sees who inside could grow into a role before it ever goes to the outside market,
and an employee sees where they could go next.

Same modular-monolith shape as every other domain: router.py (HTTP) + service.py
(logic), depending only on core/infra, never on another module's internals.
"""
