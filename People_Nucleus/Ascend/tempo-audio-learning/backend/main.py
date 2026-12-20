import os
import json
from typing import Optional, List, Dict, Any
from datetime import datetime, timezone
from fastapi import FastAPI, Depends, HTTPException, Query, UploadFile, File, Form
from fastapi.staticfiles import StaticFiles
import uuid
import shutil
from fastapi.middleware.cors import CORSMiddleware
from sqlmodel import SQLModel, Session, select, func

from database import engine, create_db_and_tables, wipe_and_recreate_db, get_session
from models import (
    User, AudioTrack, LeaderEndorsement, ListeningSession, UserTrackProgress, TelemetryLog,
    TelemetryHeartbeat, CheckpointQuestion, CheckpointSubmit, ResetDemoRequest
)
from seed_data import seed_database
from gemini_service import get_checkpoint_questions

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

app = FastAPI(
    title="Tempo by JazzWorld API",
    description="Backend API for Tempo Screen-Free Corporate Audio Learning Platform with AI Recommendations and 50% Audio Cap Telemetry",
    version="2.0.0"
)

# Enable CORS for frontend Vite dev server (port 5173, etc.)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount frontend public static directories for direct access
frontend_public = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "frontend", "public"))
if os.path.exists(frontend_public):
    app.mount("/public", StaticFiles(directory=frontend_public), name="public")
    audio_dir = os.path.join(frontend_public, "audio")
    covers_dir = os.path.join(frontend_public, "covers")
    avatars_dir = os.path.join(frontend_public, "avatars")
    os.makedirs(audio_dir, exist_ok=True)
    os.makedirs(covers_dir, exist_ok=True)
    os.makedirs(avatars_dir, exist_ok=True)
    app.mount("/audio", StaticFiles(directory=audio_dir), name="audio")
    app.mount("/covers", StaticFiles(directory=covers_dir), name="covers")
    app.mount("/avatars", StaticFiles(directory=avatars_dir), name="avatars")

LEVEL_HIERARCHY = {
    "L1": 1,
    "L2": 2,
    "L3": 3,
    "L4": 4,
    "Executive": 5
}

# Leaders who are not platform users still need a real headshot.
LEADER_AVATARS = {
    "Aamir Ibrahim": "/avatars/aamir_ibrahim.jpg",
    "Ali Naseer": "/avatars/ali_naseer.jpg",
    "Kazim Mujtaba": "/avatars/kazim_mujtaba.jpg",
}

def leader_avatar_map(session: Session) -> Dict[str, str]:
    """Leader name -> avatar. A leader who is also a user always shows their own profile photo."""
    avatars = dict(LEADER_AVATARS)
    for u in session.exec(select(User)).all():
        if u.name and u.avatar:
            avatars[u.name] = u.avatar
    return avatars

@app.on_event("startup")
def on_startup():
    create_db_and_tables()
    with Session(engine) as session:
        seed_database(session)

@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "app": "Tempo by JazzWorld",
        "version": "2.0.0",
        "timestamp": datetime.now(timezone.utc).isoformat()
    }

