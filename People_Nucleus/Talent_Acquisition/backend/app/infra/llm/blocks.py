"""
Splitting a stable prompt prefix into separately cached parts.

A caller can join prefix parts with CACHE_BREAK, most stable first (e.g. Alex's
core rules, then the rules for the abilities this command needs). Claude caches
each part on its own, so the shared core stays cached whichever abilities are
loaded; Groq and Bedrock just get the plain text.
"""
CACHE_BREAK = "\n\n<<cache-break>>\n\n"
_MAX_BLOCKS = 4  # Claude allows at most four cache breakpoints per request


def split(prefix: str) -> list[str]:
    parts = [p for p in (prefix or "").split(CACHE_BREAK) if p.strip()]
    if len(parts) > _MAX_BLOCKS:
        parts = parts[:_MAX_BLOCKS - 1] + ["\n\n".join(parts[_MAX_BLOCKS - 1:])]
    return parts


def plain(prefix: str) -> str:
    return "\n\n".join(split(prefix)) if prefix else prefix
