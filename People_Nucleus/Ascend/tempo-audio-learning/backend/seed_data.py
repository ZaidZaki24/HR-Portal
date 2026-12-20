import json
from datetime import datetime, timezone
from sqlmodel import Session, select
from models import User, AudioTrack, LeaderEndorsement, ListeningSession, UserTrackProgress

SAMPLE_TRACKS = [
    {
        "id": 1,
        "title": "Co-Intelligence: Living and Working with AI",
        "subtitle": "How to treat artificial intelligence as a co-worker, coach, and collaborator",
        "author": "Ethan Mollick",
        "narrator": "Ethan Mollick (Original Narration)",
        "track_category": "AI Fluency",
        "format": "Tempo Short",
        "duration_seconds": 630, # 10.5 mins
        "audio_url": "/audio/cointelligence_short.mp3",
        "cover_url": "/covers/co_intelligence_cover.jpg",
        "skill_tags": json.dumps(["AI Fluency", "Prompt Engineering", "LLM Collaboration", "GenAI Strategy", "Augmented Workforce"]),
        "target_level_min": "L1",
        "target_level_max": "Executive",
        "leader_name": "Aamir Ibrahim",
        "leader_role": "Chief Executive Officer, Jazz",
        "leader_avatar": "/avatars/aamir_ibrahim.jpg",
        "leader_quote": "AI isn't coming; it's already here in every department. This is the practical playbook on how every leader at Jazz must pair up with AI to multiply their thinking, not be replaced.",
        "leader_voice_note_url": "/audio/leader_voice_aamir.mp3",
        "leader_rating": 4.95,
        "colleague_rating": 4.9,
        "colleague_reviews_count": 87,
        "description": "Ethan Mollick explains how Generative AI transforms cognitive work. In this special 10-minute Tempo Short, learn the four principles of working with AI: always invite AI to the table, be the human in the loop, treat it like an alien person, and assume this is the worst AI you will ever use.",
        "key_takeaways": json.dumps([
            "Always invite AI to the table as a thinking partner",
            "Remain the critical human in the loop for domain accuracy",
            "The Centaur vs Cyborg modes of collaborative problem solving",
            "Try Monday: Pick one routine analytical memo and draft it collaboratively with an LLM"
        ]),
        "level": "Foundations"
    },
    {
        "id": 2,
        "title": "No Rules Rules: Netflix and the Culture of Reinvention",
        "subtitle": "How radical candor, high talent density, and context over control create agility",
        "author": "Reed Hastings & Erin Meyer",
        "narrator": "Erin Meyer",
        "track_category": "Lead the Change",
        "format": "Tempo Short",
        "duration_seconds": 720, # 12 mins
        "audio_url": "/audio/norules_short.mp3",
        "cover_url": "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&q=80&w=600",
        "skill_tags": json.dumps(["Talent Density", "Radical Candor", "Organizational Agility", "Lead the Change", "Context Over Control"]),
        "target_level_min": "L2",
        "target_level_max": "Executive",
        "leader_name": "Ali Naseer",
        "leader_role": "Chief Business Officer, Jazz",
        "leader_avatar": "/avatars/ali_naseer.jpg",
        "leader_quote": "A masterclass in velocity and talent density. To build a true TechCo, we must eliminate bureaucratic friction and empower frontline teams with contextual judgment.",
        "leader_voice_note_url": "/audio/leader_voice_ali.mp3",
        "leader_rating": 4.9,
        "colleague_rating": 4.85,
        "colleague_reviews_count": 64,
        "description": "Reed Hastings unpacks Netflix's revolutionary philosophy: lead with context, not control, and foster extreme talent density. Learn how eliminating expense policies and vacation approval unlocked unprecedented innovation speed.",
        "key_takeaways": json.dumps([
            "Lead with context instead of control to speed up decisions",
            "Increase talent density: one stellar performer outperforms three adequate ones",
            "Say what you really think with positive intent (The 4A Feedback Framework)",
            "Try Monday: In your next 1-on-1, share one piece of candid upward context with your lead"
        ]),
        "level": "Applied"
    },
    {
        "id": 3,
        "title": "Platform Revolution: How Networked Markets Are Transforming the Economy",
        "subtitle": "From pipelines to platforms: API ecosystems, zero marginal cost, and scale",
        "author": "Geoffrey G. Parker, Marshall W. Van Alstyne",
        "narrator": "David Marantz",
        "track_category": "Digital Ecosystem and Customer",
        "format": "Tempo Short",
        "duration_seconds": 840, # 14 mins
        "audio_url": "/audio/platform_short.mp3",
        "cover_url": "https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?auto=format&fit=crop&q=80&w=600",
        "skill_tags": json.dumps(["Platform Orchestration", "API Ecosystems", "Network Effects", "Digital Ecosystem and Customer", "Telco to TechCo"]),
        "target_level_min": "L2",
        "target_level_max": "Executive",
        "leader_name": "Kazim Mujtaba",
        "leader_role": "Chief Data & AI Officer, Jazz",
        "leader_avatar": "/avatars/kazim_mujtaba.jpg",
        "leader_quote": "Moving from pipelines to platforms is the existential shift for JazzWorld and digital fintech. Essential listening for anyone shaping our API surfaces.",
        "leader_voice_note_url": "/audio/leader_voice_kazim.mp3",
        "leader_rating": 4.92,
        "colleague_rating": 4.8,
        "colleague_reviews_count": 53,
        "description": "Understand why platform businesses beat linear pipelines every time. Explore how two-sided networks, frictionless user interactions, and open developer APIs create self-reinforcing enterprise moats in telecom and financial services.",
        "key_takeaways": json.dumps([
            "Pipelines create value through supply chains; platforms orchestrate external ecosystems",
            "Network effects create organic defensibility that capital expenditure cannot match",
            "APIs are not just tech integrations; they are revenue-bearing product surfaces",
            "Try Monday: Identify one internal service that could be exposed as a modular API"
        ]),
        "level": "Leading with AI"
    },
    {
        "id": 4,
        "title": "Atomic Habits: An Easy & Proven Way to Build Good Habits & Break Bad Ones",
        "subtitle": "Tiny changes, remarkable results: Compounding 1% improvements every single day",
        "author": "James Clear",
        "narrator": "James Clear (Original Narration)",
        "track_category": "Me at My Best",
        "format": "Tempo Short",
        "duration_seconds": 600, # 10 mins
        "audio_url": "/audio/habits_short.mp3",
        "cover_url": "https://images.unsplash.com/photo-1506126613408-eca07ce68773?auto=format&fit=crop&q=80&w=600",
        "skill_tags": json.dumps(["Habit Stacking", "Executive Productivity", "Micro-learning", "Continuous Improvement", "Me at My Best"]),
        "target_level_min": "L1",
        "target_level_max": "Executive",
        "leader_name": "Tazeen Shahid",
        "leader_role": "Chief People Officer, Jazz",
        "leader_avatar": "/avatars/14b3967d_taz.jfif",
        "leader_quote": "Compounding 15 minutes of audio learning into your daily drive translates into 60 books a year. This is the psychological foundation behind Tempo.",
        "leader_voice_note_url": "/audio/leader_voice_tazeen.mp3",
        "leader_rating": 4.95,
        "colleague_rating": 4.9,
        "colleague_reviews_count": 112,
        "description": "James Clear presents a proven framework for improving every day. Discover how habit stacking turns 'dead commute time' into the most productive cognitive investment of your week without requiring willpower.",
        "key_takeaways": json.dumps([
            "Small habits do not add up; they compound exponentially",
            "Habit Stacking formula: After [current habit], I will [new learning habit]",
            "Optimize environment cues to make audio learning frictionless",
            "Try Monday: Pair your morning commute departure with triggering your Tempo playlist"
        ]),
        "level": "Foundations"
    },
    {
        "id": 5,
        "title": "Enterprise Prompt Architecture & Context Engineering",
        "subtitle": "Design resilient system prompts, structured schemas, and cognitive guardrails",
        "author": "Andrej Karpathy & DeepMind Engineers",
        "narrator": "AI Specialist Narration",
        "track_category": "AI Fluency",
        "format": "Tempo Short",
        "duration_seconds": 660, # 11 mins
        "audio_url": "/audio/prompt_arch_short.mp3",
        "cover_url": "https://images.unsplash.com/photo-1620712943543-bcc4688e7485?auto=format&fit=crop&q=80&w=600",
        "skill_tags": json.dumps(["Prompt Engineering", "System Prompts", "RAG Workflows", "AI Guardrails", "AI Fluency"]),
        "target_level_min": "L2",
        "target_level_max": "Executive",
        "leader_name": None,
        "leader_role": None,
        "leader_avatar": None,
        "leader_quote": None,
        "leader_voice_note_url": None,
        "leader_rating": 4.8,
        "colleague_rating": 4.85,
        "colleague_reviews_count": 39,
        "description": "Move beyond conversational prompt engineering into industrial-grade system prompt architecture. Learn how few-shot schemas, step-back reasoning, and contextual anchoring eliminate hallucinations in enterprise deployments.",
        "key_takeaways": json.dumps([
            "Structured JSON outputs with strict Pydantic validation schemas",
            "Role prompting vs Few-Shot Exemplars: why examples always trump instructions",
            "Defensive prompting strategies to prevent prompt injection and data exfiltration",
            "Try Monday: Add three few-shot examples to your most frequently used internal prompt"
        ]),
        "level": "Applied"
    },
    {
        "id": 6,
        "title": "The Fearless Organization: Creating Psychological Safety",
        "subtitle": "How psychological safety in the workplace drives learning, innovation, and growth",
        "author": "Amy C. Edmondson",
        "narrator": "Amy Edmondson",
        "track_category": "Lead the Change",
        "format": "Tempo Short",
        "duration_seconds": 690, # 11.5 mins
        "audio_url": "/audio/fearless_short.mp3",
        "cover_url": "https://images.unsplash.com/photo-1552664730-d307ca884978?auto=format&fit=crop&q=80&w=600",
        "skill_tags": json.dumps(["Psychological Safety", "Vulnerability Loops", "Team Culture", "Lead the Change", "High Velocity Learning"]),
        "target_level_min": "L1",
        "target_level_max": "L3",
        "leader_name": None,
        "leader_role": None,
        "leader_avatar": None,
        "leader_quote": None,
        "leader_voice_note_url": None,
        "leader_rating": 4.75,
        "colleague_rating": 4.78,
        "colleague_reviews_count": 48,
        "description": "Harvard Business School professor Amy Edmondson explains why psychological safety is the single greatest competitive advantage in high-velocity tech transformations. Learn the exact conversational cues leaders use to surface hidden problems early.",
        "key_takeaways": json.dumps([
            "Psychological safety is not being nice; it is giving permission to speak truth to power",
            "Frame work as a learning problem, not an execution problem",
            "Acknowledge personal fallibility to invite courageous collaboration",
            "Try Monday: Open your team standup by explicitly asking: 'What are we missing here?'"
        ]),
        "level": "Foundations"
    },
    {
        "id": 7,
        "title": "Executive AI Decision Frameworks: CapEx, Risk & Speed",
        "subtitle": "Evaluating build vs buy, compute budgets, and governance in enterprise transformation",
        "author": "Harvard Business Review Strategy Board",
        "narrator": "Executive Audio Series",
        "track_category": "AI Fluency",
        "format": "Tempo Short",
        "duration_seconds": 780, # 13 mins
        "audio_url": "/audio/aidecision_short.mp3",
        "cover_url": "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&q=80&w=600",
        "skill_tags": json.dumps(["AI Governance", "Risk Assessment", "Capital Allocation", "Enterprise AI", "AI Fluency"]),
        "target_level_min": "L3",
        "target_level_max": "Executive",
        "leader_name": None,
        "leader_role": None,
        "leader_avatar": None,
        "leader_quote": None,
        "leader_voice_note_url": None,
        "leader_rating": 4.9,
        "colleague_rating": 4.88,
        "colleague_reviews_count": 27,
        "description": "A tailored briefing for senior directors and executives assessing AI initiatives. Master the economic trade-offs between closed APIs, open-weights hosting, proprietary fine-tuning, and corporate IP security boundaries.",
        "key_takeaways": json.dumps([
            "The Total Cost of Ownership (TCO) calculation for sovereign enterprise LLM hosting",
            "Data flywheel moats: why proprietary interaction telemetry is your true enterprise asset",
            "Managing compliance risk without paralyzing development velocity",
            "Try Monday: Audit your division's top 3 AI pilots against clear unit-economic ROI metrics"
        ]),
        "level": "Leading with AI"
    },
    {
        "id": 8,
        "title": "Building API-First TechCo Architecture",
        "subtitle": "Deconstructing monolithic BSS/OSS into modular microservices and partner ecosystems",
        "author": "Martin Fowler & TM Forum Fellows",
        "narrator": "Tech Audio Briefings",
        "track_category": "Digital Ecosystem and Customer",
        "format": "Tempo Short",
        "duration_seconds": 750, # 12.5 mins
        "audio_url": "/audio/apifirst_short.mp3",
        "cover_url": "https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&q=80&w=600",
        "skill_tags": json.dumps(["API Monetization", "Digital Ecosystem and Customer", "Microservices", "Cloud Native Telco", "Telco to TechCo"]),
        "target_level_min": "L1",
        "target_level_max": "Executive",
        "leader_name": None,
        "leader_role": None,
        "leader_avatar": None,
        "leader_quote": None,
        "leader_voice_note_url": None,
        "leader_rating": 4.82,
        "colleague_rating": 4.8,
        "colleague_reviews_count": 31,
        "description": "Explore the structural transition from legacy telecom operator to high-velocity technology company. Discover Open Digital Architecture (ODA), zero-touch orchestration, and monetizing network capabilities via CAMARA APIs.",
        "key_takeaways": json.dumps([
            "De-coupling consumer-facing apps from core network infrastructure",
            "Open APIs (TM Forum / CAMARA) as standardized enterprise revenue drivers",
            "Event-driven architecture for real-time customer personalization",
            "Try Monday: Review an existing workflow and identify one manual handoff to automate via API"
        ]),
        "level": "Applied"
    }
]

