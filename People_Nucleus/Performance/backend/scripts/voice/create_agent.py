"""Create (or update) the ElevenLabs agent for the voice assistant, as code
(A-86). Run it yourself, with your keys in backend/.env; it prints the
agent's id to put in PERF_ELEVENLABS_AGENT_ID. Nothing here is ever logged.

    # the tunnel: compose.yaml's voice profile, on your ngrok static domain (A-108)
    python scripts/voice/create_agent.py --brain-url https://<name>.ngrok-free.app
    python scripts/voice/create_agent.py --brain-url https://... --agent-id <id>   # update

    # another environment (A-213): its own agent and its own workspace secret,
    # so your local agent is untouched; one agent per environment
    python scripts/voice/create_agent.py --brain-url https://<route>
    #   --name "JazzWorld Performance voice assistant (OpenShift test)"
    #   --secret-name jazzworld-voice-brain-openshift-test

What it sets:
- the LLM is our brain ("custom-llm"), reached at --brain-url, with
  PERF_VOICE_LLM_SECRET stored as an ElevenLabs workspace secret (the Bearer
  key ElevenLabs sends us);
- one client tool, portal_ui, that moves the person's screen; it never waits
  for an answer;
- English, a short spoken greeting (A-94), the voice (--voice-id);
- turn-taking for this portal (A-92): a patient turn model so pauses and
  numbers read slowly are not cut off, words to recognise (ASR keywords),
  and short backchannels ("okay", "mm-hmm") that do not interrupt Alex;
- calls of up to 19 minutes, inside the 20-minute voice session (A-110); the
  browser ends an idle call itself;
- ElevenLabs Guardrails as a second layer: focus, prompt injection, content;
- the browser may pass our voice-session token in the custom-LLM extra body,
  and may start a call without the greeting (opened again mid-visit, A-328).

Field names from ElevenLabs' agent API reference (conversation_config.turn,
.asr, .conversation; platform_settings.overrides), read 19 Oct 2026.
"""

import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from app.config import get_settings  # noqa: E402

API = "https://api.elevenlabs.io/v1/convai"
# One voice for every Nucleus module (N-6): Talent Acquisition's ("Will", its
# ELEVENLABS_VOICE_ID default). Pass --voice-id if its deployment uses another.
DEFAULT_VOICE = "bIHbv24MWmeRgasZH58o"

# Words the speech-to-text should expect: the assistant's name, the portal's
# own terms and the entities (A-92). Names of people come later with real data.
KEYWORDS = [
    "Alex",
    "JazzWorld",
    "JazzCash",
    "Jazz",
    "KPI",
    "KPIs",
    "scorecard",
    "check-in",
    "Teknosys",
    "JazzSure",
    "MMBL",
]
# Said while Alex talks, these mean "go on", not "stop".
BACKCHANNELS = ["okay", "ok", "mm-hmm", "uh-huh", "right", "yeah", "hmm"]
# Just inside the 20-minute voice session (owner, 21 Oct 2026, A-110): a call
# never outlives the token that says who is speaking.
CALL_LIMIT_S = 19 * 60

PROMPT = (
    "You are the JazzWorld Performance portal's voice assistant. The real instructions, the "
    "data and every answer come from the portal's own brain; speak what it returns."
)

# ElevenLabs asks the brain again after 30 s of quiet and treats an empty
# answer as a failed call ("Server error"). The brain answers that with this
# built-in tool instead: Alex stays quiet and the call stays open. Sent in
# an update of its own: ElevenLabs drops it when it comes with "tools".
BUILT_IN_TOOLS = {
    "conversation_config": {
        "agent": {
            "prompt": {
                "built_in_tools": {
                    "skip_turn": {
                        "type": "system",
                        "name": "skip_turn",
                        "description": "Stay quiet and keep listening.",
                        "params": {"system_tool_type": "skip_turn"},
                    }
                }
            }
        }
    }
}

UI_TOOL = {
    "type": "client",
    "name": "portal_ui",
    "description": "Moves the person's screen to what the answer is about.",
    "parameters": {
        "type": "object",
        "properties": {
            "kind": {"type": "string", "description": "What to do on screen."},
            "target": {
                "type": "string",
                "description": "A path, a person reference, or a card to confirm.",
            },
            "words": {"type": "string", "description": "Words for a form, if any."},
            "sources": {"type": "string", "description": "What the answer was read from."},
            "queue": {
                "type": "string",
                "description": "Every screen move of the turn, in order, as JSON.",
            },
            "plan": {"type": "string", "description": "The steps, separated by |."},
        },
        "required": ["kind"],
    },
    "expects_response": False,
}


