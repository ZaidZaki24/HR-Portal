import os
import json
import logging
from typing import List, Dict, Any
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)

CURATED_CHECKPOINTS: Dict[str, List[Dict[str, Any]]] = {
    "AI Fluency": [
        {
            "id": 1,
            "question": "According to the track, what is the 'Centaur' model of AI collaboration in a digital enterprise?",
            "options": [
                "Total automation where humans are completely removed from the loop",
                "A hybrid workflow where humans and AI divide tasks based on their relative strengths",
                "Using two different AI models to fact-check each other simultaneously",
                "A corporate hierarchy where AI manages low-level administrative staff"
            ],
            "correct_index": 1,
            "explanation": "The Centaur model emphasizes human-AI symbiosis, routing analytical speed to AI while retaining human strategic judgment and empathy."
        },
        {
            "id": 2,
            "question": "What is the recommended prompt technique to prevent hallucinations when analyzing internal telecom KPI data?",
            "options": [
                "Instruct the model to guess whenever metrics are missing",
                "Set temperature to maximum to get creative interpretations",
                "Constrain the prompt to provided reference data with a 'grounded context' instruction",
                "Always run prompts in all-caps for higher priority"
            ],
            "correct_index": 2,
            "explanation": "Grounded prompt constraints (RAG & system boundaries) ensure the LLM strictly references verifiable domain facts instead of inferring without data."
        },
        {
            "id": 3,
            "question": "How should an employee approach the 'Try Monday' commitment after listening to an AI module?",
            "options": [
                "Overhaul the entire functional software stack over the weekend",
                "Pick one routine repetitive task and experiment with an enterprise AI assistant safely",
                "Wait until the corporate IT department completes a 12-month review",
                "Replace human customer support with an unvetted script"
            ],
            "correct_index": 1,
            "explanation": "'Try Monday' is designed for lightweight micro-experiments that turn passive listening into immediate work practice."
        }
    ],
    "Lead the Change": [
        {
            "id": 1,
            "question": "In leading organizational transformation, what is the primary cause of employee resistance during platform migration?",
            "options": [
                "Lack of high-end laptop hardware",
                "Loss of perceived competence and unclear psychological safety in new workflows",
                "Employees preferring more weekly status meetings",
                "Absence of executive email announcements"
            ],
            "correct_index": 1,
            "explanation": "Transition friction stems from uncertainty and identity shifts; leaders must build psychological safety to facilitate new skill adoption."
        },
        {
            "id": 2,
            "question": "Why does JazzWorld emphasize leader voice notes over generic corporate training mandates?",
            "options": [
                "Voice notes take zero seconds to produce",
                "People model what their trusted leaders read and value far more than generic catalogues",
                "Corporate emails have 0% open rates across all telecom staff",
                "It eliminates the need for any formal training forever"
            ],
            "correct_index": 1,
            "explanation": "Social proof and leadership endorsement transform passive content into high-trust learning signals."
        },
        {
            "id": 3,
            "question": "What role does ambiguity play in agile strategic execution?",
            "options": [
                "It must be eradicated by writing 500-page operational plans",
                "It serves as a competitive sandbox where iterative small bets outperform rigid forecasts",
                "It indicates that the leadership team should freeze all capital investments",
                "It is only relevant to software developers, not business teams"
            ],
            "correct_index": 1,
            "explanation": "Navigating ambiguity through calibrated experimentation creates organizational agility in fast-evolving digital landscapes."
        }
    ],
    "Digital Ecosystem and Customer": [
        {
            "id": 1,
            "question": "What distinguishes a traditional 'Telco' business model from a modern 'TechCo' platform?",
            "options": [
                "A Telco relies solely on physical SIM cards, while a TechCo sells computers",
                "A TechCo orchestrates dynamic digital ecosystem APIs, payments, and services beyond raw connectivity",
                "TechCos do not maintain any fiber or cellular infrastructure",
                "Telcos charge higher monthly subscription rates"
            ],
            "correct_index": 1,
            "explanation": "TechCos leverage the underlying connectivity rails to deliver cloud, fintech, lifestyle, and B2B solutions with software margins."
        },
        {
            "id": 2,
            "question": "In customer-obsessed digital products, what metric best captures frictionless experience during dead-time audio learning?",
            "options": [
                "Total number of modal popups clicked per minute",
                "Passive hours logged without checking engagement",
                "Zero-friction active playback resumption and quick auto-pause confirmations",
                "Number of times the user is forced to look at their phone screen"
            ],
            "correct_index": 2,
            "explanation": "Screen-free listening relies on non-intrusive audio telemetry and seamless resume on mobile devices."
        },
        {
            "id": 3,
            "question": "Why is the 50% annual learning cap applied to audio learning in the product pitch?",
            "options": [
                "Audio licenses are capped at 5 hours per month",
                "To ensure audio learning complements hands-on skill labs rather than displacing formal training",
                "Because executives only have 10 hours of free time per year",
                "To comply with international copyright broadcast regulations"
            ],
            "correct_index": 1,
            "explanation": "The 50% cap guarantees balanced professional development, balancing high-bandwidth conceptual audio with deep hands-on practice."
        }
    ],
    "Me at My Best": [
        {
            "id": 1,
            "question": "What is 'habit stacking' as applied to daily micro-learning on the commute or gym?",
            "options": [
                "Reading 10 books at the same exact time",
                "Pairing a new learning behavior with an existing daily automatic routine like walking or driving",
                "Drinking espresso while answering corporate quizzes",
                "Stacking physical books on an office desk"
            ],
            "correct_index": 1,
            "explanation": "Habit stacking anchors learning to ingrained daily anchors (commute, treadmill, chores) without requiring new calendar allocations."
        },
        {
            "id": 2,
            "question": "Why does screen-free audio learning reduce cognitive fatigue compared to video courses?",
            "options": [
                "Because audio cannot transmit complex thoughts",
                "It eliminates visual glare and screen-switching overhead while freeing physical movement",
                "Audio automatically induces deep sleep during work hours",
                "It requires zero attention from the listener"
            ],
            "correct_index": 1,
            "explanation": "Eyes-free audio allows somatic movement (walking, commuting) which improves blood flow and memory retention while resting ocular strain."
        },
        {
            "id": 3,
            "question": "What turns an insight from a 15-minute Tempo Short into lasting personal competence?",
            "options": [
                "Immediately buying the author's next 3 hardcovers",
                "Committing to a single tangible 'Try Monday' practice and writing a Tempo takeaway note",
                "Posting the book cover on corporate Slack without reading it",
                "Listening to the track at 4x speed"
            ],
            "correct_index": 1,
            "explanation": "Reflection and an immediate micro-action cement conceptual auditory memory into behavioral change."
        }
    ]
}

