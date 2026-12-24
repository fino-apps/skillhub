<p align="center">
  <img src="docs/images/skillhub-icon.svg" width="120" alt="skillhub logo">
</p>

<h1 align="center">skillhub</h1>

<p align="center">Local-first skill manager for AI agents — collect, compare, and sync skills to every assistant you use.</p>

<p align="center"><a href="README.md">中文</a> | English</p>

**skillhub** is a local-first graphical tool for managing AI agent skills. Collect skills from local folders, projects, and GitHub, compare versions, and manage and reuse them across workspaces.

- **Out of the box**: Includes 490 curated skills auto-imported on first launch, with fast search by name, source, category, and tags.
- **Multi-source import**: Browse `skills.sh` leaderboards and recommendations, or import from GitHub repositories (with batch scanning and sparse checkout), local folders, and ZIP archives.
- **Versions & diffs**: Inspect documentation and file trees online, keep history snapshots, compare version diffs, and track upstream GitHub updates.
- **Workspace management**: Manage user- and project-level agent skill directories in one place, with bidirectional sync, update rollback, trash recovery, and single-source global instruction sync.
- **Usage statistics**: Collect local AI session logs across platforms and analyze skill invocation trends, comparisons, and rankings by workspace, platform, and period.
- **MCP server & themes**: Built-in local MCP server (with one-click client config writing, token rotation, and project recommendation drafts), encrypted external MCP credential storage, and multiple light/dark color themes.

## Getting started

The recommended ways to run skillhub right now are the **macOS desktop app** or **running from source**:

