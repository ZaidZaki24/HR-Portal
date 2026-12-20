"""
The interviewer's voice.

TTS_PROVIDER=browser (the default) returns nothing here: the candidate's
browser speaks the question text itself, which costs nothing and needs no
account. TTS_PROVIDER=polly synthesises the question with Amazon Polly and also
fetches its viseme speech marks, which the room uses to lip-sync the 3D avatar.

Any Polly failure degrades to the browser voice rather than stalling the
interview — the client falls back automatically when no audio URL comes back.
"""
import logging

from app import config, storage

log = logging.getLogger("interview.tts")

_polly = None


def _client():
    global _polly
    if _polly is None:
        import boto3  # only needed for this optional provider
        _polly = boto3.client("polly", region_name=config.AWS_REGION)
    return _polly


def synth(text: str, interview_id: str, label: str) -> dict:
    if config.TTS_PROVIDER == "groq":
        # Made on demand through POST /api/interview/voice; start it now so it
        # is usually ready by the time the page asks.
        from app.interview import voice
        voice.prewarm(text)
        return {}
    if config.TTS_PROVIDER != "polly" or not text:
        return {}
    try:
        common = dict(Text=text, VoiceId=config.POLLY_VOICE_ID, Engine="neural",
                      LanguageCode=config.POLLY_LANGUAGE_CODE)
        audio = _client().synthesize_speech(OutputFormat="mp3", **common)
        marks = _client().synthesize_speech(OutputFormat="json",
                                            SpeechMarkTypes=["viseme", "word"], **common)
        base = f"interviews/{interview_id}/audio/{label}"
        storage.put_bytes(f"{base}.mp3", audio["AudioStream"].read())
        storage.put_bytes(f"{base}.marks.json", marks["AudioStream"].read())
        return {"audio_url": storage.signed_url(f"{base}.mp3"),
                "speech_marks_url": storage.signed_url(f"{base}.marks.json")}
    except Exception as exc:  # noqa: BLE001
        log.warning("Polly synthesis failed, falling back to browser voice: %s", exc)
        return {}