def get_checkpoint_questions(track_category: str, track_title: str) -> List[Dict[str, Any]]:
    """Generate 3 questions using Gemini if API key is present, otherwise fallback to curated bank."""
    api_key = os.getenv("GEMINI_API_KEY")
    if api_key:
        try:
            from google import genai
            client = genai.Client(api_key=api_key)
            prompt = f"""
            You are an expert executive learning designer for JazzWorld's "Tempo" screen-free learning app.
            Create a 3-question multiple choice Checkpoint quiz for the audio track:
            Title: "{track_title}"
            Category: "{track_category}"

            Return strictly a JSON list with exactly 3 objects:
            [
              {{
                "id": 1,
                "question": "Clear, practical multiple choice question testing practical executive application",
                "options": ["Option A", "Option B", "Option C", "Option D"],
                "correct_index": 1,
                "explanation": "Why this answer is correct and how to apply it at Jazz"
              }}, ...
            ]
            Do not include markdown code fence formatting, output raw json only.
            """
            response = client.models.generate_content(
                model="gemini-2.5-flash",
                contents=prompt
            )
            raw_text = response.text.strip()
            if raw_text.startswith("```"):
                lines = raw_text.splitlines()
                raw_text = "\n".join(lines[1:-1] if lines[-1].strip() == "```" else lines[1:])
            data = json.loads(raw_text)
            if isinstance(data, list) and len(data) >= 3:
                return data[:3]
        except Exception as e:
            logger.warning(f"Gemini API call skipped or encountered error: {e}. Using curated checkpoint.")

    # Return curated high quality questions based on track category
    fallback = CURATED_CHECKPOINTS.get(track_category, CURATED_CHECKPOINTS["AI Fluency"])
    return fallback
