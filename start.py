#!/usr/bin/env python3
"""One-command launcher for StoryGit local writing server.

Usage:
    python start.py
    python start.py --repo /path/to/my-novel --port 8000
    python start.py --reload   # backend dev mode
"""

from __future__ import annotations

import argparse
import os
import webbrowser
from pathlib import Path

import uvicorn


def main() -> None:
    parser = argparse.ArgumentParser(description="StoryGit 本地轻量级 Git 写作系统")
    parser.add_argument(
        "--repo",
        type=str,
        default=os.environ.get("STORYGIT_REPO", str(Path.cwd() / "my-story-repo")),
        help="本地小说仓库文件夹路径（不存在时自动初始化，默认 ./my-story-repo）",
    )
    parser.add_argument("--host", type=str, default="127.0.0.1", help="监听地址（默认 127.0.0.1）")
    parser.add_argument("--port", type=int, default=8000, help="监听端口（默认 8000）")
    parser.add_argument("--reload", action="store_true", help="开发模式自动重载后端")
    parser.add_argument("--no-browser", action="store_true", help="启动时不自动打开浏览器")
    args = parser.parse_args()

    repo_path = str(Path(args.repo).expanduser().resolve())
    os.environ["STORYGIT_REPO"] = repo_path

    url = f"http://{args.host}:{args.port}"
    print(f"StoryGit 启动中 -> {url}")
    print(f"当前写作仓库 -> {repo_path}")

    if not args.no_browser and not args.reload:
        # Open browser once server starts if frontend bundle exists
        dist_index = Path(__file__).resolve().parent / "frontend" / "dist" / "index.html"
        if dist_index.is_file():
            webbrowser.open(url)

    uvicorn.run(
        "backend.main:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
    )


if __name__ == "__main__":
    main()