# Titles published through the executive upload flow (owned by Tazeen Shahid, user 3).
EXECUTIVE_UPLOADS = [
    {
        "id": 9,
        "title": "Autonomous AI Agents in Telecom",
        "subtitle": "From chatbots that answer to agents that act, safely",
        "author": "Jazz Enterprise Architecture",
        "narrator": "Tempo Studio Narration",
        "track_category": "AI Fluency",
        "format": "Tempo Short",
        "duration_seconds": 600,
        "audio_url": "/audio/ai_agents_short.mp3",
        "cover_url": "/covers/ai_agents_cover.jpg",
        "skill_tags": json.dumps(["AI Agents", "Automation", "AI Governance", "Network Operations", "GenAI Strategy"]),
        "target_level_min": "L2",
        "target_level_max": "Executive",
        "description": "What makes an AI agent different from a chatbot, where agents create value first in a telecom operator, and the three guardrails that keep them safe: least privilege, human checkpoints and full traceability.",
        "key_takeaways": json.dumps([
            "Agents pursue goals with tools; chatbots only answer questions",
            "Start with narrow, rule-clear, high-volume workflows like fault triage",
            "Least privilege, human checkpoints and audit trails keep agents safe",
            "Try Monday: list your team's three most repetitive tasks and pick one agent candidate"
        ]),
        "level": "Applied",
        "colleague_rating": 4.7,
        "colleague_reviews_count": 18,
        "uploaded_by_user_id": 3
    },
    {
        "id": 10,
        "title": "Telco Cloud Native Transformation",
        "subtitle": "Containers, microservices and automation: moving from boxes to software",
        "author": "Jazz Enterprise Cloud Architecture",
        "narrator": "Tempo Studio Narration",
        "track_category": "Digital Ecosystem and Customer",
        "format": "Tempo Short",
        "duration_seconds": 660,
        "audio_url": "/audio/cloud_native_short.mp3",
        "cover_url": "/covers/cloud_native_cover.jpg",
        "skill_tags": json.dumps(["Cloud Native Telco", "Microservices", "DevOps", "Telco to TechCo", "Observability"]),
        "target_level_min": "L1",
        "target_level_max": "Executive",
        "description": "Why the unit of change in a telecom network is moving from hardware to software, the four pillars of cloud native, and what it asks of teams and leaders beyond the technology.",
        "key_takeaways": json.dumps([
            "Containers, microservices, automation and observability are the four pillars",
            "Cloud native turns quarter-long releases into days and makes failures small",
            "Teams own services end to end, supported by blameless reviews",
            "Try Monday: measure how long a small change takes to reach production"
        ]),
        "level": "Applied",
        "colleague_rating": 4.6,
        "colleague_reviews_count": 14,
        "uploaded_by_user_id": 3
    },
    {
        "id": 11,
        "title": "Customer Obsession: Designing Journeys That Retain",
        "subtitle": "Find the frictions that quietly drive churn, and remove them",
        "author": "Jazz Customer Experience Office",
        "narrator": "Tempo Studio Narration",
        "track_category": "Digital Ecosystem and Customer",
        "format": "Tempo Short",
        "duration_seconds": 600,
        "audio_url": "/audio/customer_journeys_short.mp3",
        "cover_url": "/covers/customer_journeys_cover.jpg",
        "skill_tags": json.dumps(["Customer Experience", "Journey Mapping", "Retention", "Digital Ecosystem and Customer", "Service Design"]),
        "target_level_min": "L1",
        "target_level_max": "Executive",
        "description": "Customers leave because of patterns of small frictions, not one bad moment. Learn to map the moments that matter, design for low effort, and close the loop with real customer voices.",
        "key_takeaways": json.dumps([
            "Look at journeys end to end, the way the customer lives them",
            "Customer effort predicts loyalty better than satisfaction",
            "Share real customer verbatims with your team every week",
            "Try Monday: walk one journey yourself on your own phone and note every friction"
        ]),
        "level": "Foundations",
        "colleague_rating": 4.8,
        "colleague_reviews_count": 22,
        "uploaded_by_user_id": 3
    },
    {
        "id": 12,
        "title": "Energy, Not Time: Managing Yourself for Peak Performance",
        "subtitle": "Renew physical, emotional, mental and purpose energy",
        "author": "Jazz People & Organization",
        "narrator": "Tempo Studio Narration",
        "track_category": "Me at My Best",
        "format": "Tempo Short",
        "duration_seconds": 600,
        "audio_url": "/audio/energy_not_time_short.mp3",
        "cover_url": "/covers/energy_not_time_cover.jpg",
        "skill_tags": json.dumps(["Wellbeing", "Focus", "Resilience", "Personal Effectiveness", "Me at My Best"]),
        "target_level_min": "L1",
        "target_level_max": "Executive",
        "description": "Time is fixed but energy can be renewed. Explore the four dimensions of energy, why high performers work in sprints, and how to protect your best hours for your most important work.",
        "key_takeaways": json.dumps([
            "Manage four energies: physical, emotional, mental and purpose",
            "Ninety-minute focus sprints beat a day of fragmented busyness",
            "Schedule recovery as seriously as meetings",
            "Try Monday: block one ninety-minute, notification-free focus session"
        ]),
        "level": "Foundations",
        "colleague_rating": 4.9,
        "colleague_reviews_count": 31,
        "uploaded_by_user_id": 3
    }
]

