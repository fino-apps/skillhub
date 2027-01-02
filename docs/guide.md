# skillhub Usage Guide

English | [中文](guide.zh-CN.md)

This guide covers detailed behavior, workspace rules, usage collection scope, and troubleshooting that complement the [README](../README.md).

## Getting Started Workflow

1. In **Library**, pick a common task (such as presentations or status reports) or search for a skill. Click a skill name to view its guide and examples.
2. Click **Add to Assistant**, select your AI assistant or project, and confirm. Preset paths do not mean the assistant is installed; make sure your version supports local skills.
3. After installation, copy an example and try it in a new chat with that assistant. You can also click **Check Skill** (or reopen it from **…** next to the skill in **Installed**) to copy a verification prompt and confirm the assistant's behavior matches the skill guide.
4. If it does not take effect, double-check the target assistant/project and inspect file and version diffs. Accidentally removed skills can be restored from the Trash, and files replaced by updates can be restored from Update History. Checks do not enable usage collection automatically, and historical logs cannot confirm whether the current chat loaded the skill.

If you also want assistants to search your library or submit project recommendations directly, configure MCP in **Connect AI Assistant**. Installing local skills does not require MCP.

## Features in Detail

### Library & Curated Collection
- **429 curated skills built in**: Auto-imported on first launch and ready to use; if cleared, re-import anytime from the empty state or **… → Import Skill Library** in the top-right corner of Library (supports diff preview and conflict merging, so existing users can safely add newly added skills).
- **Common tasks**: Selected curated skills include localized task names and copyable prompts while keeping their original names. Expand **More Filters** for source, tags, and update status. New skill creation (with a guided wizard), file import, GitHub import, and team subscriptions are grouped under **Add Skill**.
- **Fast search & preview**: Filter by name, source, category, and tags (lazy-loaded in batches of 100), and inspect Markdown documentation and file trees online.
- **Compare & export**: Compare content diffs between similar or duplicate skills before merging or keeping them separate; export skills as directories or ZIP archives for sharing and migration.

### Discover and Import
- Browse `skills.sh` leaderboards, topic categories, and official publishers in **Discover**, or search by task or keyword (existing library matches are highlighted first); select multiple GitHub results to batch-scan candidate directories per repository and import.
- Leaderboards are cached for about 1 hour; topic and official publisher data are cached for 24 hours with built-in offline fallbacks for first load. Previously visited details remain viewable offline using cached data, and you can refresh manually from the top-right corner.
- Preview individual GitHub skills before importing to choose **Save only** or **Save and add to assistant**. Canceling the install step keeps the saved skill.
- Under **Add Skill**, use the guided wizard, local folder/ZIP import, GitHub URLs, or team Git subscriptions. Enrich purpose, category, tags, and source metadata before saving. When importing a folder or ZIP with a duplicate name, save it separately or add it as a new version of an existing skill.
- In **Discover → Project Recommendations**, pick a project folder and copy the recommendation prompt to an MCP-connected assistant. Review suggestions returned by the assistant and expand **Install location** to adjust the target folder before confirming.

### Workspaces & Global Instructions
- View user-level and project-level skill directories in one interface (sorted by directory modification time from newest to oldest); drag the right edge of the sidebar to resize its width, drag projects to reorder them, and use auto-scrolling names and quick edit icons for long project titles.
- Batch-apply default versions from your library to workspaces (with diff preview), or save workspace skills back to the library (automatically recording source project name and path).
- Inspect diffs against your library under **Installed**. Batch updates only pre-select skills with library version changes; local edits require manual confirmation.
- Roll back updates from **Update History** (restoring creates its own backup so it can be undone). If current files or links no longer match the record, skillhub refuses to overwrite them. Only updates made after upgrading create history records; older `workspace-recovery` backups still need manual handling.
- Restore accidentally deleted workspace skills from the workspace **Trash**.
- **Global instructions**: Open **Global Instructions** from the **Installed → My Assistants** toolbar to maintain one source document and sync it via managed blocks (`managed_block`) to user-level instruction files for Codex, Claude Code, Gemini CLI & Antigravity (shared `~/.gemini/GEMINI.md`), OpenCode, WorkBuddy (`~/.workbuddy/WORKBUDDY.md`), GitHub Copilot, Qwen Code, and Pi while keeping platform-specific handwritten rules. Supports diff preview, one-click import from an existing platform file, and automatic backup/restore (project-level `AGENTS.md` remains managed in project Git).