# ==============================================================================
# TRACK CATALOGUE
# ==============================================================================
@app.get("/api/tracks")
def get_tracks(
    category: Optional[str] = None,
    format: Optional[str] = None,
    leader_only: Optional[bool] = False,
    search: Optional[str] = None,
    user_id: int = 1,
    session: Session = Depends(get_session)
):
    query = select(AudioTrack)
    if category and category != "All":
        query = query.where(AudioTrack.track_category == category)
    if format and format != "All":
        query = query.where(AudioTrack.format == format)
    if leader_only:
        query = query.where(AudioTrack.leader_name != None)
    
    tracks = session.exec(query).all()
    avatars = leader_avatar_map(session)

    # User progress map
    user_progress_map = {}
    if user_id:
        progress_items = session.exec(
            select(UserTrackProgress).where(UserTrackProgress.user_id == user_id)
        ).all()
        for p in progress_items:
            user_progress_map[p.track_id] = p

    # Endorsements map
    endorsements = session.exec(select(LeaderEndorsement)).all()
    endorsement_map = {e.track_id: e for e in endorsements}

    results = []
    for t in tracks:
        if search:
            q = search.lower()
            if not (q in t.title.lower() or q in (t.author or "").lower() or q in (t.leader_name or "").lower() or q in (t.description or "").lower()):
                continue

        p = user_progress_map.get(t.id)
        endorsement = endorsement_map.get(t.id)
        
        skill_tags_list = []
        try:
            skill_tags_list = json.loads(t.skill_tags) if t.skill_tags else []
        except:
            skill_tags_list = []

        results.append({
            "id": t.id,
            "title": t.title,
            "subtitle": t.subtitle,
            "author": t.author,
            "narrator": t.narrator,
            "track_category": t.track_category,
            "format": t.format,
            "duration_seconds": t.duration_seconds,
            "duration_display": f"{t.duration_seconds // 60}m {t.duration_seconds % 60}s" if t.duration_seconds < 3600 else f"{t.duration_seconds // 3600}h {(t.duration_seconds % 3600) // 60}m",
            "audio_url": t.audio_url,
            "cover_url": t.cover_url,
            "skill_tags": skill_tags_list,
            "target_level_min": t.target_level_min,
            "target_level_max": t.target_level_max,
            "leader_name": endorsement.leader_name if endorsement else t.leader_name,
            "leader_role": endorsement.leader_role if endorsement else t.leader_role,
            "leader_avatar": avatars.get(endorsement.leader_name if endorsement else t.leader_name) or (endorsement.leader_avatar if endorsement else t.leader_avatar),
            "leader_quote": endorsement.written_verdict if endorsement else t.leader_quote,
            "leader_voice_note_url": endorsement.voice_note_url if endorsement else t.leader_voice_note_url,
            "leader_rating": endorsement.rating if endorsement else t.leader_rating,
            "colleague_rating": t.colleague_rating,
            "colleague_reviews_count": t.colleague_reviews_count,
            "description": t.description,
            "level": t.level,
            "is_leader_pick": (endorsement is not None) or (t.leader_name is not None),
            "uploaded_by_user_id": t.uploaded_by_user_id,
            "leader_endorsement": {
                "id": endorsement.id,
                "leader_name": endorsement.leader_name,
                "leader_role": endorsement.leader_role,
                "leader_avatar": avatars.get(endorsement.leader_name) or endorsement.leader_avatar,
                "voice_note_url": endorsement.voice_note_url,
                "rating": endorsement.rating,
                "written_verdict": endorsement.written_verdict,
                "recommended_for_roles": json.loads(endorsement.recommended_for_roles) if endorsement.recommended_for_roles else []
            } if endorsement else None,
            "progress": {
                "total_seconds_listened": p.total_seconds_listened if p else 0,
                "completed": p.completed if p else False,
                "verified_badge": p.verified_listened_badge if p else False,
                "checkpoint_passed": p.checkpoint_passed if p else False,
                "last_position_seconds": p.last_position_seconds if p else 0,
                "tempo_note": (p.tempo_note or p.tunedin_note) if p else None,
                "tunedin_note": (p.tempo_note or p.tunedin_note) if p else None,
                "try_monday_action": p.try_monday_action if p else None
            }
        })

    return results

