import antigravityIcon from "@lobehub/icons-static-svg/icons/antigravity-color.svg";
import claudeIcon from "@lobehub/icons-static-svg/icons/claudecode-color.svg";
import codebuddyIcon from "@lobehub/icons-static-svg/icons/codebuddy-color.svg";
import codexIcon from "@lobehub/icons-static-svg/icons/codex-color.svg";
import copilotIcon from "@lobehub/icons-static-svg/icons/githubcopilot.svg";
import cursorIcon from "@lobehub/icons-static-svg/icons/cursor.svg";
import geminiIcon from "@lobehub/icons-static-svg/icons/geminicli-color.svg";
import junieIcon from "@lobehub/icons-static-svg/icons/junie-color.svg";
import opencodeIcon from "@lobehub/icons-static-svg/icons/opencode.svg";
import piIcon from "@lobehub/icons-static-svg/icons/pi.svg";

export const userPresets = [
  { name: "Codex", path: ".codex/skills", icon: codexIcon },
  { name: "Claude Code", path: ".claude/skills", icon: claudeIcon },
  { name: "Gemini CLI", path: ".gemini/skills", icon: geminiIcon },
  { name: "Antigravity", path: ".gemini/antigravity/skills", icon: antigravityIcon },
  { name: "Cursor", path: ".cursor/skills", icon: cursorIcon, monochrome: true },
  { name: "GitHub Copilot", path: ".copilot/skills", icon: copilotIcon, monochrome: true },
  { name: "OpenCode", path: ".config/opencode/skills", icon: opencodeIcon, monochrome: true },
  { name: "CodeBuddy", path: ".codebuddy/skills", icon: codebuddyIcon },
  { name: "Junie", path: ".junie/skills", icon: junieIcon },
  { name: "Pi", path: ".pi/agent/skills", icon: piIcon, monochrome: true },
] as const;

export function findUserPreset(item: { name: string; path: string }) {
  return userPresets.find((entry) => item.path.replace(/\/+$/, "").endsWith(`/${entry.path}`) || item.name === entry.name);
}