### Usage Statistics
- View 30-day usage under **Installed**. "No records" only means no matching records were found in the current collection scope—it does not guarantee a skill was never used.
- **My Assistants** supports filtering by recorded vs. no records in the past 30 days, single project vs. multiple projects. Records without a working directory are labeled unknown and are excluded from single-project results.
- Click the **Description length** column header in **Installed** to sort descending, ascending, or default. Skill details display estimated token counts and proportions for description vs. body (excluding frontmatter), calculated locally with `cl100k_base` (not guaranteed to match an assistant's actual context usage).
- **Multi-platform local collection**: Incrementally collects skill invocation records from local session logs of Claude Code, Codex, GitHub Copilot CLI, WorkBuddy, Pi, Gemini CLI, Antigravity, Cursor, Junie, and OpenCode 2.x; toggle collection or select platforms in collection settings.
- **Trends, comparisons & rankings**: Scope by all or a specific workspace (user-level, added projects, or other working directories), switch between 7-day and 30-day windows and browse historical periods; view period totals compared against the previous equal-length period, daily stacked bar charts grouped by platform / project / skill, and a filterable skill ranking with links to skill details.
- **Record cleanup & directory exclusion**: Delete statistics for a specific workspace or exclude directories (can be restored in collection settings with a full history rescan), without touching original directories or session files. Rebuilding history re-reads available logs for selected assistants within the lookback window and replaces old statistics atomically on success. When legacy statistics are detected, incremental updates prompt for a manual rebuild while preserving existing records until rebuild completes.

### Versions and Upstream Updates
- Skill details provide copyable examples and instructions; expand **Skill Files** to browse additional files. Click a saved timestamp under **Versions** to inspect history. Adding to an assistant always uses the default version.
- When importing a new version from skill details, the current default version is kept unless you check **Set new version as default**. Switching defaults does not modify already installed files.
- **View Diff** summarizes added, modified, and removed files relative to the default version, prioritizing instruction changes. Use **Custom Compare** to diff any two available versions, another skill, or a local directory.
- Automatically or manually check upstream updates for GitHub-sourced skills with live check progress and "Update available" status, supporting one-click batch updates or automatic saving of new versions.

### Backup, Restore, and Appearance
- Open **Backup & Restore** from the Library top-right **…** menu or **Settings → Backup & Restore**. Choose **Library only** to migrate skills and versions with a preview of added, merged, and skipped items.
- **App Migration** also includes workspace locations/links, appearance, and update settings. Restoring fills missing links and keeps existing local workspaces and settings by default unless you choose to replace them after previewing. Project files, update history, trash, usage statistics, and assistant connection configs are not included in backups.
- **Appearance & preferences**: Supports light / dark modes and 20+ color themes (including VS Code Plus, GitHub, Tokyo Night, Catppuccin, Dracula, GoLand, etc.), plus GitHub update policy and network proxy settings.

### MCP Integration
- **Built-in MCP server**: Enabled by default on first run. Toggle the server, adjust the local port, test the connection, and copy client configurations in **Connect AI Assistant** (the server stops when skillhub closes).
  - The skill library itself is read-only by default. Explicitly enabling metadata write access in the desktop UI allows clients to update skill categories, purposes, and tags.
  - Clients can search public `skills.sh` skills and submit **project recommendation drafts**, which users review and confirm in **Discover → Project Recommendations** or in a project workspace before installation.
- **Multi-client setup & token management**: Generate, copy, or one-click write configurations for **Codex, Claude Code, Gemini CLI, Antigravity, Cursor, GitHub Copilot, OpenCode, WorkBuddy, Qwen Code, Qoder, Trae, Cline, Roo Code**, and other Streamable HTTP clients (Claude Code, OpenCode, and Qwen Code also provide redacted previews and one-click CLI commands); edit each platform's config directory path directly in the UI to verify configuration status, and rotate the Bearer Token with a confirmation dialog (old tokens are invalidated immediately).
- **External MCP management (macOS desktop)**: Save local command or remote HTTP MCP definitions (with encrypted credential storage), scan and import user configurations from the 13 clients above, and test connections to inspect available tools.

For permission boundaries, client configuration checks, plaintext storage notes, and troubleshooting, see [MCP integration notes](mcp.md).

## Workspaces and Data

- **User-directory presets (desktop)**: Checks shared `~/.agents/skills`, plus user skill directories for Codex, Claude Code, Gemini CLI, Antigravity, Cursor, GitHub Copilot, OpenCode, WorkBuddy (`~/.workbuddy/skills`), Junie, Pi, Trae, Qoder, Qwen Code, Cline, and Roo Code (missing directories are shown as missing; presets indicate checked paths and do not imply every agent version has been tested). Project directories can also be scanned as workspaces.
- **Project workspace directories**: When selecting or first entering a path, the app checks for existing `.agents/skills`, `.claude/skills`, `.codex/skills`, `.github/skills`, and `skills` directories in that order. If none exists, it keeps the original path. A project can contain multiple skill directories; switch between them in the workspace or select a destination when installing. Saving resolves symlinks and checks for duplicate projects or overlapping skill directories. Existing workspaces are left unchanged.
- **Usage collection details**:
  - Cursor identifies absolute-path skill reads in transcripts and approximates their time using the preceding prompt (minute precision).
  - Junie records completed file-view steps and folds repeated updates.
  - Codex detects indirect reads from matching tool outputs or command executions confirmed to have read the file; complex scripts with only a successful exit status are not counted as skill reads.
  - WorkBuddy (`~/.workbuddy/projects`) recognizes timestamped `Skill` and `Read` calls.
  - Gemini recognizes successful `activate_skill` calls; Antigravity reads skill file reads in session transcripts.
  - OpenCode reads skill activations and completed `skill` tool calls from SQLite.
  - Copilot CLI recognizes `skill.invoked`; Pi recognizes `SKILL.md` reads via the `read` tool.
  - Existing setups must enable newly added platforms in collection settings before scanning. Collection is off by default on fresh installs; no scanning occurs when no platforms are selected. Statistics preserve skill attribution and session working directories (historical records require a rescan to backfill session directories).
- **Data and logs (macOS desktop)**:
  - Database and snapshots: `~/Library/Application Support/skillhub/`
  - Logs: `~/Library/Logs/skillhub/app.log`
- **Network vs. offline**: Discovery, GitHub imports, and upstream update checks require network access. Local skills and saved versions can be viewed and exported offline. Manual update checks continue in the background after closing the dialog; full-library checks run sequentially with up to 2 minutes total per item for waiting and checking, and failed items display reasons on the corresponding skill.
