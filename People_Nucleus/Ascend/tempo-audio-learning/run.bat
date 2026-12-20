@echo off
echo ========================================================
echo Starting Tempo by JazzWorld Prototype
echo ========================================================

echo [1/2] Starting FastAPI Backend on http://127.0.0.1:8000 ...
start "Tempo Backend (FastAPI)" cmd /k "cd /d "%~dp0backend" && .\venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload"

echo [2/2] Starting React Vite Frontend on http://127.0.0.1:5173 ...
start "Tempo Frontend (Vite)" cmd /k "cd /d "%~dp0frontend" && npm run dev"

echo ========================================================
echo Both servers launched in separate windows!
echo Web App: http://127.0.0.1:5173
echo API Docs: http://127.0.0.1:8000/docs
echo ========================================================
