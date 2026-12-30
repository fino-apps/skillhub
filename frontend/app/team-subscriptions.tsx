import { t } from "@/i18n";
import { RefreshCw, Trash2 } from "lucide-react";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { previewImport } from "@/generated/api-client";
import { parseGitHubLocation } from "./github-url";
import { message, type Candidate } from "./library-api";
import { Loading } from "./loading";
import { Failure } from "./skill-ui";

export type TeamSubscription = {
  id: string;
  name: string;
  url: string;
  lastCheckedAt?: string;
  lastCommitSha?: string;
  latestCommitSha?: string;
  lastSkillCount?: number;
};

type CheckState = {
  busy?: boolean;
  error?: string;
  commitSha?: string;
  skillCount?: number;
  hasChange?: boolean;
  checked?: boolean;
};

const STORAGE_KEY = "skillhub.team-subscriptions.v1";

function loadSubscriptions(): TeamSubscription[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.id === "string" && typeof item.url === "string") : [];
  } catch {
    return [];
  }
}

function saveSubscriptions(items: TeamSubscription[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export default function TeamSubscriptions({
  onSelectForImport,
}: {
  onSelectForImport: (url: string) => void;
}) {
  const [items, setItems] = useState<TeamSubscription[]>(() => loadSubscriptions());
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const [checkingAll, setCheckingAll] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  function persist(next: TeamSubscription[]) {
    setItems(next);
    saveSubscriptions(next);
  }

  function addSubscription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedUrl = url.trim();
    const trimmedName = name.trim();
    if (!trimmedUrl) {
      setFormError(t("team.urlRequired"));
      return;
    }
    try {
      const parsed = parseGitHubLocation(trimmedUrl);
      const normalizedUrl = trimmedUrl.replace(/\/+$/, "");
      if (items.some((item) => item.url.replace(/\/+$/, "").toLowerCase() === normalizedUrl.toLowerCase())) {
        setFormError(t("team.exists"));
        return;
      }
      const defaultName = trimmedName || parsed.skillPath.split("/").filter(Boolean).pop() || parsed.repositoryUrl.split("/").pop() || "团队订阅源";
      const nextItem: TeamSubscription = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: defaultName,
        url: normalizedUrl,
      };
      persist([nextItem, ...items]);
      setName("");
      setUrl("");
      setFormError("");
      setNotice("");
    } catch (err) {
      setFormError(message(err));
    }
  }

  function exportList() {
    if (!items.length) return;
    const payload = items.map(({ name: itemName, url: itemUrl }) => ({ name: itemName, url: itemUrl }));
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = "skillhub-team-subscriptions.json";
    link.click();
    URL.revokeObjectURL(href);
  }

  async function importList(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFormError("");
    setNotice("");
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) {
        throw new Error(t("team.invalidManifest"));
      }
      const existing = new Set(items.map((item) => item.url.replace(/\/+$/, "").toLowerCase()));
      const added: TeamSubscription[] = [];
      for (const entry of parsed) {
        if (!entry || typeof entry.url !== "string") continue;
        const normalizedUrl = entry.url.trim().replace(/\/+$/, "");
        if (!normalizedUrl || existing.has(normalizedUrl.toLowerCase())) continue;
        const loc = parseGitHubLocation(normalizedUrl);
        existing.add(normalizedUrl.toLowerCase());
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: (typeof entry.name === "string" && entry.name.trim()) || loc.skillPath.split("/").filter(Boolean).pop() || loc.repositoryUrl.split("/").pop() || "团队订阅源",
          url: normalizedUrl,
        });
      }
      if (added.length > 0) {
        persist([...added, ...items]);
        setNotice(t("team.imported", { count: added.length }));
      } else {
        setNotice(t("team.noNew"));
      }
    } catch (err) {
      setFormError(message(err));
    }
  }

  function removeSubscription(id: string) {
    persist(items.filter((item) => item.id !== id));
    setChecks((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function checkOne(sub: TeamSubscription) {
    setChecks((prev) => ({ ...prev, [sub.id]: { busy: true } }));
    try {
      const source = parseGitHubLocation(sub.url);
      const result = await previewImport<{ resolvedCommitSha?: string; skills?: Candidate[] }>({ source, scanNested: true });
      const commitSha = result.resolvedCommitSha ?? "";
      const skillCount = (result.skills ?? []).filter((skill) => !skill.problem).length;
      const hasChange = Boolean(commitSha && commitSha !== sub.lastCommitSha);
      setChecks((prev) => ({
        ...prev,
        [sub.id]: { busy: false, commitSha, skillCount, hasChange, checked: true },
      }));
      setItems((current) => {
        const updated = current.map((item) => (
          item.id === sub.id
            ? { ...item, lastCheckedAt: new Date().toISOString(), latestCommitSha: commitSha || item.latestCommitSha, lastSkillCount: skillCount }
            : item
        ));
        saveSubscriptions(updated);
        return updated;
      });
    } catch (err) {
      setChecks((prev) => ({ ...prev, [sub.id]: { busy: false, error: message(err) } }));
    }
  }

  async function checkAll() {
    if (checkingAll || !items.length) return;
    setCheckingAll(true);
    try {
      for (const sub of items) {
        await checkOne(sub);
      }
    } finally {
      setCheckingAll(false);
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">{t("team.help")}</p>

      <form className="form-stack" onSubmit={addSubscription}>
        <label>
          {t("team.name")}
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("team.namePlaceholder")}
            maxLength={64}
          />
        </label>
        <label>
          {t("team.url")}
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://github.com/org/repo/tree/main/skills"
            required
          />
        </label>
        <Failure error={formError} />
        {notice && <p className="hint" role="status">{notice}</p>}
        <div className="action-row">
          <button type="submit">{t("team.add")}</button>
          {items.length > 0 && (
            <button type="button" className="secondary" disabled={checkingAll} onClick={() => void checkAll()}>
              <RefreshCw size={14} strokeWidth={1.7} aria-hidden="true" />
              <span>{checkingAll ? t("team.checking") : t("team.checkAll")}</span>
            </button>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => void importList(event)}
          />
          <button type="button" className="secondary" onClick={() => importInputRef.current?.click()}>
            {t("team.importManifest")}
          </button>
          {items.length > 0 && (
            <button type="button" className="secondary" onClick={exportList}>
              {t("team.exportManifest")}
            </button>
          )}
        </div>
      </form>

      {items.length === 0 ? (
        <p className="empty-state">{t("team.empty")}</p>
      ) : (
        <ul className="candidate-list">
          {items.map((sub) => {
            const state = checks[sub.id];
            return (
              <li key={sub.id}>
                <div className="candidate-item-row">
                  <div className="candidate-item-content">
                    <div className="candidate-item-header">
                      <strong>{sub.name}</strong>
                      {state?.checked && (
                        <span className={`badge${state.hasChange ? " is-accent" : " is-ok"}`}>
                          {state.hasChange ? t("team.update") : t("team.latest")}
                        </span>
                      )}
                      {typeof (state?.skillCount ?? sub.lastSkillCount) === "number" && (
                        <small>{t("team.skillCount", { count: state?.skillCount ?? sub.lastSkillCount ?? 0 })}</small>
                      )}
                    </div>
                    <small>{sub.url}</small>
                    {(state?.commitSha || sub.lastCommitSha) && (
                      <small>{t("team.commit")}<code>{(state?.commitSha || sub.lastCommitSha || "").slice(0, 7)}</code></small>
                    )}
                    {state?.error && <span className="error-text">{state.error}</span>}
                  </div>
                  <div className="action-row">
                    <button type="button" className="secondary" disabled={state?.busy || checkingAll} onClick={() => void checkOne(sub)}>
                      {state?.busy ? <Loading>{t("team.checking")}</Loading> : t("team.check")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const acknowledged = state?.commitSha || sub.latestCommitSha;
                        if (acknowledged) {
                          setItems((current) => {
                            const updated = current.map((item) => (
                              item.id === sub.id ? { ...item, lastCommitSha: acknowledged } : item
                            ));
                            saveSubscriptions(updated);
                            return updated;
                          });
                        }
                        onSelectForImport(sub.url);
                      }}
                    >
                      {t("team.preview")}
                    </button>
                    <button
                      type="button"
                      className="secondary toolbar-icon-button"
                      aria-label={t("team.removeAria", { name: sub.name })}
                      title={t("team.remove")}
                      onClick={() => removeSubscription(sub.id)}
                    >
                      <Trash2 size={14} strokeWidth={1.7} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
