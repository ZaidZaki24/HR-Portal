"""Why did a voice call end? ElevenLabs' own record of the latest calls of
the agent, for finding faults the brain's log cannot see (an error raised
inside ElevenLabs after the brain answered). Run it yourself, with your keys
in backend/.env; the key is never printed.

    python scripts/voice/show_calls.py                 # the 3 latest calls
    python scripts/voice/show_calls.py --last 5
    python scripts/voice/show_calls.py --id conv_...   # one call
    python scripts/voice/show_calls.py --agent         # the agent's settings

For each call: status, length, why it ended, any error ElevenLabs recorded,
the agent version it ran on, and the turns (who spoke, when, tool calls).
--agent shows what the agent is set to now: the brain's address, the
greeting, the voice model, and its versions if ElevenLabs keeps any. Made-up data
only (A-89), so the words are shown, cut short.
"""

import argparse
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from app.config import get_settings  # noqa: E402

API = "https://api.elevenlabs.io/v1/convai"


def call(path: str, key: str) -> dict:
    request = urllib.request.Request(  # noqa: S310 (fixed https address)
        f"{API}{path}",
        headers={"xi-api-key": key, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
            return json.loads(response.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")[:500]
        sys.exit(f"ElevenLabs answered {error.code}: {detail}")


def errors(value: Any, where: str = "") -> list[str]:
    """Every non-empty field named like an error or a reason, wherever it is."""
    found: list[str] = []
    if isinstance(value, dict):
        for name, inner in value.items():
            path = f"{where}.{name}" if where else name
            if any(word in name.lower() for word in ("error", "reason", "fail")) and inner:
                found.append(f"{path} = {json.dumps(inner, ensure_ascii=False)[:300]}")
            else:
                found.extend(errors(inner, path))
    elif isinstance(value, list):
        for index, inner in enumerate(value):
            found.extend(errors(inner, f"{where}[{index}]"))
    return found


def versions(record: dict) -> dict[str, Any]:
    """Top-level fields naming a version or a branch, if any."""
    return {
        name: value
        for name, value in record.items()
        if ("version" in name or "branch" in name) and value not in (None, "", [], {})
    }


def show_agent(agent: dict) -> None:
    config = agent.get("conversation_config") or {}
    prompt = (config.get("agent") or {}).get("prompt") or {}
    custom = prompt.get("custom_llm") or {}
    print(f"\n=== agent {agent.get('agent_id')} ===")
    print(f"brain address: {custom.get('url')}")
    print(f"llm: {prompt.get('llm')}")
    print(f"greeting: {(config.get('agent') or {}).get('first_message')}")
    print(f"voice model: {(config.get('tts') or {}).get('model_id')}")
    for name, value in versions(agent).items():
        print(f"{name}: {json.dumps(value, ensure_ascii=False)[:300]}")


def show(conversation: dict) -> None:
    meta = conversation.get("metadata") or {}
    print(f"\n=== {conversation.get('conversation_id')} ===")
    print(f"status: {conversation.get('status')}   length: {meta.get('call_duration_secs')} s")
    for name, value in versions(conversation).items():
        print(f"{name}: {value}")
    for turn in conversation.get("transcript") or []:
        words = (turn.get("message") or "").replace("\n", " ")[:90]
        tools = [t.get("tool_name") for t in turn.get("tool_calls") or []]
        line = f"  {turn.get('time_in_call_secs', '?'):>4}s {turn.get('role', '?'):<6} {words}"
        if tools:
            line += f"   [tools: {', '.join(str(t) for t in tools)}]"
        print(line)
    found = errors({"metadata": meta, "transcript": conversation.get("transcript")})
    print("errors and reasons:" if found else "errors and reasons: none recorded")
    for item in found:
        print(f"  {item}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--last", type=int, default=3)
    parser.add_argument("--id", help="One conversation id (conv_...)")
    parser.add_argument("--agent", action="store_true", help="Show the agent's settings")
    args = parser.parse_args()

    settings = get_settings()
    if not settings.elevenlabs_api_key or not settings.elevenlabs_agent_id:
        sys.exit("Set PERF_ELEVENLABS_API_KEY and PERF_ELEVENLABS_AGENT_ID in backend/.env.")
    key = settings.elevenlabs_api_key.get_secret_value()

    if args.agent:
        show_agent(call(f"/agents/{urllib.parse.quote(settings.elevenlabs_agent_id)}", key))
        return
    if args.id:
        ids = [args.id]
    else:
        query = urllib.parse.urlencode(
            {"agent_id": settings.elevenlabs_agent_id, "page_size": max(1, min(args.last, 20))}
        )
        listed = call(f"/conversations?{query}", key).get("conversations") or []
        ids = [item["conversation_id"] for item in listed if item.get("conversation_id")]
    if not ids:
        sys.exit("No calls found for this agent.")
    for conversation_id in ids:
        show(call(f"/conversations/{urllib.parse.quote(conversation_id)}", key))


if __name__ == "__main__":
    main()