# Listening on executive uploads so the content-insights view has an audience on first run.
UPLOAD_ACTIVITY = [
    {"user_id": 1, "track_id": 9, "total_seconds_listened": 600.0, "completed": True, "checkpoint_passed": True, "checkpoint_score": 3,
     "tempo_note": "Agents need a narrow job and a human checkpoint before anything irreversible.",
     "try_monday_action": "Shortlist SIM-swap verification as our first agent pilot."},
    {"user_id": 2, "track_id": 9, "total_seconds_listened": 380.0},
    {"user_id": 1, "track_id": 10, "total_seconds_listened": 420.0},
    {"user_id": 2, "track_id": 10, "total_seconds_listened": 660.0, "completed": True, "checkpoint_passed": True, "checkpoint_score": 2},
    {"user_id": 2, "track_id": 11, "total_seconds_listened": 250.0},
    {"user_id": 1, "track_id": 12, "total_seconds_listened": 600.0, "completed": True, "checkpoint_passed": True, "checkpoint_score": 3,
     "tempo_note": "Protect the first 90 minutes of the day for deep work.",
     "try_monday_action": "Block 9:00 to 10:30 on Mondays as a no-meetings focus sprint."},
]

def seed_executive_uploads(session: Session):
    """Upsert the executive-uploaded titles and their sample listening activity."""
    for item in EXECUTIVE_UPLOADS:
        track = session.get(AudioTrack, item["id"])
        if not track:
            session.add(AudioTrack(**item))
        else:
            # Clear leader fields left over from earlier test uploads
            for k in ("leader_name", "leader_role", "leader_avatar", "leader_quote", "leader_voice_note_url"):
                setattr(track, k, None)
            for k, v in item.items():
                setattr(track, k, v)
            session.add(track)
    session.flush()

    for a in UPLOAD_ACTIVITY:
        progress = session.exec(
            select(UserTrackProgress).where(UserTrackProgress.user_id == a["user_id"], UserTrackProgress.track_id == a["track_id"])
        ).first()
        if not progress:
            progress = UserTrackProgress(user_id=a["user_id"], track_id=a["track_id"])
        progress.total_seconds_listened = max(progress.total_seconds_listened or 0, a["total_seconds_listened"])
        progress.last_position_seconds = a["total_seconds_listened"]
        if a.get("completed"):
            progress.completed = True
            progress.verified_listened_badge = True
            progress.checkpoint_passed = a.get("checkpoint_passed", False)
            progress.checkpoint_score = a.get("checkpoint_score")
            progress.tempo_note = a.get("tempo_note") or progress.tempo_note
            progress.try_monday_action = a.get("try_monday_action") or progress.try_monday_action
        session.add(progress)
    session.commit()

