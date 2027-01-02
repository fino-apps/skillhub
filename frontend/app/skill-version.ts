function currentLocale() {
  return typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

export type SkillVersion = {
  id: string;
  name?: string;
  sourceRef?: string;
  commitSha?: string;
  upstreamCommit?: string;
  upstreamRepository?: string;
  upstreamPath?: string;
  contentDigest?: string;
  createTime?: string;
  notes?: string;
  available?: boolean;
};

export function versionDigest(version: SkillVersion) {
  return version.contentDigest || "";
}

export function shortVersion(version: SkillVersion, versions: SkillVersion[] = []) {
  const digest = versionDigest(version);
  let length = 8;
  while (length < digest.length && versions.some((other) =>
    other.id !== version.id && versionDigest(other) !== digest && versionDigest(other).startsWith(digest.slice(0, length)),
  )) {
    length += 1;
  }
  return digest.slice(0, length) || (currentLocale() === "en-US" ? "Digest unavailable" : "摘要不可用");
}

export function versionLabel(version: SkillVersion) {
  const date = version.createTime ? new Date(version.createTime) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString(currentLocale(), {
      year: "numeric", month: "numeric", day: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    })
    : currentLocale() === "en-US" ? "Date not recorded" : "未记录日期";
}

export function versionTitle(version: SkillVersion, versions: SkillVersion[]) {
  const date = versionLabel(version);
  const second = Math.floor(Date.parse(version.createTime ?? "") / 1000);
  const ambiguous = !Number.isFinite(second) || versions.some((other) =>
    other.id !== version.id && !!other.createTime && Math.floor(Date.parse(other.createTime) / 1000) === second,
  );
  return ambiguous ? `${date} · ${versionDigest(version) ? shortVersion(version, versions) : version.id}` : date;
}
