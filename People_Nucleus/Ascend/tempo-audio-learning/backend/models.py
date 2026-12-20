from typing import Optional, List, Dict, Any
from datetime import datetime, timezone
from sqlmodel import SQLModel, Field, Relationship

class User(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(default="Ayesha Tariq")
    role: str = Field(default="Senior Product Strategist, Digital Products")
    department: str = Field(default="Digital & AI Transformation")
    org_level: str = Field(default="L2") # 'L1', 'L2', 'L3', 'L4', 'Executive'
    annual_hours_cap: float = Field(default=20.0) # 50% of annual 40h compliance target
    email: str = Field(default="ayesha.tariq@jazz.com.pk")
    avatar: str = Field(default="https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=256")
    annual_target_hours: float = Field(default=40.0)
    max_audio_cap_pct: float = Field(default=0.50)
    audio_hours_logged: float = Field(default=0.0)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class AudioTrack(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    subtitle: str
    author: str
    narrator: Optional[str] = "Professional Narration"
    track_category: str # "AI Fluency" | "Lead the Change" | "Digital Ecosystem and Customer" | "Me at My Best"
    format: str # "Tempo Short" | "Full Audiobook" | "Leader Note"
    duration_seconds: int
    audio_url: str
    cover_url: str
    skill_tags: str = Field(default="[]") # JSON array string: ["Prompt Engineering", "LLM Collaboration"]
    target_level_min: str = Field(default="L1") # 'L1' | 'L2' | 'L3' | 'L4' | 'Executive'
    target_level_max: str = Field(default="Executive") # 'L1' | 'L2' | 'L3' | 'L4' | 'Executive'
    description: str
    key_takeaways: str = Field(default="[]")
    level: Optional[str] = "Foundations"
    colleague_rating: float = Field(default=4.8)
    colleague_reviews_count: int = Field(default=42)
    # Convenience fields for UI backward-compatibility
    leader_name: Optional[str] = None
    leader_role: Optional[str] = None
    leader_avatar: Optional[str] = None
    leader_quote: Optional[str] = None
    leader_voice_note_url: Optional[str] = None
    leader_rating: float = Field(default=4.9)
    # Executive who published this title via the upload flow (None for the curated catalogue)
    uploaded_by_user_id: Optional[int] = Field(default=None, index=True)

class LeaderEndorsement(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    track_id: int = Field(foreign_key="audiotrack.id", index=True)
    leader_id: Optional[int] = None
    leader_name: str
    leader_role: str
    leader_avatar: Optional[str] = None
    voice_note_url: Optional[str] = None
    rating: float = Field(default=4.9)
    written_verdict: str
    recommended_for_roles: str = Field(default="[]") # JSON array: ["Product Managers", "Team Leads"]
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class ListeningSession(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    track_id: int = Field(foreign_key="audiotrack.id", index=True)
    accumulated_minutes: float = Field(default=0.0)
    started_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_heartbeat_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    speed_multiplier: float = Field(default=1.0)
    active_seconds: float = Field(default=0.0)
    auto_paused_count: int = Field(default=0)
    is_active: bool = Field(default=True)

class UserTrackProgress(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    track_id: int = Field(foreign_key="audiotrack.id", index=True)
    total_seconds_listened: float = Field(default=0.0)
    completed: bool = Field(default=False)
    verified_listened_badge: bool = Field(default=False)
    checkpoint_passed: bool = Field(default=False)
    checkpoint_score: Optional[int] = None
    tempo_note: Optional[str] = None
    tunedin_note: Optional[str] = None
    try_monday_action: Optional[str] = None
    last_position_seconds: float = Field(default=0.0)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class TelemetryLog(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id")
    track_id: int = Field(foreign_key="audiotrack.id")
    session_id: Optional[int] = None
    active_seconds_chunk: float
    simulated_seconds_chunk: float
    speed_multiplier: float = 1.0
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

# Pydantic Schemas
class TelemetryHeartbeat(SQLModel):
    user_id: int
    track_id: int
    session_id: Optional[int] = None
    active_seconds: float = 30.0 # real active playback delta seconds (e.g. 30.0s)
    speed_multiplier: float = 1.0 # 1.0, 10.0, 30.0
    current_position: float = 0.0

class CheckpointQuestion(SQLModel):
    id: int
    question: str
    options: List[str]
    correct_index: int
    explanation: str

class CheckpointSubmit(SQLModel):
    user_id: int
    track_id: int
    answers: List[int]
    tempo_note: Optional[str] = None
    tunedin_note: Optional[str] = None
    try_monday_action: str

class ResetDemoRequest(SQLModel):
    user_id: Optional[int] = 1