# Each endorsing leader owns the title they championed, so it shows under "My content".
LEADER_OWNED_TRACKS = {1: 4, 2: 5, 3: 6, 4: 3}  # track_id -> user_id

# Listening history for the leader profiles: (track_id, minutes, completed, takeaway, try_monday)
LEADER_ACTIVITY = {
    4: [  # Aamir Ibrahim
        (7, 236.0, True, "Stage AI investments as options: small bets, clear kill criteria, fast scale-up.",
         "Add a one-page risk and reversibility check to every AI business case this quarter."),
        (9, 198.0, True, "Agents should start in the NOC where rules are clear and impact is measurable.",
         "Ask the CTO office for one agent pilot proposal with a human checkpoint built in."),
        (6, 172.0, True, "Leaders go first: admitting what I do not know makes it safe for others.",
         "Open Monday's leadership huddle by sharing one decision I got wrong and what I learned."),
        (10, 78.0, False, None, None),
    ],
    5: [  # Ali Naseer
        (11, 214.0, True, "Effort, not delight, predicts loyalty: remove steps before adding features.",
         "Walk the prepaid recharge journey on my own phone and log every friction."),
        (4, 168.0, True, "Make the good habit obvious and easy: environment beats willpower.",
         "Block the first 20 minutes of my commute for Tempo instead of email."),
        (2, 134.0, False, None, None),
        (12, 46.0, False, None, None),
    ],
    6: [  # Kazim Mujtaba
        (5, 264.0, True, "Few-shot examples and strict output schemas cut hallucinations more than longer prompts.",
         "Publish a shared prompt template library for the data science guild."),
        (9, 242.0, True, "Least privilege and full traceability are non-negotiable for production agents.",
         "Define an audit-log standard for every agent our team deploys."),
        (8, 196.0, True, "Expose network capabilities as products: APIs are the new distribution channel.",
         "Shortlist two CAMARA APIs we could monetise with enterprise partners."),
        (1, 210.0, True, "Treat AI as a co-worker that needs clear direction and constant review.",
         "Run Monday's analytics stand-up with an AI-drafted summary we critique together."),
    ],
}