# ==============================================================================
# TASK 2: AI RECOMMENDATION ENGINE (scikit-learn Cosine Similarity)
# ==============================================================================
@app.get("/api/executive/{user_id}/content-insights")
def get_content_insights(user_id: int, session: Session = Depends(get_session)):
    """Listening analytics for every title an executive has uploaded: reach, time listened,
    completions and checkpoint results, plus a per-listener breakdown."""
    user = session.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.org_level != "Executive":
        raise HTTPException(status_code=403, detail="Content insights are available to executives only.")

    tracks = session.exec(select(AudioTrack).where(AudioTrack.uploaded_by_user_id == user_id)).all()
    users_by_id = {u.id: u for u in session.exec(select(User)).all()}

    items = []
    all_listeners = set()
    total_seconds = 0.0
    total_completions = 0
    for t in tracks:
        rows = session.exec(
            select(UserTrackProgress).where(
                UserTrackProgress.track_id == t.id,
                UserTrackProgress.user_id != user_id,  # an author listening to their own title is not audience
                UserTrackProgress.total_seconds_listened > 0,
            )
        ).all()
        listeners = []
        for r in sorted(rows, key=lambda r: r.total_seconds_listened, reverse=True):
            u = users_by_id.get(r.user_id)
            listeners.append({
                "user_id": r.user_id,
                "name": u.name if u else f"User {r.user_id}",
                "avatar": u.avatar if u else None,
                "org_level": u.org_level if u else None,
                "minutes_listened": round(r.total_seconds_listened / 60, 1),
                "progress_pct": min(100, round(r.total_seconds_listened / max(t.duration_seconds, 1) * 100)),
                "completed": bool(r.completed),
                "checkpoint_passed": bool(r.checkpoint_passed),
                "last_listened": r.updated_at.isoformat() if r.updated_at else None,
            })
        seconds = sum(r.total_seconds_listened for r in rows)
        completions = sum(1 for r in rows if r.completed)
        passed = [r for r in rows if r.checkpoint_passed]
        all_listeners.update(r.user_id for r in rows)
        total_seconds += seconds
        total_completions += completions
        items.append({
            "id": t.id,
            "title": t.title,
            "cover_url": t.cover_url,
            "track_category": t.track_category,
            "duration_seconds": t.duration_seconds,
            "listeners": len(rows),
            "minutes_listened": round(seconds / 60, 1),
            "completions": completions,
            "completion_rate": round(completions / len(rows) * 100) if rows else 0,
            "checkpoint_passes": len(passed),
            "avg_checkpoint_score": round(sum(r.checkpoint_score or 0 for r in passed) / len(passed), 1) if passed else None,
            "listener_details": listeners,
        })

    items.sort(key=lambda i: i["minutes_listened"], reverse=True)
    return {
        "summary": {
            "titles_published": len(tracks),
            "unique_listeners": len(all_listeners),
            "hours_listened": round(total_seconds / 3600, 2),
            "completions": total_completions,
        },
        "tracks": items,
    }