- **macOS desktop**: Supports macOS 13 or later on Apple Silicon and Intel Macs. Download the DMG installer from the [Releases page](https://github.com/fino-apps/skillhub/releases) (drag to Applications or double-click from the mounted image to install), or follow the [desktop build instructions](deploy/desktop/README.md).
  > **First-launch note**: Current builds are not signed or notarized with an Apple Developer ID. If blocked by macOS Gatekeeper, allow it via either option:
  > - **GUI**: Open **System Settings → Privacy & Security** and click **Open Anyway**
  > - **Terminal**: After dragging to Applications, run `xattr -cr /Applications/skillhub.app` (clears `com.apple.quarantine`)
- **Run from source**: Follow [Local development](#local-development) below to start the backend and frontend.
- **Docker Compose**: The server currently only supports loopback listeners, and the [existing Compose configuration](deploy/compose/README.md) has not been adapted yet, so it is not recommended for regular startup.

1. In **Library**, pick a common task (such as presentations or status reports) or search for a skill. Click a skill name to view its guide and examples.
2. Click **Add to Assistant**, select your AI assistant or project, and confirm. Preset paths do not mean the assistant is installed; make sure your version supports local skills.
3. After installation, copy an example and try it in a new chat with that assistant. You can also click **Check Skill** (or reopen it from **…** next to the skill in **Installed**) to copy a verification prompt and confirm the assistant's behavior matches the skill guide.
4. If it does not take effect, double-check the target assistant/project and inspect file and version diffs. Accidentally removed skills can be restored from the Trash, and files replaced by updates can be restored from Update History. Checks do not enable usage collection automatically, and historical logs cannot confirm whether the current chat loaded the skill.

If you also want assistants to search your library or submit project recommendations directly, configure MCP in **Connect AI Assistant**. Installing local skills does not require MCP.

The application UI and detailed deployment instructions are currently in Chinese.

## Preview

![skillhub library](docs/images/skillhub-library.png)

**Quick start: find by task → inspect examples → pick assistant and add to Codex:**

![Import and browse skills](docs/images/skillhub-overview.gif)

**Assistant management: installed skills → global instructions → connect AI assistant (MCP):**

![Workspaces, global instructions, and MCP connection](docs/images/skillhub-mcp-appearance.gif)

**Usage statistics (local multi-platform invocation trends):**

![skillhub usage statistics](docs/images/skillhub-usage.png)

*Captured at a 1200×800 desktop window size (VS Code Plus dark theme) using a separate demo environment and sample data.*

## Features

### Library & curated collection
- **490 curated skills built in**: Auto-imported on first launch and ready to use; if cleared, re-import anytime from the empty state or **... → Import Skill Library** in the top-right corner of Library (supports diff preview and conflict merging, so existing users can safely add newly added skills).
- **Common tasks**: Selected curated skills include localized task names and copyable prompts while keeping their original names. Expand **More Filters** for source, tags, and update status. New skill creation (with a guided wizard), file import, GitHub import, and team subscriptions are grouped under **Add Skill**.
- **Fast search & preview**: Filter by name, source, category, and tags (lazy-loaded in batches of 100), and inspect Markdown documentation and file trees online.
- **Compare & export**: Compare content diffs between similar or duplicate skills before merging or keeping them separate; export skills as directories or ZIP archives for sharing and migration.

### Discover and import
- Browse `skills.sh` All-Time, Trending, and Hot boards in **Discover** or search by task or keyword (existing library matches are highlighted first); select multiple GitHub results to batch-scan candidate directories per repository and import.
- Preview individual GitHub skills before importing to choose **Save only** or **Save and add to assistant**. Canceling the install step keeps the saved skill.
- Under **Add Skill**, use the guided wizard, local folder/ZIP import, GitHub URLs, or team Git subscriptions. Enrich purpose, category, tags, and source metadata before saving. When importing a folder or ZIP with a duplicate name, save it separately or add it as a new version of an existing skill.
- In **Discover → Project Recommendations**, pick a project folder and copy the recommendation prompt to an MCP-connected assistant. Review suggestions returned by the assistant and expand **Install location** to adjust the target folder before confirming.

### Manage workspaces
- View user-level and project-level skill directories in one interface (sorted by directory modification time from newest to oldest); drag the right edge of the sidebar to resize its width, drag projects to reorder them, and use auto-scrolling names and quick edit icons for long project titles.
- Batch-apply default versions from your library to workspaces (with diff preview), or save workspace skills back to the library (automatically recording source project name and path).
- Inspect diffs against your library under **Installed**. Batch updates only pre-select skills with library version changes; local edits require manual confirmation.
- Roll back updates from **Update History** (restoring creates its own backup so it can be undone). If current files or links no longer match the record, skillhub refuses to overwrite them. Only updates made after upgrading create history records; older `workspace-recovery` backups still need manual handling.
- Restore accidentally deleted workspace skills from the workspace **Trash**.
- **Global instructions**: Open **Global Instructions** from the **Installed → My Assistants** toolbar to maintain one source document and sync it via managed blocks (`managed_block`) to user-level instruction files for Codex, Claude Code, Gemini CLI & Antigravity (shared `~/.gemini/GEMINI.md`), OpenCode, and Pi while keeping platform-specific handwritten rules. Supports diff preview, one-click import from an existing platform file, and automatic backup/restore (project-level `AGENTS.md` remains managed in project Git).

### Usage statistics
- View 30-day usage under **Installed**. "No records" only means no matching records were found in the current collection scope—it does not guarantee a skill was never used.
- **Multi-platform local collection**: Incrementally collects skill invocation records from local session logs of Claude Code, Codex, GitHub Copilot CLI, WorkBuddy, Pi, Gemini CLI, Antigravity, Cursor, Junie, and OpenCode 2.x; toggle collection or select platforms in collection settings.
- **Trends, comparisons & rankings**: Scope by all or a specific workspace (user-level, added projects, or other working directories), switch between 7-day and 30-day windows and browse historical periods; view period totals compared against the previous equal-length period, daily stacked bar charts grouped by platform / project / skill, and a filterable skill ranking with links to skill details.
- **Record cleanup & directory exclusion**: Delete statistics for a specific workspace or exclude directories (can be restored in collection settings with a full history rescan), without touching original directories or session files.

### Track versions and updates
- Skill details provide copyable examples and instructions; expand **Skill Files** to browse additional files. Click a saved timestamp under **Versions** to inspect history. Adding to an assistant always uses the default version.
- When importing a new version from skill details, the current default version is kept unless you check **Set new version as default**. Switching defaults does not modify already installed files.
- **View Diff** summarizes added, modified, and removed files relative to the default version, prioritizing instruction changes. Use **Custom Compare** to diff any two available versions, another skill, or a local directory.
- Automatically or manually check upstream updates for GitHub-sourced skills with live check progress and "Update available" status, supporting one-click batch updates or automatic saving of new versions.

### Backup, restore, and appearance
- Open **Backup & Restore** from the Library top-right **…** menu or **Settings → Backup & Restore**. Choose **Library only** to migrate skills and versions with a preview of added, merged, and skipped items.
- **App Migration** also includes workspace locations/links, appearance, and update settings. Restoring fills missing links and keeps existing local workspaces and settings by default unless you choose to replace them after previewing. Project files, update history, trash, usage statistics, and assistant connection configs are not included in backups.
- **Appearance & preferences**: Supports light / dark modes and 20+ color themes (including VS Code Plus, GitHub, Tokyo Night, Catppuccin, Dracula, GoLand, etc.), plus GitHub update policy and network proxy settings.

### MCP integration
- **Built-in MCP server**: Enabled by default on first run. Toggle the server, adjust the local port, test the connection, and copy client configurations in **Connect AI Assistant** (the server stops when skillhub closes).
  - The skill library itself is read-only by default. Explicitly enabling metadata write access in the desktop UI allows clients to update skill categories, purposes, and tags.
  - Clients can search public `skills.sh` skills and submit **project recommendation drafts**, which users review and confirm in **Discover → Project Recommendations** or in a project workspace before installation.
- **Multi-client setup & token management**: Generate, copy, or one-click write configurations for **Codex, Claude Code, Gemini CLI, Antigravity, Cursor**, and other Streamable HTTP clients (Claude Code also provides a one-click CLI command); edit each platform's config directory path directly in the UI to verify configuration status, and rotate the Bearer Token with a confirmation dialog (old tokens are invalidated immediately).
- **External MCP management (macOS desktop)**: Save local command or remote HTTP MCP definitions (with encrypted credential storage), scan and import supported user configurations from Codex, Claude Code, and Cursor, and test connections to inspect available tools.

> For permission boundaries, client configuration checks, plaintext storage notes, and troubleshooting, see [MCP integration notes](docs/mcp.md) (in Chinese).

## Workspaces and data

- **User-directory presets (desktop)**: Checks shared `~/.agents/skills`, plus user skill directories for Codex, Claude Code, Cursor, GitHub Copilot, OpenCode, WorkBuddy (`~/.workbuddy/skills`), Junie, and Pi (missing directories are shown as missing; presets indicate checked paths and do not imply every agent version has been tested). Project directories can also be scanned as workspaces.
- **Usage statistics**: Collects local session events for Claude Code, Codex, GitHub Copilot CLI, WorkBuddy, Pi, Gemini CLI, Antigravity, Cursor, Junie, and OpenCode 2.x. Cursor identifies absolute-path skill reads in transcripts and approximates their time using the preceding prompt (minute precision); Junie records completed file-view steps and folds repeated updates; WorkBuddy (`~/.workbuddy/projects`) recognizes timestamped `Skill` and `Read` calls; Gemini recognizes successful `activate_skill` calls; Antigravity reads skill file reads in session transcripts; OpenCode reads skill activations and completed `skill` tool calls from SQLite; Copilot CLI recognizes `skill.invoked`; Pi recognizes `SKILL.md` reads via the `read` tool. Existing setups must enable newly added platforms in collection settings before scanning.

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