def seed_leader_activity(session: Session):
    """Give the leader profiles ownership of their endorsed titles and a listening history."""
    for track_id, owner_id in LEADER_OWNED_TRACKS.items():
        track = session.get(AudioTrack, track_id)
        if track and track.uploaded_by_user_id is None:
            track.uploaded_by_user_id = owner_id
            session.add(track)

    for user_id, rows in LEADER_ACTIVITY.items():
        user = session.get(User, user_id)
        if not user:
            continue
        has_sessions = session.exec(select(ListeningSession).where(ListeningSession.user_id == user_id)).first()
        for track_id, minutes, completed, note, action in rows:
            track = session.get(AudioTrack, track_id)
            if not track:
                continue
            if not has_sessions:
                session.add(ListeningSession(
                    user_id=user_id, track_id=track_id, accumulated_minutes=minutes,
                    active_seconds=minutes * 60, speed_multiplier=1.0, is_active=False
                ))
            progress = session.exec(
                select(UserTrackProgress).where(UserTrackProgress.user_id == user_id, UserTrackProgress.track_id == track_id)
            ).first() or UserTrackProgress(user_id=user_id, track_id=track_id)
            listened = float(track.duration_seconds) if completed else round(track.duration_seconds * 0.45)
            progress.total_seconds_listened = max(progress.total_seconds_listened or 0, listened)
            progress.last_position_seconds = progress.total_seconds_listened
            if completed:
                progress.completed = True
                progress.verified_listened_badge = True
                progress.checkpoint_passed = True
                progress.checkpoint_score = 3
                progress.tempo_note = note
                progress.try_monday_action = action
            session.add(progress)
        if not has_sessions:
            # Hours logged must equal the session total, which the heartbeat recomputes from.
            user.audio_hours_logged = round(sum(r[1] for r in rows) / 60, 2)
            session.add(user)
    session.commit()

