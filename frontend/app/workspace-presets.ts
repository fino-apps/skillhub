import antigravityIcon from "@lobehub/icons-static-svg/icons/antigravity-color.svg";
import claudeIcon from "@lobehub/icons-static-svg/icons/claudecode-color.svg";
import clineIcon from "@lobehub/icons-static-svg/icons/cline.svg";
import workbuddyIcon from "@lobehub/icons-static-svg/icons/workbuddy-color.svg";
import codexIcon from "@lobehub/icons-static-svg/icons/codex-color.svg";
import copilotIcon from "@lobehub/icons-static-svg/icons/githubcopilot.svg";
import cursorIcon from "@lobehub/icons-static-svg/icons/cursor.svg";
import geminiIcon from "@lobehub/icons-static-svg/icons/geminicli-color.svg";
import junieIcon from "@lobehub/icons-static-svg/icons/junie-color.svg";
import opencodeIcon from "@lobehub/icons-static-svg/icons/opencode.svg";
import piIcon from "@lobehub/icons-static-svg/icons/pi.svg";
import qoderIcon from "@lobehub/icons-static-svg/icons/qoder-color.svg";
import qwenIcon from "@lobehub/icons-static-svg/icons/qwen-color.svg";
import rooIcon from "@lobehub/icons-static-svg/icons/roocode.svg";
import traeIcon from "@lobehub/icons-static-svg/icons/trae-color.svg";

export const userPresets = [
  { id: "codex", name: "Codex", path: ".codex/skills", icon: codexIcon },
  { id: "claude", name: "Claude Code", path: ".claude/skills", icon: claudeIcon },
  { id: "gemini", name: "Gemini CLI", path: ".gemini/skills", icon: geminiIcon },
  { id: "antigravity", name: "Antigravity", path: ".gemini/config/skills", icon: antigravityIcon },
  { id: "cursor", name: "Cursor", path: ".cursor/skills", icon: cursorIcon, monochrome: true },
  { id: "copilot", name: "GitHub Copilot", path: ".copilot/skills", icon: copilotIcon, monochrome: true },
  { id: "opencode", name: "OpenCode", path: ".config/opencode/skills", icon: opencodeIcon, monochrome: true },
  { id: "workbuddy", name: "WorkBuddy", path: ".workbuddy/skills", icon: workbuddyIcon },
  { id: "junie", name: "Junie", path: ".junie/skills", icon: junieIcon },
  { id: "pi", name: "Pi", path: ".pi/agent/skills", icon: piIcon, monochrome: true },
  { id: "trae", name: "Trae", path: ".trae/skills", icon: traeIcon },
  { id: "qoder", name: "Qoder", path: ".qoder/skills", icon: qoderIcon },
  { id: "qwen", name: "Qwen Code", path: ".qwen/skills", icon: qwenIcon },
  { id: "cline", name: "Cline", path: ".cline/skills", icon: clineIcon, monochrome: true },
  { id: "roo", name: "Roo Code", path: ".roo/skills", icon: rooIcon, monochrome: true },
] as const;

export function findUserPreset(item: { name: string; path: string }) {
  const normalized = item.path.replace(/\/+$/, "");
  if (normalized.endsWith("/.workbuddy-ai/skills")) {
    return userPresets.find((entry) => entry.id === "workbuddy");
  }
  return userPresets.find((entry) => normalized.endsWith(`/${entry.path}`) || item.name === entry.name);
}
