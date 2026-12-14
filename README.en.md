# skillhub

[中文](README.md) | English

**skillhub** is a local-first graphical tool for managing AI agent skills. Collect skills from local folders, projects, and GitHub, compare versions, and reuse them across workspaces.

- **Multi-source import**: Discover skills on `skills.sh`, or import from GitHub repositories, local folders, and ZIP archives.
- **Versions & diffs**: Inspect files, compare version changes, keep history snapshots, and track upstream GitHub updates.
- **Workspaces & migration**: Manage user- and project-level workspaces in one place, and back up, restore, or migrate your library.

## Getting started

The recommended ways to run skillhub right now are the **macOS desktop app** or **running from source**:

- **macOS desktop**: Supports macOS 13 or later on Apple Silicon and Intel Macs. Check the [Releases page](https://github.com/fino-apps/skillhub/releases) for an installer, or follow the [desktop build instructions](deploy/desktop/README.md).
  > Current builds are not configured for Apple Developer ID signing or notarization.
- **Run from source**: Follow [Local development](#local-development) below to start the backend and frontend.
- **Docker Compose**: The server currently only supports loopback listeners, and the [existing Compose configuration](deploy/compose/README.md) has not been adapted yet.

In the app, use **Discover** to browse or import skills, and **Workspaces** to manage installed skills across agent directories. The application UI and detailed deployment instructions are currently in Chinese.

## Preview

![skillhub library](docs/images/skillhub-library.png)

![Import and browse skills](docs/images/skillhub-overview.gif)

*The preview uses sample data in a separate demo environment.*

## Features

### Discover and import
- Browse trending and popular skills on `skills.sh` or search by keyword.
- Preview GitHub repositories before importing, or import from local directories and ZIP files.
- Add purpose, category, tags, and source metadata during import for easier lookup.

### Organize your library
- Filter skills by name, source, category, and tags, and inspect documentation and file trees.
- Compare diffs between similar or duplicate skills before merging or keeping them separate.
- Export skills as directories or ZIP archives for sharing and migration.

### Manage workspaces
- View user-level and project-level skill directories in one interface.
- Apply default versions from your library to workspaces (with diff preview), or save workspace skills back to the library.
- Restore accidentally deleted workspace skills from the trash.

### Track versions and updates
- Maintain multiple saved versions per skill, inspect historical contents, compare diffs, and switch the default version.
- Track upstream changes for GitHub-sourced skills with on-demand update checks or automatic version saving.

### Backup and restore
- Export and restore skill libraries or application backups for machine migration.
- Preview changes before restoring, and choose to merge, import separately, or skip existing entries.

### MCP integration
- **Built-in MCP server**: Enabled by default on first run. Toggle the server, adjust the local port, and copy the client configuration in **MCP Services** (the server stops when skillhub closes).
  - The skill library itself is read-only by default. Explicitly enabling metadata write access in the desktop UI allows clients to update skill categories, purposes, and tags.
  - Clients can search public `skills.sh` skills and submit **project recommendation drafts**, which users review and confirm in **Discover → Project Recommendations** or in a project workspace before installation.
- **Connect Codex**: Add the copied configuration (which contains an access token—keep it safe) to `~/.codex/config.toml`, then verify with `codex mcp list` and test in a new Codex session.
- **External MCP management (macOS desktop)**: Save local command or remote HTTP MCP definitions, scan and import supported user configurations from Codex, Claude Code, and Cursor, and test connections to inspect available tools.

> For permission boundaries, Codex configuration checks, plaintext storage notes, and troubleshooting, see [MCP integration notes](docs/mcp.md) (in Chinese).

## Workspaces and data

- **User-directory presets (desktop)**: Checks `~/.agents/skills`, plus user skill directories for Codex, Claude Code, Cursor, GitHub Copilot, OpenCode, CodeBuddy, Junie, and Pi (missing directories are shown as missing; presets indicate checked paths and do not imply every agent version has been tested). Project directories can also be scanned as workspaces.
- **Usage statistics**: Collects local session events for Claude Code, Codex, GitHub Copilot CLI, CodeBuddy CLI, Pi, Gemini CLI, Antigravity, Cursor, Junie and OpenCode 2.x. Cursor records absolute-path skill reads and approximates their time using the preceding prompt (minute precision); Junie records completed file-view steps, folding repeated updates. CodeBuddy records timestamped `Skill` and `Read` calls; Gemini records successful `activate_skill` calls; Antigravity reads skill file calls in session transcripts; OpenCode reads skill activations and completed `skill` calls from SQLite. Enable newly supported platforms in usage settings before scanning.

  Collection is off by default and must be enabled by the user. Platforms can be selected or cleared together; no scanning occurs when none are selected.
- **Data and logs (macOS desktop)**:
  - Database and snapshots: `~/Library/Application Support/skillhub/`
  - Logs: `~/Library/Logs/skillhub/app.log`
- **Network vs. offline**: Discovery, GitHub imports, and upstream update checks require network access. Local skills and saved versions can be viewed and exported offline.

## Local development

> Collaboration rules, file ownership, and Go style guidelines are documented in [AGENTS.md](AGENTS.md).

1. **Start the backend** (binds to loopback only):
   ```bash
   cd backend
   go run ./cmd/skillhub-server
   ```
2. **Start the frontend**:
   ```bash
   cd frontend
   npm ci      # On first run or after dependency changes
   npm run dev
   ```
3. **Verification and code generation**:
   - Backend tests: run `go test ./...` in `backend/` (or `go/`)
   - Frontend build: run `npm run build` in `frontend/`
   - Regenerate from contracts: run `fino build --output=. --targets=<targets>` at the repository root

## Technology

skillhub is built with [Fino](https://fino-apps.github.io/), which generates Go services, frontend application scaffolding, and deployment configuration from `proto/` contracts.
