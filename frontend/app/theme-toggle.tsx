import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { isDesktop } from "@/lib/config";

type Theme = "light" | "dark";

function syncDesktopTheme(theme: Theme) {
  if (!isDesktop) return;
  void fetch("/__desktop/theme", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme }),
  }).catch(() => {
    // Keep UI responsive even if native appearance sync fails.
  });
}

function preferredTheme(): Theme {
  try {
    const savedTheme = window.localStorage.getItem("fino-theme");
    if (savedTheme === "light" || savedTheme === "dark") {
      return savedTheme;
    }
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    const apply = () => {
      const nextTheme = preferredTheme();
      document.documentElement.dataset.theme = nextTheme;
      syncDesktopTheme(nextTheme);
      setTheme(nextTheme);
    };
    apply();
    window.addEventListener("skillhub-settings-restored", apply);
    window.addEventListener("skillhub-theme-changed", apply);
    return () => {
      window.removeEventListener("skillhub-settings-restored", apply);
      window.removeEventListener("skillhub-theme-changed", apply);
    };
  }, []);

  function toggleTheme() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;
    syncDesktopTheme(nextTheme);
    try {
      window.localStorage.setItem("fino-theme", nextTheme);
    } catch {
      // Keep the current choice for this page even when persistence is unavailable.
    }
    setTheme(nextTheme);
  }

  const label = theme === "dark" ? "浅色模式" : "深色模式";
  const shortLabel = theme === "dark" ? "浅色" : "深色";

  return (
    <button
      className="desktop-nav-link desktop-nav-button"
      type="button"
      onClick={toggleTheme}
      title={`切换到${label}`}
      aria-label={`切换到${label}`}
      aria-pressed={theme === "dark"}
    >
      <span className="desktop-nav-icon" aria-hidden="true">
        {theme === "dark" ? <Sun size={18} strokeWidth={1.7} /> : <Moon size={18} strokeWidth={1.7} />}
      </span>
      <span className="desktop-nav-label">{shortLabel}</span>
    </button>
  );
}