SAMPLE_ENDORSEMENTS = [
    {
        "track_id": 1,
        "leader_id": 101,
        "leader_name": "Aamir Ibrahim",
        "leader_role": "Chief Executive Officer, Jazz",
        "leader_avatar": "/avatars/aamir_ibrahim.jpg",
        "voice_note_url": "/audio/leader_voice_aamir.mp3",
        "rating": 4.95,
        "written_verdict": "AI isn't coming; it's already here in every department. This is the practical playbook on how every leader at Jazz must pair up with AI to multiply their thinking, not be replaced.",
        "recommended_for_roles": json.dumps(["Product Managers", "Department Heads", "Strategy Leads", "Transformation Leads"])
    },
    {
        "track_id": 2,
        "leader_id": 102,
        "leader_name": "Ali Naseer",
        "leader_role": "Chief Business Officer, Jazz",
        "leader_avatar": "/avatars/ali_naseer.jpg",
        "voice_note_url": "/audio/leader_voice_ali.mp3",
        "rating": 4.9,
        "written_verdict": "A masterclass in velocity and talent density. To build a true TechCo, we must eliminate bureaucratic friction and empower frontline teams with contextual judgment.",
        "recommended_for_roles": json.dumps(["People Managers", "Team Leads", "Directors", "Operations Leads"])
    },
    {
        "track_id": 3,
        "leader_id": 103,
        "leader_name": "Kazim Mujtaba",
        "leader_role": "Chief Data & AI Officer, Jazz",
        "leader_avatar": "/avatars/kazim_mujtaba.jpg",
        "voice_note_url": "/audio/leader_voice_kazim.mp3",
        "rating": 4.92,
        "written_verdict": "Moving from pipelines to platforms is the existential shift for JazzWorld and digital fintech. Essential listening for anyone shaping our API surfaces.",
        "recommended_for_roles": json.dumps(["Solutions Architects", "Product Owners", "Data Scientists", "Engineers"])
    },
    {
        "track_id": 4,
        "leader_id": 104,
        "leader_name": "Tazeen Shahid",
        "leader_role": "Chief People Officer, Jazz",
        "leader_avatar": "/avatars/14b3967d_taz.jfif",
        "voice_note_url": "/audio/leader_voice_tazeen.mp3",
        "rating": 4.95,
        "written_verdict": "Compounding 15 minutes of audio learning into your daily drive translates into 60 books a year. This is the psychological foundation behind Tempo.",
        "recommended_for_roles": json.dumps(["All Jazz Employees", "Executive Trainees", "Team Leads"])
    }
]

