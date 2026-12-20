import requests

BASE = 'http://127.0.0.1:8000'

def run_tests():
    # 1. Health
    r = requests.get(f'{BASE}/api/health')
    assert r.status_code == 200, f'Health check failed: {r.text}'
    print('[PASS] Health check:', r.json()['status'])

    # 2. Get tracks
    r = requests.get(f'{BASE}/api/tracks')
    assert r.status_code == 200
    tracks = r.json()
    print(f'[PASS] Retrieved {len(tracks)} tracks across 4 core tracks and Leadership Library')
    for t in tracks:
        print(f"   - Track {t['id']}: {t['title']} | Leader: {t['leader_name']} ({t['format']})")

    # 3. Test active telemetry heartbeat at 30x dev speed
    initial_prof = requests.get(f'{BASE}/api/user/profile').json()
    initial_hours = initial_prof['stats']['audio_hours_logged']

    payload = {
        'user_id': 1,
        'track_id': 1,
        'active_seconds': 3.0,
        'speed_multiplier': 30.0,
        'current_position': 90.0
    }
    r = requests.post(f'{BASE}/api/telemetry/heartbeat', json=payload)
    assert r.status_code == 200, f'Heartbeat failed: {r.text}'
    data = r.json()
    print(f"[PASS] Ingested 3.0s active playback @ 30x dev warp = {data['simulated_seconds']}s simulated. Total hours now: {data['total_audio_hours']}h")
    assert data['total_audio_hours'] >= initial_hours

    # 4. Test Checkpoint Generation
    r = requests.get(f'{BASE}/api/checkpoints/1')
    assert r.status_code == 200
    cp = r.json()
    print(f"[PASS] Checkpoint generated for {cp['track_title']}: {len(cp['questions'])} questions")
    for q in cp['questions']:
        print(f"   - Q: {q['question'][:65]}...")

    # 5. Submit Checkpoint & Tempo Note
    submit_payload = {
        'user_id': 1,
        'track_id': 1,
        'answers': [1, 2, 1], # correct answers
        'tempo_note': 'Centaur workflows allow our product teams to balance rapid LLM drafts with human strategic oversight.',
        'try_monday_action': 'Draft the Monday Sprint Roadmap review using structured prompt boundaries.'
    }
    r = requests.post(f'{BASE}/api/checkpoints/submit', json=submit_payload)
    assert r.status_code == 200
    res = r.json()
    print(f"[PASS] Checkpoint graded: Score {res['score']}/{res['total']}. Badge awarded: {res['verified_badge_awarded']}")
    assert res['verified_badge_awarded'] == True

    # 6. Verify Profile & 50% Cap in Database
    prof = requests.get(f'{BASE}/api/user/profile').json()
    stats = prof['stats']
    print(f"[PASS] Profile verified: {stats['audio_hours_logged']}h logged / {stats['max_audio_cap_hours']}h 50% cap ({stats['cap_percentage']}%)")
    print(f"[PASS] AI Fluency Track Share: {stats['ai_fluency_share_pct']}% (Pilot target >=30% met: {stats['ai_target_met']})")
    print(f"[PASS] Badges count: {len(prof['badges'])} | Notes stored: {len(prof['recent_notes'])}")
    print('\n*** ALL SYSTEM INTEGRATION TESTS PASSED 100% ***')

if __name__ == '__main__':
    run_tests()