@app.get("/api/recommendations/{user_id}")
def get_user_recommendations(user_id: int, session: Session = Depends(get_session)):
    """
    Cosine Similarity Recommendation Engine (scikit-learn):
    1. Filter out tracks where user's org_level falls outside target_level_min/max.
    2. Vectorize user completed track skill_tags against candidate catalogue skill_tags.
    3. Apply 15% boost to tracks with a LeaderEndorsement to prioritize executive picks.
    4. Return top 4 recommended tracks.
    """
    user = session.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    avatars = leader_avatar_map(session)
    user_level = user.org_level or "L2"
    user_rank = LEVEL_HIERARCHY.get(user_level, 2)

    # 1. Retrieve all candidate tracks and filter by org_level suitability
    all_tracks = session.exec(select(AudioTrack)).all()
    eligible_tracks = []
    for t in all_tracks:
        min_rank = LEVEL_HIERARCHY.get(t.target_level_min, 1)
        max_rank = LEVEL_HIERARCHY.get(t.target_level_max, LEVEL_HIERARCHY["Executive"])
        if min_rank <= user_rank <= max_rank:
            eligible_tracks.append(t)

    if not eligible_tracks:
        eligible_tracks = all_tracks # Fallback if filters are strict

    # 2. Extract user's completed skill tags
    completed_progress = session.exec(
        select(UserTrackProgress).where(
            UserTrackProgress.user_id == user.id,
            (UserTrackProgress.completed == True) | (UserTrackProgress.checkpoint_passed == True)
        )
    ).all()

    completed_track_ids = {p.track_id for p in completed_progress}
    user_skills = []

    for p in completed_progress:
        tr = session.get(AudioTrack, p.track_id)
        if tr and tr.skill_tags:
            try:
                tags = json.loads(tr.skill_tags)
                user_skills.extend(tags)
            except:
                pass

    # Build user query document
    if user_skills:
        user_query_text = " ".join(user_skills) + f" {user.department} {user.role} {user.org_level}"
    else:
        user_query_text = f"Generative AI Fluency LLM Collaboration Prompt Engineering {user.department} {user.role} {user.org_level} Product Strategy Leadership"

    # Build candidate track texts
    candidate_texts = []
    for t in eligible_tracks:
        tags_str = ""
        try:
            tags = json.loads(t.skill_tags) if t.skill_tags else []
            tags_str = " ".join(tags)
        except:
            tags_str = ""
        candidate_texts.append(f"{tags_str} {t.title} {t.subtitle} {t.track_category} {t.description}")

    # Compute Cosine Similarity using scikit-learn
    corpus = [user_query_text] + candidate_texts
    vectorizer = TfidfVectorizer(stop_words='english')
    tfidf_matrix = vectorizer.fit_transform(corpus)

    user_vector = tfidf_matrix[0:1]
    candidate_vectors = tfidf_matrix[1:]

    raw_scores = cosine_similarity(user_vector, candidate_vectors)[0]

    # Fetch all endorsements for 15% Boost
    endorsements = session.exec(select(LeaderEndorsement)).all()
    endorsement_map = {e.track_id: e for e in endorsements}

    scored_candidates = []
    for i, t in enumerate(eligible_tracks):
        raw_score = float(raw_scores[i])
        has_endorsement = t.id in endorsement_map or t.leader_name is not None
        
        # Boost rule: 15% boost for LeaderEndorsement
        boost_multiplier = 1.15 if has_endorsement else 1.0
        final_score = raw_score * boost_multiplier

        # Favor uncompleted tracks slightly for "Next Step" recommendations
        is_completed = t.id in completed_track_ids
        if not is_completed:
            final_score += 0.05

        match_pct = min(99, max(68, int(final_score * 100) if final_score > 0 else 75))
        endorsement = endorsement_map.get(t.id)

        try:
            tags = json.loads(t.skill_tags) if t.skill_tags else []
        except:
            tags = []

        scored_candidates.append({
            "track": t,
            "final_score": final_score,
            "raw_score": raw_score,
            "has_endorsement": has_endorsement,
            "endorsement": endorsement,
            "match_pct": match_pct,
            "skill_tags": tags,
            "is_completed": is_completed
        })

    # Sort descending by boosted final score
    scored_candidates.sort(key=lambda x: x["final_score"], reverse=True)

    # Return top 4
    top_4 = scored_candidates[:4]
    
    results = []
    for item in top_4:
        t = item["track"]
        e = item["endorsement"]
        results.append({
            "id": t.id,
            "title": t.title,
            "subtitle": t.subtitle,
            "author": t.author,
            "track_category": t.track_category,
            "format": t.format,
            "duration_seconds": t.duration_seconds,
            "duration_display": f"{t.duration_seconds // 60}m {t.duration_seconds % 60}s",
            "audio_url": t.audio_url,
            "cover_url": t.cover_url,
            "skill_tags": item["skill_tags"],
            "target_level_min": t.target_level_min,
            "target_level_max": t.target_level_max,
            "similarity_score": round(item["final_score"], 4),
            "match_pct": item["match_pct"],
            "is_completed": item["is_completed"],
            "is_leader_pick": item["has_endorsement"],
            "leader_name": e.leader_name if e else t.leader_name,
            "leader_role": e.leader_role if e else t.leader_role,
            "leader_avatar": avatars.get(e.leader_name if e else t.leader_name) or (e.leader_avatar if e else t.leader_avatar),
            "leader_quote": e.written_verdict if e else t.leader_quote,
            "leader_voice_note_url": e.voice_note_url if e else t.leader_voice_note_url,
            "leader_endorsement": {
                "leader_name": e.leader_name,
                "leader_role": e.leader_role,
                "leader_avatar": avatars.get(e.leader_name) or e.leader_avatar,
                "voice_note_url": e.voice_note_url,
                "rating": e.rating,
                "written_verdict": e.written_verdict,
                "recommended_for_roles": json.loads(e.recommended_for_roles) if e.recommended_for_roles else []
            } if e else None
        })

    return {
        "user_id": user.id,
        "user_name": user.name,
        "role": user.role,
        "org_level": user.org_level,
        "department": user.department,
        "avatar": user.avatar,
        "audio_hours_logged": user.audio_hours_logged,
        "annual_hours_cap": user.annual_hours_cap,
        "recommendations": results
    }