def call(method: str, path: str, key: str, body: dict | None = None) -> dict:
    request = urllib.request.Request(  # noqa: S310 (fixed https address)
        f"{API}{path}",
        data=json.dumps(body).encode("utf-8") if body is not None else None,
        headers={
            "xi-api-key": key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
            return json.loads(response.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as error:
        # The status and ElevenLabs' message only; the key is never printed.
        detail = error.read().decode("utf-8", "replace")[:500]
        sys.exit(f"ElevenLabs answered {error.code}: {detail}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--brain-url", required=True, help="The public https address of :8001")
    parser.add_argument("--agent-id", help="Update this agent instead of creating one")
    parser.add_argument("--name", default="JazzWorld Performance voice assistant")
    parser.add_argument(
        "--secret-name",
        default="jazzworld-voice-brain",
        help="Name of the ElevenLabs workspace secret holding PERF_VOICE_LLM_SECRET",
    )
    parser.add_argument("--voice-id", default=DEFAULT_VOICE)
    # Cheapest and fastest; ElevenLabs takes only Flash v2 or Turbo v2 for English (A-99).
    parser.add_argument("--tts-model", default="eleven_flash_v2")
    parser.add_argument(
        "--turn-eagerness",
        choices=["patient", "normal", "eager"],
        default="patient",
        help="How soon Alex answers after the person stops (A-92: patient by default)",
    )
    args = parser.parse_args()

    settings = get_settings()
    if not settings.elevenlabs_api_key:
        sys.exit("Set PERF_ELEVENLABS_API_KEY in backend/.env first.")
    if not settings.voice_llm_secret:
        sys.exit("Set PERF_VOICE_LLM_SECRET in backend/.env first.")
    if not args.brain_url.startswith("https://"):
        sys.exit("--brain-url must be the tunnel's https address.")
    key = settings.elevenlabs_api_key.get_secret_value()

    secret = call(
        "POST",
        "/secrets",
        key,
        {
            "type": "new",
            "name": args.secret_name,
            "value": settings.voice_llm_secret.get_secret_value(),
        },
    )
    config = {
        "name": args.name,
        "tags": ["jazzworld", "performance", "demo"],
        "conversation_config": {
            "agent": {
                "first_message": "Hi {{first_name}}, I'm Alex. What would you like to know?",
                "language": "en",
                "prompt": {
                    "prompt": PROMPT,
                    "llm": "custom-llm",
                    "custom_llm": {
                        "url": f"{args.brain_url.rstrip('/')}/v1/chat/completions",
                        "model_id": "jazzworld-voice",
                        "api_key": {"secret_id": secret["secret_id"]},
                        "api_type": "chat_completions",
                    },
                    "tools": [UI_TOOL],
                },
            },
            "tts": {"voice_id": args.voice_id, "model_id": args.tts_model},
            "turn": {
                # Listening stops after 4 s without speech (the browser does
                # that); wait the longest ElevenLabs allows before it asks the
                # brain to re-engage (the brain stays silent anyway).
                "turn_timeout": 30,
                "turn_eagerness": args.turn_eagerness,
                "turn_model": "turn_v3",
                # Wait longer while someone spells or reads out a number.
                "spelling_patience": "auto",
                "interruption_ignore_terms": BACKCHANNELS,
                "merge_with_default_ignore_terms": True,
            },
            "asr": {"keywords": KEYWORDS},
            "conversation": {"max_duration_seconds": CALL_LIMIT_S},
        },
        "platform_settings": {
            "guardrails": {
                "version": "1",  # ElevenLabs wants the tag as a string
                "focus": {"is_enabled": True},
                "prompt_injection": {"is_enabled": True},
                "content": {"is_enabled": True},
            },
            "overrides": {
                "custom_llm_extra_body": True,
                # Opened again mid-visit, the call starts without the greeting.
                "conversation_config_override": {"agent": {"first_message": True}},
            },
        },
    }
    if args.agent_id:
        call("PATCH", f"/agents/{args.agent_id}", key, config)
        call("PATCH", f"/agents/{args.agent_id}", key, BUILT_IN_TOOLS)
        print(f"Updated agent {args.agent_id}.")
        return
    created = call("POST", "/agents/create", key, config)
    call("PATCH", f"/agents/{created['agent_id']}", key, BUILT_IN_TOOLS)
    print("Created. Put this in backend/.env:")
    print(f"PERF_ELEVENLABS_AGENT_ID={created['agent_id']}")


if __name__ == "__main__":
    main()
