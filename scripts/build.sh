#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR/frontend"

echo "[StoryGit] Installing frontend dependencies..."
npm install

echo "[StoryGit] Building frontend production bundle..."
npm run build

echo "[StoryGit] Build complete -> frontend/dist"
echo "Run: python start.py"