# ==============================================================================
# TASK 3: TELEMETRY HEARTBEAT & 50% ANNUAL AUDIO CAP CREDITING
# ==============================================================================
@app.post("/api/telemetry/heartbeat")
def ingest_telemetry_heartbeat(
    payload: TelemetryHeartbeat,
    session: Session = Depends(get_session)
):
    """
    Heartbeat pinged every 30 seconds by active playback.
    Calculates total accumulated_minutes for the year across all ListeningSessions.
    Enforces compliance annual_hours_cap (20.0 hours / 50% cap).
    When exceeded, returns cap_reached: true to display UI warning.
    """
    user = session.get(User, payload.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    track = session.get(AudioTrack, payload.track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")

    speed_mult = max(1.0, float(payload.speed_multiplier))
    active_seconds = float(payload.active_seconds)
    chunk_simulated_seconds = active_seconds * speed_mult
    chunk_minutes = chunk_simulated_seconds / 60.0

    # 1. Update or create ListeningSession
    listening_session = None
    if payload.session_id:
        listening_session = session.get(ListeningSession, payload.session_id)
    
    if not listening_session:
        # Check if an active session exists for this user and track
        listening_session = session.exec(
            select(ListeningSession).where(
                ListeningSession.user_id == user.id,
                ListeningSession.track_id == track.id,
                ListeningSession.is_active == True
            )
        ).first()

    if not listening_session:
        listening_session = ListeningSession(
            user_id=user.id,
            track_id=track.id,
            accumulated_minutes=0.0,
            active_seconds=0.0,
            speed_multiplier=speed_mult,
            is_active=True
        )
        session.add(listening_session)
        session.flush()

    listening_session.accumulated_minutes += chunk_minutes
    listening_session.active_seconds += chunk_simulated_seconds
    listening_session.last_heartbeat_at = datetime.now(timezone.utc)
    listening_session.speed_multiplier = speed_mult
    session.add(listening_session)

    # 2. Calculate user's total accumulated_minutes for the year across all sessions
    total_minutes_query = session.exec(
        select(func.sum(ListeningSession.accumulated_minutes)).where(ListeningSession.user_id == user.id)
    ).one()
    total_minutes = float(total_minutes_query or 0.0)
    total_hours = total_minutes / 60.0

    # 3. 50% Compliance Cap Evaluation
    annual_hours_cap = user.annual_hours_cap or 20.0
    cap_reached = total_hours >= annual_hours_cap

    if cap_reached:
        user.audio_hours_logged = annual_hours_cap
    else:
        user.audio_hours_logged = round(total_hours, 2)
    session.add(user)

    # 4. Update UserTrackProgress
    progress = session.exec(
        select(UserTrackProgress).where(
            UserTrackProgress.user_id == user.id,
            UserTrackProgress.track_id == track.id
        )
    ).first()

    if not progress:
        progress = UserTrackProgress(
            user_id=user.id,
            track_id=track.id,
            total_seconds_listened=0.0,
            completed=False,
            last_position_seconds=payload.current_position
        )
        session.add(progress)

    progress.total_seconds_listened += chunk_simulated_seconds
    progress.last_position_seconds = payload.current_position
    progress.updated_at = datetime.now(timezone.utc)

    if progress.total_seconds_listened >= (track.duration_seconds * 0.9):
        progress.completed = True
    session.add(progress)

    session.commit()

    return {
        "status": "recorded",
        "user_id": user.id,
        "track_id": track.id,
        "session_id": listening_session.id,
        "session_accumulated_minutes": round(listening_session.accumulated_minutes, 2),
        "total_accumulated_minutes": round(total_minutes, 2),
        "total_hours_logged": round(user.audio_hours_logged, 2),
        "annual_hours_cap": annual_hours_cap,
        "cap_reached": cap_reached,
        "cap_percentage": round(min(100.0, (total_hours / annual_hours_cap) * 100.0), 1),
        "message": "Annual compliance audio cap reached (50% max). Further listening will not credit toward compliance hours." if cap_reached else "Active heartbeat logged."
    }

# ==============================================================================
# USER PROFILE & CREDITING
# ==============================================================================
class UserUpdateProfile(SQLModel):
    user_id: int
    name: Optional[str] = None
    role: Optional[str] = None
    department: Optional[str] = None
    email: Optional[str] = None
    avatar: Optional[str] = None
    annual_target_hours: Optional[float] = None
    org_level: Optional[str] = None

@app.put("/api/user/profile")
@app.post("/api/user/update-profile")
def update_user_profile(payload: UserUpdateProfile, session: Session = Depends(get_session)):
    user = session.get(User, payload.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
        
    if payload.name is not None and payload.name.strip():
        user.name = payload.name.strip()
    if payload.role is not None and payload.role.strip():
        user.role = payload.role.strip()
    if payload.department is not None and payload.department.strip():
        user.department = payload.department.strip()
    if payload.email is not None and payload.email.strip():
        user.email = payload.email.strip()
    if payload.avatar is not None and payload.avatar.strip():
        user.avatar = payload.avatar.strip()
    if payload.annual_target_hours is not None and payload.annual_target_hours > 0:
        user.annual_target_hours = payload.annual_target_hours
        user.annual_hours_cap = payload.annual_target_hours * (user.max_audio_cap_pct or 0.50)
    if payload.org_level is not None and payload.org_level in LEVEL_HIERARCHY:
        user.org_level = payload.org_level
        
    session.add(user)
    session.commit()
    session.refresh(user)
    
    return {
        "success": True,
        "message": "User profile successfully updated!",
        "user": user
    }

@app.get("/api/user/profile")
def get_user_profile(user_id: int = 1, session: Session = Depends(get_session)):
    user = session.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    progress_items = session.exec(
        select(UserTrackProgress).where(UserTrackProgress.user_id == user.id)
    ).all()

    completed_titles = len([p for p in progress_items if p.completed])
    verified_badges_count = len([p for p in progress_items if p.verified_listened_badge])

    annual_hours_cap = user.annual_hours_cap or 20.0
    cap_percentage = min(100.0, (user.audio_hours_logged / annual_hours_cap) * 100.0)

    notes = []
    for p in progress_items:
        note_val = p.tempo_note or p.tunedin_note
        if note_val or p.try_monday_action:
            track = session.get(AudioTrack, p.track_id)
            notes.append({
                "track_id": p.track_id,
                "track_title": track.title if track else "Audio Track",
                "track_category": track.track_category if track else "General",
                "leader_name": track.leader_name if track else None,
                "tempo_note": note_val,
                "tunedin_note": note_val,
                "try_monday_action": p.try_monday_action,
                "date": p.updated_at.strftime("%b %d, %Y")
            })

    badges = [
        {
            "id": "badge_ai_foundations",
            "name": "AI Fluency Level 1",
            "description": "Completed foundational AI listening track & Checkpoint",
            "unlocked": True,
            "icon": "Brain",
            "category": "AI Fluency"
        },
        {
            "id": "badge_commute_pioneer",
            "name": "Commute Learner",
            "description": "Logged 10+ hours of screen-free audio in dead time",
            "unlocked": user.audio_hours_logged >= 10.0,
            "icon": "Car",
            "category": "Habits"
        },
        {
            "id": "badge_leader_circle",
            "name": "Leadership Library Pioneer",
            "description": "Finished tracks recommended by Jazz Executive Committee leaders",
            "unlocked": verified_badges_count >= 1,
            "icon": "Award",
            "category": "Leadership"
        },
        {
            "id": "badge_halfway_cap",
            "name": "50% Audio Cap Master",
            "description": "Approaching maximum allowed corporate audio credits (protects deep practice)",
            "unlocked": user.audio_hours_logged >= 15.0,
            "icon": "ShieldCheck",
            "category": "Compliance"
        }
    ]

    category_hours = {
        "AI Fluency": round(min(user.audio_hours_logged, 7.8), 1),
        "Lead the Change": 3.2,
        "Digital Ecosystem and Customer": 1.6,
        "Me at My Best": round(max(0.8, user.audio_hours_logged - (7.8 + 3.2 + 1.6)), 1) if user.audio_hours_logged > 12.6 else 1.2
    }
    ai_share = round((category_hours["AI Fluency"] / max(0.1, user.audio_hours_logged)) * 100, 1)

    stats_obj = {
        "org_level": user.org_level,
        "department": user.department,
        "annual_target_hours": user.annual_target_hours,
        "annual_hours_cap": annual_hours_cap,
        "max_audio_cap_hours": annual_hours_cap,
        "audio_hours_logged": round(user.audio_hours_logged, 2),
        "cap_percentage": round(cap_percentage, 1),
        "remaining_audio_hours": round(max(0.0, annual_hours_cap - user.audio_hours_logged), 2),
        "cap_reached": user.audio_hours_logged >= annual_hours_cap,
        "completed_titles": completed_titles,
        "verified_badges_count": verified_badges_count,
        "monthly_active_days": 9,
        "ai_fluency_share_pct": min(100.0, ai_share),
        "ai_target_met": ai_share >= 30.0,
        "hours_by_track": category_hours
    }

    return {
        "user": {
            "id": user.id,
            "name": user.name,
            "role": user.role,
            "department": user.department,
            "org_level": user.org_level,
            "email": user.email,
            "avatar": user.avatar
        },
        "stats": stats_obj,
        "badges": badges,
        "recent_notes": notes
    }

# ==============================================================================
# CHECKPOINTS & DEMO RESET
# ==============================================================================
@app.get("/api/checkpoints/{track_id}")
@app.get("/api/checkpoint/{track_id}")
def get_track_checkpoint(track_id: int, session: Session = Depends(get_session)):
    track = session.get(AudioTrack, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")

    questions = get_checkpoint_questions(track.track_category, track.title)
    return {
        "track_id": track.id,
        "track_title": track.title,
        "track_category": track.track_category,
        "questions": questions
    }

@app.post("/api/checkpoints/submit")
@app.post("/api/checkpoint/submit")
def submit_track_checkpoint(
    payload: CheckpointSubmit,
    session: Session = Depends(get_session)
):
    user = session.get(User, payload.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    track = session.get(AudioTrack, payload.track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Track not found")

    questions = get_checkpoint_questions(track.track_category, track.title)
    score = 0
    for i, q in enumerate(questions):
        if i < len(payload.answers) and payload.answers[i] == q["correct_index"]:
            score += 1

    passed = score >= 2

    progress = session.exec(
        select(UserTrackProgress).where(
            UserTrackProgress.user_id == user.id,
            UserTrackProgress.track_id == track.id
        )
    ).first()

    if not progress:
        progress = UserTrackProgress(
            user_id=user.id,
            track_id=track.id,
            total_seconds_listened=track.duration_seconds
        )
        session.add(progress)

    progress.completed = True
    progress.checkpoint_passed = passed
    progress.checkpoint_score = score
    if passed:
        progress.verified_listened_badge = True
    note_val = payload.tempo_note or payload.tunedin_note
    if note_val:
        progress.tempo_note = note_val
        progress.tunedin_note = note_val
    if payload.try_monday_action:
        progress.try_monday_action = payload.try_monday_action
    progress.updated_at = datetime.now(timezone.utc)
    session.add(progress)
    session.commit()

    return {
        "success": True,
        "score": score,
        "total": len(questions),
        "passed": passed,
        "verified_badge_awarded": passed,
        "message": "Checkpoint verified! Your Tempo Note and Try Monday action are on record.",
        "tempo_note": note_val,
        "try_monday_action": payload.try_monday_action
    }


# ==============================================================================
# TASK 4: MEDIA UPLOAD & PROFILE MANAGEMENT ENDPOINTS
# ==============================================================================
@app.get("/api/users")
def list_demo_users(session: Session = Depends(get_session)):
    users = session.exec(select(User)).all()
    return users

@app.post("/api/admin/upload-track")
async def upload_audio_track(
    audio_file: UploadFile = File(...),
    cover_image: UploadFile = File(...),
    title: str = Form(...),
    description: str = Form(...),
    target_level_min: str = Form("L1"),
    target_level_max: str = Form("Executive"),
    skill_tags: str = Form("[]"),
    subtitle: Optional[str] = Form("Executive Audio Briefing"),
    author: Optional[str] = Form("Jazz Leadership Contributor"),
    narrator: Optional[str] = Form("Professional Narration"),
    track_category: Optional[str] = Form("AI Fluency"),
    duration_seconds: Optional[int] = Form(600),
    format: Optional[str] = Form("Tempo Short"),
    user_id: Optional[int] = Form(None),
    session: Session = Depends(get_session)
):
    """Accepts audio_file, cover_image, title, description, target_level_min/max, skill_tags.
    Saves files locally using UUIDs and writes a new AudioTrack to the database.
    Only Executive-level users may publish content."""
    uploader = session.get(User, user_id) if user_id else None
    if not uploader or uploader.org_level != "Executive":
        raise HTTPException(status_code=403, detail="Only executives can upload content to Tempo.")
    pub_audio_dir = r"E:\Tempo\frontend\public\audio"
    pub_covers_dir = r"E:\Tempo\frontend\public\covers"
    dist_audio_dir = r"E:\Tempo\frontend\dist\audio"
    dist_covers_dir = r"E:\Tempo\frontend\dist\covers"
    
    os.makedirs(pub_audio_dir, exist_ok=True)
    os.makedirs(pub_covers_dir, exist_ok=True)
    
    unique_prefix = uuid.uuid4().hex[:8]
    clean_audio_name = f"{unique_prefix}_{os.path.basename(audio_file.filename)}"
    clean_cover_name = f"{unique_prefix}_{os.path.basename(cover_image.filename)}"
    
    audio_dest = os.path.join(pub_audio_dir, clean_audio_name)
    cover_dest = os.path.join(pub_covers_dir, clean_cover_name)
    
    with open(audio_dest, "wb") as f:
        shutil.copyfileobj(audio_file.file, f)
    with open(cover_dest, "wb") as f:
        shutil.copyfileobj(cover_image.file, f)
        
    if os.path.exists(dist_audio_dir):
        try:
            shutil.copy2(audio_dest, os.path.join(dist_audio_dir, clean_audio_name))
        except Exception:
            pass
    if os.path.exists(dist_covers_dir):
        try:
            shutil.copy2(cover_dest, os.path.join(dist_covers_dir, clean_cover_name))
        except Exception:
            pass
            
    clean_tags = []
    if skill_tags:
        try:
            parsed = json.loads(skill_tags)
            if isinstance(parsed, list):
                clean_tags = parsed
            else:
                clean_tags = [str(parsed)]
        except Exception:
            clean_tags = [t.strip() for t in skill_tags.split(",") if t.strip()]

    new_track = AudioTrack(
        title=title,
        subtitle=subtitle or "Executive Audio Briefing",
        author=author or "Jazz Leadership Contributor",
        narrator=narrator or "Professional Narration",
        track_category=track_category or "AI Fluency",
        format=format or "Tempo Short",
        duration_seconds=duration_seconds or 600,
        audio_url=f"/audio/{clean_audio_name}",
        cover_url=f"/covers/{clean_cover_name}",
        uploaded_by_user_id=uploader.id,
        skill_tags=json.dumps(clean_tags),
        target_level_min=target_level_min,
        target_level_max=target_level_max,
        description=description,
        key_takeaways=json.dumps([f"Master {title} for enterprise execution", "Screen-free executive focus"]),
        level="Foundations"
    )
    session.add(new_track)
    session.commit()
    session.refresh(new_track)
    
    return {
        "success": True,
        "message": f"Track '{title}' uploaded successfully and added to catalogue!",
        "track": new_track
    }

@app.post("/api/user/upload-avatar")
async def upload_user_avatar(
    avatar_image: UploadFile = File(...),
    user_id: int = Form(1),
    session: Session = Depends(get_session)
):
    """Accepts avatar_image file, saves to /public/avatars/, and updates active user's avatar_url."""
    pub_avatars_dir = r"E:\Tempo\frontend\public\avatars"
    dist_avatars_dir = r"E:\Tempo\frontend\dist\avatars"
    os.makedirs(pub_avatars_dir, exist_ok=True)
    
    unique_prefix = uuid.uuid4().hex[:8]
    clean_avatar_name = f"{unique_prefix}_{os.path.basename(avatar_image.filename)}"
    avatar_dest = os.path.join(pub_avatars_dir, clean_avatar_name)
    
    with open(avatar_dest, "wb") as f:
        shutil.copyfileobj(avatar_image.file, f)
        
    if os.path.exists(dist_avatars_dir):
        try:
            shutil.copy2(avatar_dest, os.path.join(dist_avatars_dir, clean_avatar_name))
        except Exception:
            pass
            
    avatar_url = f"/avatars/{clean_avatar_name}"
    user = session.get(User, user_id)
    if user:
        user.avatar = avatar_url
        session.add(user)
        session.commit()
        session.refresh(user)
        
    return {
        "success": True,
        "avatar_url": avatar_url,
        "user": user
    }

@app.post("/api/reset-demo")
def reset_demo_state(payload: Optional[ResetDemoRequest] = None, session: Session = Depends(get_session)):
    """Reset user hours and wipe database to clean state."""
    wipe_and_recreate_db()
    seed_database(session, wipe_all=True)
    return {
        "status": "reset",
        "audio_hours_logged": 13.8,
        "message": "Database wiped and re-seeded cleanly with executive models, recommendations, and telemetry."
    }
