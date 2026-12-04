@echo off
setlocal
cd /d "%~dp0\..\frontend"

echo [StoryGit] Installing frontend dependencies...
call npm install
if errorlevel 1 exit /b 1

echo [StoryGit] Building frontend production bundle...
call npm run build
if errorlevel 1 exit /b 1

echo [StoryGit] Build complete -^> frontend\dist
echo Run: python start.py
endlocal
