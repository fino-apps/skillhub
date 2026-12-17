# skillhub

[中文](README.md) | English

**skillhub** is a local-first graphical tool for managing AI agent skills. Collect skills from local folders, projects, and GitHub, compare versions, and manage and reuse them across workspaces.

- **Out of the box**: Includes 490 curated skills auto-imported on first launch, with fast search by name, source, category, and tags.
- **Multi-source import**: Browse `skills.sh` leaderboards and recommendations, or import from GitHub repositories (with batch scanning and sparse checkout), local folders, and ZIP archives.
- **Versions & diffs**: Inspect documentation and file trees online, keep history snapshots, compare version diffs, and track upstream GitHub updates.
- **Workspace management**: Manage user- and project-level agent skill directories in one place, with bidirectional sync and trash recovery.
- **Usage statistics**: Collect local AI session logs across platforms and analyze skill invocation trends, comparisons, and rankings by workspace, platform, and period.
- **MCP server & themes**: Built-in local MCP server (with multi-client config generation, token rotation, and project recommendation drafts), external MCP management, and multiple light/dark color themes.

## Getting started

The recommended ways to run skillhub right now are the **macOS desktop app** or **running from source**:

- **macOS desktop**: Supports macOS 13 or later on Apple Silicon and Intel Macs. Download the DMG installer from the [Releases page](https://github.com/fino-apps/skillhub/releases) (drag to Applications or double-click from the mounted image to install), or follow the [desktop build instructions](deploy/desktop/README.md).
  > **First-launch note**: Current builds are not signed or notarized with an Apple Developer ID. If blocked by macOS Gatekeeper, allow it via either option:
  > - **GUI**: Open **System Settings → Privacy & Security** and click **Open Anyway**
  > - **Terminal**: After dragging to Applications, run `xattr -cr /Applications/skillhub.app` (clears `com.apple.quarantine`)
- **Run from source**: Follow [Local development](#local-development) below to start the backend and frontend.
- **Docker Compose**: The server currently only supports loopback listeners, and the [existing Compose configuration](deploy/compose/README.md) has not been adapted yet, so it is not recommended for regular startup.

After opening the app, browse the 490 curated skills in **Library** and add them to workspaces, search community skills in **Discover**, manage installed skills across agent directories in **Workspaces**, and inspect local session skill usage in **Usage Statistics**. The application UI and detailed deployment instructions are currently in Chinese.

## Preview

![skillhub library](docs/images/skillhub-library.png)

**Library filtering, detail preview, and adding to workspaces:**

![Import and browse skills](docs/images/skillhub-overview.gif)

**Workspace management, MCP integration, and appearance themes:**

![Workspaces, MCP, and appearance](docs/images/skillhub-mcp-appearance.gif)

*Captured at a 1200×800 desktop window size (VS Code Plus dark theme) using a separate demo environment and sample data.*

## Features

### Library & curated collection
- **490 curated skills built in**: Auto-imported on first launch and ready to use; if cleared, re-import anytime from the empty state or **... → Import Skill Library** in the top-right corner of Library (supports diff preview and conflict merging, so existing users can safely add newly added skills).
- **Fast search & preview**: Filter by name, source, category, and tags (lazy-loaded in batches of 100), and inspect Markdown documentation and file trees online.
- **Compare & export**: Compare content diffs between similar or duplicate skills before merging or keeping them separate; export skills as directories or ZIP archives for sharing and migration.

### Discover and import
- Browse `skills.sh` All-Time, Trending, and Hot boards in **Discover** or search by keyword; select multiple GitHub results to batch-scan candidate directories per repository and import.
- Preview GitHub repositories before importing, or import from local directories and ZIP files; enrich purpose, category, tags, and source metadata before import.
- Review project recommendation drafts submitted via MCP in **Discover → Project Recommendations** and confirm installation.

### Manage workspaces
- View user-level and project-level skill directories in one interface (sorted by directory modification time from newest to oldest); drag the right edge of the sidebar to resize its width, drag projects to reorder them, and use auto-scrolling names and quick edit icons for long project titles.
- Batch-apply default versions from your library to workspaces (with diff preview), or save workspace skills back to the library (automatically recording source project name and path).
- Restore accidentally deleted workspace skills from the trash.

### Usage statistics
- **Multi-platform local collection**: Incrementally collects skill invocation records from local session logs of Claude Code, Codex, GitHub Copilot CLI, CodeBuddy CLI, Pi, Gemini CLI, Antigravity, Cursor, Junie, and OpenCode 2.x; toggle collection or select platforms in collection settings.
- **Trends, comparisons & rankings**: Scope by all or a specific workspace (user-level, added projects, or other working directories), switch between 7-day and 30-day windows and browse historical periods; view period totals compared against the previous equal-length period, daily stacked bar charts grouped by platform / project / skill, and a filterable skill ranking with links to skill details.
- **Record cleanup & directory exclusion**: Delete statistics for a specific workspace or exclude directories (can be restored in collection settings with a full history rescan), without touching original directories or session files.

### Track versions and updates
- Maintain multiple historical versions per skill, inspect historical contents, compare diffs, and switch the default version.
- Automatically or manually check upstream updates for GitHub-sourced skills with live check progress and "Update available" status, supporting one-click batch updates or automatic saving of new versions.

### Backup, restore, and appearance
- **Backup & restore**: Export and restore skill libraries or application backups for machine migration; preview changes before restoring and choose to merge, import separately, or skip existing entries.
- **Appearance & preferences**: Supports light / dark modes and 20+ color themes (including VS Code Plus, GitHub, Tokyo Night, Catppuccin, Dracula, GoLand, etc.), plus GitHub update policy and network proxy settings.

### MCP integration
- **Built-in MCP server**: Enabled by default on first run. Toggle the server, adjust the local port, test the connection, and copy client configurations in **MCP Services** (the server stops when skillhub closes).
  - The skill library itself is read-only by default. Explicitly enabling metadata write access in the desktop UI allows clients to update skill categories, purposes, and tags.
  - Clients can search public `skills.sh` skills and submit **project recommendation drafts**, which users review and confirm in **Discover → Project Recommendations** or in a project workspace before installation.
- **Multi-client setup & token management**: Generate and copy configurations for **Codex, Claude Code, Gemini CLI, Antigravity, Cursor**, and other Streamable HTTP clients (Claude Code also provides a one-click CLI command); edit each platform's config directory path directly in the UI to verify configuration status, and rotate the Bearer Token with a confirmation dialog (old tokens are invalidated immediately).
- **External MCP management (macOS desktop)**: Save local command or remote HTTP MCP definitions, scan and import supported user configurations from Codex, Claude Code, and Cursor, and test connections to inspect available tools.

> For permission boundaries, client configuration checks, plaintext storage notes, and troubleshooting, see [MCP integration notes](docs/mcp.md) (in Chinese).

## Workspaces and data

- **User-directory presets (desktop)**: Checks shared `~/.agents/skills`, plus user skill directories for Codex, Claude Code, Cursor, GitHub Copilot, OpenCode, CodeBuddy, Junie, and Pi (missing directories are shown as missing; presets indicate checked paths and do not imply every agent version has been tested). Project directories can also be scanned as workspaces.
- **Usage statistics**: Collects local session events for Claude Code, Codex, GitHub Copilot CLI, CodeBuddy CLI, Pi, Gemini CLI, Antigravity, Cursor, Junie, and OpenCode 2.x. Cursor identifies absolute-path skill reads in transcripts and approximates their time using the preceding prompt (minute precision); Junie records completed file-view steps and folds repeated updates; CodeBuddy CLI recognizes timestamped `Skill` and `Read` calls; Gemini recognizes successful `activate_skill` calls; Antigravity reads skill file reads in session transcripts; OpenCode reads skill activations and completed `skill` tool calls from SQLite; Copilot CLI recognizes `skill.invoked`; Pi recognizes `SKILL.md` reads via the `read` tool. Existing setups must enable newly added platforms in collection settings before scanning.

  Collection is off by default on fresh installs and can be enabled on the Usage Statistics page or in settings; platforms can be selected or cleared together, and no scanning occurs when none are selected. You can delete statistics for a specific workspace or exclude a directory from future scans on the Usage Statistics page, and restore excluded directories in collection settings for a full history rescan. Statistics preserve skill attribution and session working directories (historical records require a rescan to backfill session directories).
- **Data and logs (macOS desktop)**:
  - Database and snapshots: `~/Library/Application Support/skillhub/`
  - Logs: `~/Library/Logs/skillhub/app.log`
- **Network vs. offline**: Discovery, GitHub imports, and upstream update checks require network access. Local skills and saved versions can be viewed and exported offline. Manual update checks continue in the background after closing the dialog; full-library checks run sequentially with up to 2 minutes total per item for waiting and checking, and failed items display reasons on the corresponding skill.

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

## License

The `skillhub` source code is licensed under the [Apache License 2.0](LICENSE). The 490 built-in curated skills (as well as skills imported from community sources or GitHub) remain subject to the copyrights and licenses of their respective original authors.
