# skillhub

[中文](README.md) | English

skillhub is a local-first graphical tool for managing AI agent skills. Collect skills from local folders, projects and GitHub, compare versions, and reuse them across workspaces.

- Discover skills on skills.sh and import from GitHub, local folders or ZIP files.
- Inspect files, compare changes, keep version history and check GitHub sources for updates.
- Manage skills in user and project workspaces, and back up or migrate your library.

## Getting started

- **macOS desktop:** macOS 13 or later, on Apple Silicon or Intel. Check the [Releases page](https://github.com/fino-apps/skillhub/releases) for an installer for your Mac, or follow the [desktop build instructions](deploy/desktop/README.md). Current builds are not configured for Apple Developer ID signing or notarization.
- **Docker Compose:** build and deploy using the [Compose instructions](deploy/compose/README.md).

In the app, use Discover to browse skills or import a local folder or ZIP, then use Workspaces to manage the skills you use. The detailed deployment instructions and application interface are currently in Chinese.

## Preview

![skillhub library](docs/images/skillhub-library.png)

![Import and browse skills](docs/images/skillhub-overview.gif)

The preview uses sample data in a separate demo environment.

## Workspaces and data

The desktop app has user-directory presets for `~/.agents/skills`, Codex, Claude Code, Cursor, GitHub Copilot, OpenCode, CodeBuddy, Junie and Pi. A missing directory is shown as missing. These presets describe the paths skillhub checks; they do not imply that every version of each agent has been tested. Project directories can also be scanned as workspaces.

On macOS, the database and snapshots are stored in `~/Library/Application Support/SkillHub/`, and logs in `~/Library/Logs/SkillHub/app.log`. Docker uses a persistent volume; see the [deployment instructions](deploy/compose/README.md). Discovery, GitHub imports and upstream update checks require network access. Local skills and saved versions can be viewed and exported offline.

The macOS desktop app can save and edit local or remote MCP service definitions, import supported user configurations from Codex, Claude Code and Cursor, and test connections on request. Entries that cannot be represented completely are marked unsupported. Testing a local server starts its configured command; a successful test does not mean another agent is connected. Environment variables and headers may be stored as plaintext in the local database; the interface shows their names without revealing saved values. Skill library backups do not currently include MCP definitions or credentials. Client synchronization is still under development.

For local Web development, run `go run ./cmd/skillhub-server` in `backend/` and `npm run dev` in `frontend/`. The local backend binds loopback HTTP and supports MCP management; gRPC and debug listeners are disabled in this mode. Docker Compose binds to the container network and does not enable local MCP management.

Enable the built-in MCP service in the desktop app, choose a local port, and copy the Codex configuration. The service stops when SkillHub closes; the configuration contains an access token. SkillHub MCP is read-only by default. Explicitly enabling metadata access in the desktop UI permits clients to update skill categories, purposes and tags. Clients may not confirm every change; new writes are rejected after access is revoked. Desktop runtime validation is pending.

skillhub is built with [Fino](https://fino-apps.github.io/), which generates Go services, frontend application scaffolding and deployment configuration from Protobuf contracts.
