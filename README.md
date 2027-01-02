<p align="center">
  <img src="docs/images/skillhub-icon.svg" width="96" alt="skillhub logo">
</p>

<h1 align="center">skillhub</h1>

<p align="center">Local-first skill manager for AI agents — collect, compare, and sync skills to every assistant you use.</p>

<p align="center">English | <a href="README.zh-CN.md">中文</a></p>

<p align="center">
  <a href="https://fino-apps.github.io/skillhub/demo/">Live Demo</a> ·
  <a href="https://github.com/fino-apps/skillhub/releases">Download (macOS)</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="docs/guide.md">Docs</a> ·
  <a href="#development">Development</a>
</p>

[![The skill library with task shortcuts and a searchable list of skills](docs/images/skillhub-library.png)](https://fino-apps.github.io/skillhub/demo/)

<p align="center"><sub>Try searching for <code>pptx</code> in the browser demo. Changes stay local and can be reset anytime.</sub></p>

## Features

- **429 built-in skills** — Auto-imported on first launch with task shortcuts, fast search, Markdown preview, and export (directory/ZIP).
- **Discover & import** — Browse `skills.sh` leaderboards, topics, and official publishers; import from GitHub or local folders/ZIPs, subscribe to team Git repos, or create skills with a guided wizard.
- **Workspace sync & rollback** — Manage user-level and project-level skill directories in one place, diff before updating, restore from Update History or Trash, and sync global instructions from one source while keeping handwritten rules.
- **Version tracking & upstream updates** — Keep version history, diff against defaults or local directories, and check GitHub sources for updates in the background.
- **Local usage statistics** — Opt-in incremental log collection with 7/30-day trends, platform/project/skill breakdowns, and directory exclusion.
- **Built-in MCP server** — Let AI assistants search your library, browse `skills.sh`, and submit project recommendations for review; manage external MCP servers on macOS.
- **Backup & themes** — Export/restore your library or migrate app settings, with light/dark modes and 20+ color themes.

## Quick Start

### macOS Desktop App (Recommended)

Supports **macOS 13+** (Apple Silicon & Intel). Download the latest DMG from [Releases](https://github.com/fino-apps/skillhub/releases), or build it yourself using the [desktop build guide](deploy/desktop/README.md).

<details>
<summary>First launch blocked by macOS Gatekeeper?</summary>

Current builds are not signed or notarized with an Apple Developer ID. Allow the app via either option:

- **GUI**: **System Settings → Privacy & Security → Open Anyway**
- **Terminal**: After moving to Applications, run:
  ```bash
  xattr -cr /Applications/skillhub.app
  ```

</details>

### Run from Source

```bash
# Terminal 1 — backend (loopback only)
cd backend && go run ./cmd/skillhub-server

# Terminal 2 — frontend
cd frontend && npm ci && npm run dev
```

### First Run

1. In **Library**, pick a task or search for a skill, then click **Add to Assistant**.
2. Choose your target AI assistant or project and confirm.
3. Open a new chat in that assistant and test with a copied example or **Check Skill**.

> **Note:** Docker Compose ([deploy/compose/README.md](deploy/compose/README.md)) is not yet adapted for the loopback-only server listener and is not recommended for regular use.

## Supported Assistants

| Capability | Support |
| --- | --- |
| **User skill presets (16)** | Shared (`~/.agents/skills`), Codex, Claude Code, Gemini CLI, Antigravity, Cursor, GitHub Copilot, OpenCode, WorkBuddy, Junie, Pi, Trae, Qoder, Qwen Code, Cline, Roo Code |
| **Project directories (5)** | Auto-detects `.agents/skills`, `.claude/skills`, `.codex/skills`, `.github/skills`, `skills` |
| **Usage log collection (10)** | Claude Code, Codex, GitHub Copilot CLI, WorkBuddy, Pi, Gemini CLI, Antigravity, Cursor, Junie, OpenCode 2.x |
| **Global instructions (8)** | Codex, Claude Code, Gemini CLI & Antigravity (`~/.gemini/GEMINI.md`), OpenCode, WorkBuddy, GitHub Copilot, Qwen Code, Pi |
| **MCP configuration (13+)** | Codex, Claude Code, Gemini CLI, Antigravity, Cursor, GitHub Copilot, OpenCode, WorkBuddy, Qwen Code, Qoder, Trae, Cline, Roo Code, and any Streamable HTTP client |

## Data & Privacy

- **Local-first storage** (macOS): data and snapshots live in `~/Library/Application Support/skillhub/`; logs in `~/Library/Logs/skillhub/app.log`.
- **Offline ready**: viewing, comparing, and exporting saved skills work offline; discovery, GitHub imports, and update checks require network access.
- **Usage collection**: disabled by default on fresh installs and stays entirely on your machine.

## Documentation

- [Usage Guide](docs/guide.md) — detailed feature walkthroughs, workspace rules, backup scope, and log collection notes
- [MCP Integration](docs/mcp.md) — permission boundaries, client setup checks, token management, and troubleshooting
- [Desktop Build Guide](deploy/desktop/README.md) — building and packaging the macOS app
- [Changelog](CHANGELOG.md) — release history

## Development

Built with [Fino](https://fino-apps.github.io/) from `proto/` contracts. See [AGENTS.md](AGENTS.md) for repository conventions and Go style rules.

```bash
# Tests & builds
cd backend && go test ./...
cd go && go test ./...
cd frontend && npm run build

# Regenerate from proto/ contracts (repository root)
fino build --output=. --targets=<targets>
```

## License

Source code is licensed under the [Apache License 2.0](LICENSE). The 429 built-in skills and any imported community/GitHub skills remain subject to their respective authors' licenses.
