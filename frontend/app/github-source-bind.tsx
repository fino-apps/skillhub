import { t } from "@/i18n";
import { useEffect, useState, type FormEvent } from "react";
import { bindGitHubSource, previewImport, searchDiscovery } from "@/generated/api-client";
import type { DiscoverySkill } from "./discovery-batch";
import { message, type Candidate, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Failure, SearchInput } from "./skill-ui";

function parseGitHubInput(raw: string, overrideRef: string, overridePath: string) {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error(t("intake.enter.a.github.repository.url.or"));
  const normalized = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed) ? `https://github.com/${trimmed}` : trimmed;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error(t("intake.enter.a.valid.github.repository.url"));
  }
  const [owner, repo, route, ...rest] = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || !owner || !repo || (route && route !== "tree")) {
    throw new Error(t("intake.enter.a.valid.github.repository.or"));
  }
  return {
    repositoryUrl: `https://github.com/${owner}/${repo.replace(/\.git$/i, "")}`,
    ref: overrideRef.trim() || (route === "tree" ? decodeURIComponent(rest[0] || "") : ""),
    skillPath: overridePath.trim() || (route === "tree" ? rest.slice(1).map(decodeURIComponent).join("/") : ""),
  };
}

export default function GitHubSourceBind({
  skill,
  onBusyChange,
  onCancel,
  onSaved,
}: {
  skill: Skill;
  onBusyChange: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [link, setLink] = useState(skill.repositoryUrl || "");
  const [ref, setRef] = useState("");
  const [skillPath, setSkillPath] = useState(skill.repositoryPath || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [discoveryQuery, setDiscoveryQuery] = useState(skill.name);
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [discoveryResults, setDiscoveryResults] = useState<DiscoverySkill[] | null>(null);
  const [discoveryError, setDiscoveryError] = useState("");

  const [scanning, setScanning] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);

  useEffect(() => {
    onBusyChange(busy || scanning);
    return () => onBusyChange(false);
  }, [busy, scanning, onBusyChange]);

  async function runDiscoverySearch(queryText: string) {
    const query = queryText.trim();
    if (!query) return;
    setDiscoveryBusy(true);
    setDiscoveryError("");
    try {
      const res = await searchDiscovery<{ skills?: DiscoverySkill[] }>({ query });
      const items = (res.skills ?? []).slice().sort((a, b) => {
        const aExact = a.name.toLowerCase() === skill.name.toLowerCase() ? 1 : 0;
        const bExact = b.name.toLowerCase() === skill.name.toLowerCase() ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return Number(b.installs ?? 0) - Number(a.installs ?? 0);
      });
      setDiscoveryResults(items);
    } catch (err) {
      setDiscoveryError(message(err));
    } finally {
      setDiscoveryBusy(false);
    }
  }

  async function scanRepo() {
    setError("");
    setCandidates(null);
    let source: { repositoryUrl: string; ref: string; skillPath: string };
    try {
      source = parseGitHubInput(link, ref, "");
    } catch (err) {
      setError(message(err));
      return;
    }

    setScanning(true);
    try {
      const res = await previewImport<{ skills?: Candidate[] }>({
        source,
        scanCollection: true,
        scanNested: true,
      });
      const valid = (res.skills ?? []).filter((item) => !item.problem);
      setCandidates(valid);
      const exact = valid.find((item) => item.name.toLowerCase() === skill.name.toLowerCase());
      if (exact) setSkillPath(exact.path ?? "");
      else if (valid.length === 1) setSkillPath(valid[0].path ?? "");
    } catch (err) {
      setError(message(err));
    } finally {
      setScanning(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    let source: { repositoryUrl: string; ref: string; skillPath: string };
    try {
      source = parseGitHubInput(link, ref, skillPath);
    } catch (err) {
      setError(message(err));
      return;
    }

    setBusy(true);
    try {
      await bindGitHubSource({ skillId: skill.id, source });
      onSaved();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const controlsDisabled = busy || scanning;

  return (
    <form className="form-stack" onSubmit={(event) => void submit(event)}>
      <div className="dialog-summary">
        <p className="hint">
          {t("intake.linking.enables.github.update.checks.and")}
        </p>
      </div>

      <label className="field-stack">
        <span className="field-label">{t("intake.github.repository.or.folder")}</span>
        <div className="inline-input-action">
          <input
            type="text"
            placeholder={t("intake.owner.repo.or.https.github.com")}
            value={link}
            disabled={controlsDisabled}
            onChange={(event) => setLink(event.target.value)}
          />
          <button type="button" className="secondary" disabled={controlsDisabled || !link.trim()} onClick={() => void scanRepo()}>
            {scanning ? <Loading>{t("remaining.scanning")}</Loading> : t("intake.scan.directories")}
          </button>
        </div>
      </label>

      <div className="bind-discovery-box">
        <button
          type="button"
          className="text-button"
          disabled={controlsDisabled}
          onClick={() => {
            const next = !discoveryOpen;
            setDiscoveryOpen(next);
            if (next && discoveryResults === null && !discoveryBusy) {
              void runDiscoverySearch(discoveryQuery);
            }
          }}
        >
          {discoveryOpen ? t("intake.hide.discover.search") : t("intake.not.sure.of.the.repository.search")}
        </button>

        {discoveryOpen && (
          <div className="bind-discovery-panel">
            <div
              className="inline-input-action"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void runDiscoverySearch(discoveryQuery);
                }
              }}
            >
              <SearchInput
                label={t("intake.search.discover")}
                placeholder={t("intake.search.by.skill.name")}
                value={discoveryQuery}
                className="bind-discovery-search"
                onChange={setDiscoveryQuery}
              />
              <button type="button" className="secondary" disabled={controlsDisabled || discoveryBusy || !discoveryQuery.trim()} onClick={() => void runDiscoverySearch(discoveryQuery)}>
                {discoveryBusy ? <Loading>{t("intake.searching")}</Loading> : t("ui.search")}
              </button>
            </div>
            {discoveryError && <p className="error-text" role="alert">{discoveryError}</p>}
            {discoveryResults && discoveryResults.length === 0 && <p className="hint">{t("intake.no.matching.discover.entries.found")}</p>}
            {discoveryResults && discoveryResults.length > 0 && (
              <ul className="bind-discovery-list">
                {discoveryResults.slice(0, 8).map((item) => (
                  <li key={`${item.source}:${item.id}`}>
                    <button
                      type="button"
                      className="bind-discovery-option"
                      disabled={controlsDisabled}
                      onClick={() => {
                        setLink(`https://github.com/${item.source}`);
                        setCandidates(null);
                      }}
                    >
                      <span className="bind-discovery-name">
                        <strong>{item.name}</strong>
                        <small>{item.source}</small>
                      </span>
                      {Number(item.installs ?? 0) > 0 && <span className="badge">{t("intake.installs", { count: item.installs ?? 0 })}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {candidates && (
        <div className="field-stack">
          <span className="field-label">{t("intake.candidateCount", { count: candidates.length })}</span>
          {candidates.length === 0 ? (
            <p className="hint">{t("intake.no.valid.skills.found.in.the2")}</p>
          ) : (
            <select
              value={skillPath}
              disabled={controlsDisabled}
              onChange={(event) => setSkillPath(event.target.value)}
            >
              <option value="">{t("intake.repository.root")}</option>
              {candidates.map((candidate) => (
                <option key={candidate.path || "."} value={candidate.path ?? ""}>
                  {candidate.name} · {candidate.path || t("intake.repository.root")}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <div className="bind-source-fields">
        <label className="field-stack">
          <span className="field-label">{t("intake.directory.in.repository.optional.leave.blank")}</span>
          <input
            type="text"
            placeholder={t("intake.for.example.skills.my.skill")}
            value={skillPath}
            disabled={controlsDisabled}
            onChange={(event) => setSkillPath(event.target.value)}
          />
        </label>
        <label className="field-stack">
          <span className="field-label">{t("intake.branch.or.tag.optional")}</span>
          <input
            type="text"
            placeholder={t("intake.repository.default.branch")}
            value={ref}
            disabled={controlsDisabled}
            onChange={(event) => setRef(event.target.value)}
          />
        </label>
      </div>

      <Failure error={error} />

      <div className="dialog-actions">
        <button type="button" className="secondary" disabled={controlsDisabled} onClick={onCancel}>{t("common.cancel")}</button>
        <button type="submit" disabled={controlsDisabled || !link.trim()}>
          {busy ? <Loading>{t("intake.linking")}</Loading> : t("intake.confirm.link")}
        </button>
      </div>
    </form>
  );
}
