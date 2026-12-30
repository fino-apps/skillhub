import { t } from "@/i18n";

export type GitHubLocation = {
  repositoryUrl: string;
  ref: string;
  skillPath: string;
};

/**
 * Parse a GitHub repository or `/tree/<ref>/<path>` URL into structured coordinates.
 * Throws a localized user-facing error when the link is missing or not a valid GitHub URL.
 */
export function parseGitHubLocation(link: string, overrideRef = "", overridePath = ""): GitHubLocation {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    throw new Error(t("intake.enter.a.valid.github.repository.or"));
  }
  const [owner, repository, route, ...rest] = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || !owner || !repository || (route && route !== "tree")) {
    throw new Error(t("intake.enter.a.valid.github.repository.or"));
  }
  return {
    repositoryUrl: `https://github.com/${owner}/${repository}`,
    ref: overrideRef || (route === "tree" ? decodeURIComponent(rest[0] || "") : ""),
    skillPath: overridePath || (route === "tree" ? rest.slice(1).map(decodeURIComponent).join("/") : ""),
  };
}
