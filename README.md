# StoryGit · 本地轻量级 Git 写作系统

面向单人长篇创作的 **Local-First（本地优先）** Web 写作工具。底层采用标准 Git 管理正文与世界观设定的全局状态，上层屏蔽 Git 命令行心智负担，提供无感影子快照（Shadow Refs）、中文字符级红绿修订与按段摘取、事后开分支以及可插拔、可降级的 LLM 钩子接口。

---

## 核心特性

1. **零数据绑定与跨平台中文防坑**
   - 直接读写普通本地文件夹（`manifest.yaml`、`scenes/*.md`、`world/{characters,factions,notes}/*.md`），随时可用任意编辑器打开。
   - 初始化仓库自动强制写入 `core.quotepath=false`、`i18n.commitencoding=utf-8`、`i18n.logoutputencoding=utf-8`、`core.autocrlf=false`。
   - 所有 Git 命令封装在 [`backend/services/git_service.py`](backend/services/git_service.py)，通过 `asyncio.create_subprocess_exec` 调用原生 `git` CLI 并内置仓库级 `asyncio.Lock`。

2. **安全分支管理与 Shadow Refs 影子快照链**
   - **主分支绝对干净**：`refs/heads/*` 仅存放用户手动保存的 `[milestone]` 节点，以及切分支前存在未保存改动时自动生成的单个 `[wip]` 节点（切回后下次保存里程碑自动 `reset --soft HEAD~1` 吸收）。
   - **后台无感影子快照（`refs/autosave/<branch>`）**：停笔 3 分钟或净变动达到 200 字（可配置）时，使用独立临时 `GIT_INDEX_FILE` 依次执行 `git add -A` → `git write-tree` → 树哈希去重 → `git commit-tree` → `git update-ref`，绝不触碰 `HEAD` 和默认 `.git/index`。
   - **软删除分支**：删除平行线默认重命名为 `archive/<原名>-<时间戳>`，禁止不可逆的 `git branch -D`。
   - **灵感暂存箱（Stash）**：支持附带中文备注一键暂存、列表化恢复或弹出。
   - **事后开分支（Retroactive Branching）**：写跑偏后在时间线选中历史节点，一键将后续改动剥离到 `if/<name>` 新平行线并将原分支回滚至该节点。

3. **中文字符级修订对比与按段摘取（Cherry-Pick）**
   - 基于 `diff-match-patch` 提供类 Word 红删绿增修订视图。
   - 支持跨分支、历史里程碑、影子草稿快照或 AI 改写建议之间按段落勾选采纳，精准摘回好桥段。

4. **可选、异步、可降级的 LLM 扩展层**
   - 未配置 API Key 时所有写作与版本功能 100% 离线可用。
   - 统一适配层支持 **OpenAI 兼容协议**（OpenAI / DeepSeek / Ollama / 中转）与 **原生 Gemini API**，支持 HTTP/SOCKS5 代理。
   - **异步节点摘要**：后台读取 Diff 生成一句中文摘要并通过 `git notes add` 挂载，不改写 Commit Hash。
   - **防吃书校验**：自动匹配 `world/` 下命中的角色/势力/伏笔设定卡并结合近期 Diff 流式排查逻辑冲突。
   - **自定义 YAML Prompt 注册表**：读取 `.storygit/prompts/*.yaml` 动态生成侧边栏按钮，SSE 流式输出，绝不直接覆盖正文，仅支持复制或进入对比视图按段采纳。

---

## 目录结构

```text
git-writer/
├── start.py                         # 一键启动脚本
├── requirements.txt                 # Python 后端依赖
├── pytest.ini
├── scripts/
│   ├── build.sh                     # macOS / Linux 前端打包脚本
│   └── build.bat                    # Windows 前端打包脚本
├── backend/
│   ├── main.py                      # FastAPI 入口与静态 SPA 托管
│   ├── config.py                    # .storygit/config.json 读写
│   ├── schemas.py                   # Pydantic API 契约模型
│   ├── utils.py                     # YAML Frontmatter 解析与中文字数统计
│   ├── routers/
│   │   ├── workspace.py             # 目录树、文件读写、manifest 排序、导出
│   │   ├── git.py                   # 分支、里程碑、影子快照、事后分叉、压缩、暂存、Diff
│   │   ├── llm.py                   # Prompt 列表、SSE 动作流、git notes 异步摘要
│   │   └── config.py                # 本地配置接口
│   ├── services/
│   │   ├── git_service.py           # 独立 Git CLI 封装与 Shadow Refs 引擎
│   │   ├── workspace_service.py     # 手稿目录、manifest.yaml 与整书导出
│   │   ├── autosave_manager.py      # 定时/字数双触发影子快照调度器
│   │   ├── context_builder.py       # 场景 + Diff + 命中世界观设定卡打包器
│   │   └── llm_service.py           # OpenAI / Gemini Provider 与 Prompt 渲染
│   └── tests/
│       ├── test_git_service.py      # 中文路径、脏切分支、影子快照、事后开分支单元测试
│       └── test_workspace_service.py # LF 落盘、frontmatter 与中文字数统计回归测试
└── frontend/                        # React + Vite + Tailwind + CodeMirror 6 + diff-match-patch
```

---

## 快速开始

### 前置依赖
- Python 3.12+
- Git 2.28+（需在系统 `PATH` 中可用）
- Node.js 18+（仅用于前端构建或开发态）

### 1. 安装后端依赖

```bash
python -m venv .venv
# macOS / Linux:
source .venv/bin/activate
# Windows:
# .venv\Scripts\activate

pip install -r requirements.txt
```

### 2. 打包前端并一键启动（推荐日常写作）

```bash
# macOS / Linux
bash scripts/build.sh

# Windows
scripts\build.bat

# 启动本地服务（默认在 ./my-story-repo 初始化或打开创作仓库）
python start.py
# 指定自定义仓库目录：
python start.py --repo ~/Documents/my-novel --port 8000
```

浏览器打开 [http://127.0.0.1:8000](http://127.0.0.1:8000) 即可开始写作。

### 3. 前后端分离开发模式

```bash
# 终端 1：启动后端（带热重载）
python start.py --reload --no-browser

# 终端 2：启动 Vite 前端开发服务（自动代理 /api 到 127.0.0.1:8000）
cd frontend
npm install
npm run dev
```

### 4. 运行单元测试

```bash
pytest
```

---

## 自定义 AI Prompt 动作（`.storygit/prompts/*.yaml`）

在你的小说仓库 `.storygit/prompts/` 目录下添加 `.yaml` 文件，刷新页面即可在右侧「AI 助手」生成快捷按钮：

```yaml
id: pacing_check
name: 节奏与张力检查
description: 检查当前场次叙事节奏是否拖沓
include_world: true
include_diff: false
system_prompt: |
  你是一位敏锐的中文长篇小说编辑，请指出当前场次的节奏问题并给出删改建议。
user_prompt: |
  【相关设定】
  {{world_context}}

  【正文】
  {{target_text}}
```

可用模板变量：`{{scene_title}}`、`{{scene_body}}`、`{{selected_text}}`、`{{target_text}}`、`{{world_context}}`、`{{diff_text}}`。