def seed_database(session: Session, wipe_all: bool = False):
    """Seed initial corporate catalogue, executive endorsements, and user profile."""
    # Check if tracks already exist
    existing_tracks = session.exec(select(AudioTrack)).all()
    if existing_tracks and not wipe_all:
        return

    # Demo profiles: L1, L4 and four executives (the leaders who endorse titles)
    users_to_seed = [
        {
            "id": 1,
            "name": "Alyan Naqvi",
            "role": "AI Engineer",
            "department": "People & Organization",
            "org_level": "L1",
            "annual_hours_cap": 20.0,
            "annual_target_hours": 40.0,
            "max_audio_cap_pct": 0.50,
            "audio_hours_logged": 8.5,
            "email": "alyan.naqvi@jazz.com.pk",
            "avatar": "/avatars/852b70d0_pfp.png"
        },
        {
            "id": 2,
            "name": "Waleed Khawar",
            "role": "Manager - Applied AI Focus",
            "department": "People & Organization",
            "org_level": "L4",
            "annual_hours_cap": 20.0,
            "annual_target_hours": 40.0,
            "max_audio_cap_pct": 0.50,
            "audio_hours_logged": 14.2,
            "email": "waleed.khawar@jazz.com.pk",
            "avatar": "/avatars/d980ed5b_wk.jfif"
        },
        {
            "id": 3,
            "name": "Tazeen Shahid",
            "role": "Executive / Chief People Officer",
            "department": "People & Organization",
            "org_level": "Executive",
            "annual_hours_cap": 20.0,
            "annual_target_hours": 40.0,
            "max_audio_cap_pct": 0.50,
            "audio_hours_logged": 19.5,
            "email": "tazeen.shahid@jazz.com.pk",
            "avatar": "/avatars/14b3967d_taz.jfif"
        },
        {
            "id": 4,
            "name": "Aamir Ibrahim",
            "role": "Chief Executive Officer, Jazz",
            "department": "Executive Leadership",
            "org_level": "Executive",
            "annual_hours_cap": 20.0,
            "annual_target_hours": 40.0,
            "max_audio_cap_pct": 0.50,
            "audio_hours_logged": 0.0,
            "email": "aamir.ibrahim@jazz.com.pk",
            "avatar": "/avatars/aamir_ibrahim.jpg"
        },
        {
            "id": 5,
            "name": "Ali Naseer",
            "role": "Chief Business Officer, Jazz",
            "department": "Commercial",
            "org_level": "Executive",
            "annual_hours_cap": 20.0,
            "annual_target_hours": 40.0,
            "max_audio_cap_pct": 0.50,
            "audio_hours_logged": 0.0,
            "email": "ali.naseer@jazz.com.pk",
            "avatar": "/avatars/ali_naseer.jpg"
        },
        {
            "id": 6,
            "name": "Kazim Mujtaba",
            "role": "Chief Data & AI Officer, Jazz",
            "department": "Data & AI",
            "org_level": "Executive",
            "annual_hours_cap": 20.0,
            "annual_target_hours": 40.0,
            "max_audio_cap_pct": 0.50,
            "audio_hours_logged": 0.0,
            "email": "kazim.mujtaba@jazz.com.pk",
            "avatar": "/avatars/kazim_mujtaba.jpg"
        }
    ]

    for u_info in users_to_seed:
        u = session.get(User, u_info["id"])
        if not u:
            u = User(**u_info)
            session.add(u)
        else:
            for k, v in u_info.items():
                setattr(u, k, v)
            session.add(u)
    session.flush()

    # Insert Audio Tracks
    for item in SAMPLE_TRACKS:
        track = session.get(AudioTrack, item["id"])
        if not track:
            track = AudioTrack(**item)
            session.add(track)
        else:
            for k, v in item.items():
                setattr(track, k, v)
            session.add(track)
    session.flush()

    # Insert Leader Endorsements
    for end_data in SAMPLE_ENDORSEMENTS:
        existing_end = session.exec(
            select(LeaderEndorsement).where(LeaderEndorsement.track_id == end_data["track_id"])
        ).first()
        if not existing_end:
            endorsement = LeaderEndorsement(**end_data)
            session.add(endorsement)
        else:
            for k, v in end_data.items():
                setattr(existing_end, k, v)
            session.add(existing_end)
    session.flush()

    # Seed UserTrackProgress for Track 1 & Track 5 so the recommendation engine has initial completed history
    p1 = session.exec(select(UserTrackProgress).where(UserTrackProgress.user_id == 1, UserTrackProgress.track_id == 1)).first()
    if not p1:
        p1 = UserTrackProgress(
            user_id=1,
            track_id=1,
            total_seconds_listened=630.0,
            completed=True,
            verified_listened_badge=True,
            checkpoint_passed=True,
            checkpoint_score=3,
            tempo_note="Collaborate with AI as a thought coach rather than a search engine.",
            try_monday_action="Draft the Q3 Digital Products roadmap memo using an iterative Centaur LLM loop.",
            last_position_seconds=630.0
        )
        session.add(p1)

    p5 = session.exec(select(UserTrackProgress).where(UserTrackProgress.user_id == 1, UserTrackProgress.track_id == 5)).first()
    if not p5:
        p5 = UserTrackProgress(
            user_id=1,
            track_id=5,
            total_seconds_listened=660.0,
            completed=True,
            verified_listened_badge=True,
            checkpoint_passed=True,
            checkpoint_score=3,
            tempo_note="Few-shot exemplars yield 4x higher structural consistency than verbose instructions.",
            try_monday_action="Embed 3 golden response examples in our enterprise chatbot prompt schema.",
            last_position_seconds=660.0
        )
        session.add(p5)

    # Seed initial ListeningSession records (e.g. 13.8 hours = 828 minutes)
    sess1 = session.exec(select(ListeningSession).where(ListeningSession.user_id == 1)).first()
    if not sess1:
        sess1 = ListeningSession(
            user_id=1,
            track_id=1,
            accumulated_minutes=420.0, # 7.0 hours
            active_seconds=25200.0,
            speed_multiplier=1.0,
            is_active=False
        )
        sess2 = ListeningSession(
            user_id=1,
            track_id=5,
            accumulated_minutes=408.0, # 6.8 hours -> Total 13.8 hours logged
            active_seconds=24480.0,
            speed_multiplier=1.0,
            is_active=False
        )
        session.add(sess1)
        session.add(sess2)

    session.commit()
    seed_executive_uploads(session)
    seed_leader_activity(session)
    print("Database successfully seeded with tracks, endorsements, user history, and telemetry sessions!")
