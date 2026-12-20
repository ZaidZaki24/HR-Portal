# Tempo by JazzWorld — CPO Pitch Prototype

Standalone 48-hour prototype of **"Tempo"** (internally referred to as Riff by JazzWorld), a screen-free corporate audio learning platform built to secure project funding from the Chief Product Officer.

---

## Quick Start (One Command)

From the project root (`e:\Tempo`):

### Option A: Using PowerShell
```powershell
.\run.ps1
```

### Option B: Using Command Prompt / Double-Click
```cmd
run.bat
```

This automatically opens two terminal windows and starts both the FastAPI backend and the React Vite dev server.

---

## Manual Terminal Start (Two Terminals)

### Terminal 1: Backend (FastAPI + SQLite)
```powershell
cd e:\Tempo\backend
.\venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```
* API Server: `http://127.0.0.1:8000`
* Interactive API Documentation (Swagger UI): `http://127.0.0.1:8000/docs`

### Terminal 2: Frontend (React 19 + Tailwind CSS + Vite)
```powershell
cd e:\Tempo\frontend
npm run dev
```
* Web Application: `http://127.0.0.1:5173`

---

## Automated Integration Test
To verify all telemetry heartbeats, checkpoint grading, and 50% cap computations:
```powershell
cd e:\Tempo
.\backend\venv\Scripts\python.exe backend\test_integration.py
```

---

## Core Prototype Features to Demo for the CPO

1. **Four Core Track Shelves & Leadership Library**:
   - `AI Fluency`, `Lead the Change`, `Digital Ecosystem and Customer`, `Me at My Best`.
   - Handpicked executive recommendations with **60-second voice notes** (Aamir Ibrahim, Tariq Malik, Sanam Sheikh, Ayesha Khan, Ali Naseer).
2. **Personal Library & Favorites**:
   - Tap 🔖 on any track to save it to your personal commute playlist (`My Library (Saved for Commute)`).
3. **Active Telemetry & Speed Warp**:
   - Persistent player bar only counts minutes when audio is actively playing (paused = 0 credit).
   - Use the **`Dev: 30x`** toggle in the header to demonstrate time acceleration.
4. **30-Minute Auto-Pause Check (Pitch Crediting Rule #2)**:
   - Halts playback every 30 simulated minutes to confirm *"Are you still listening?"* and prevent unmonitored hours inflation.
   - Use the `⚡ Test 30-Min Auto Pause Now` button in the dev menu for an instant demo.
5. **AI Checkpoint & Tempo Note (Pitch Crediting Rule #3)**:
   - 3-question quiz with Gemini SDK / curated fallbacks, reflection note, and **"Try Monday"** action commitment.
6. **50% Annual Learning Cap Dashboard (Pitch Crediting Rule #4)**:
   - Executive progress meter tracking hours toward the 20.0-hour audio cap (out of 40-hour total company target).
7. **Gym & Drive Mode**:
   - Big-button eyes-free interface for commutes and workouts.
