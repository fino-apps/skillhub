import { useCallback, useEffect, useMemo, useState } from "react";
import {
  applyGlobalInstructionsSync,
  getGlobalInstructions,
  previewGlobalInstructionsSync,
  restoreGlobalInstructionsSync,
  saveGlobalInstructions,
} from "@/generated/api-client";
import { TextDiffViewer } from "./compare-panel";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Dialog, LoadError, OperationFeedback, OverlayStack, SegmentedControl, useConfirm } from "./skill-ui";

type InstructionTarget = {
  client: string;
  label: string;
  path: string;
  detected?: boolean;
  status: string;
  contentHash?: string;
  backupPath?: string;
  note?: string;
  error?: string;
  currentContent?: string;
};

type InstructionState = {
  content?: string;
  updatedAt?: string;
  revision?: string;
  sourcePath?: string;
  targets?: InstructionTarget[];
};

type InstructionDiff = {
  client: string;
  label: string;
  path: string;
  status: string;
  currentContent?: string;
  nextContent?: string;
  backupPath?: string;
  warning?: string;
};

type SyncMode = "managed_block" | "replace";

const targetStatusLabels: Record<string, string> = {
  synced: "已同步",
  outdated: "待更新",
  missing: "未创建",
  unmanaged: "未托管",
  symlink: "软链接 · 跳过",
  error: "错误",
};

const diffStatusLabels: Record<string, string> = {
  create: "新建",
  update: "更新",
  unchanged: "无变化",
  skip: "跳过",
  error: "错误",
};

export function GlobalInstructionsDialog({
  onClose,
}: {
  onClose: () => void;
}) {
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"edit" | "preview">("edit");
  const [mode, setMode] = useState<SyncMode>("managed_block");
  const [state, setState] = useState<InstructionState>({});
  const [draft, setDraft] = useState("");
  const [selectedClients, setSelectedClients] = useState<string[]>([]);
  const [diffs, setDiffs] = useState<InstructionDiff[]>([]);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async (keepSelection = false, preserveDraft = false, signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const next = await getGlobalInstructions<InstructionState>({}, { signal });
      if (signal?.aborted) return;
      setState(next);
      if (!preserveDraft) {
        setDraft(next.content ?? "");
      }
      if (!keepSelection) {
        const defaults = (next.targets ?? [])
          .filter((item) => item.detected && item.status !== "symlink")
          .map((item) => item.client);
        setSelectedClients(defaults);
      }
      setFeedback(null);
    } catch (error) {
      if (!signal?.aborted) setLoadError(message(error) || "读取全局指令失败。");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(false, false, controller.signal);
    return () => controller.abort();
  }, [load]);

  const targets = state.targets ?? [];
  const isDirty = draft !== (state.content ?? "");
  const writableDiffCount = useMemo(
    () => diffs.filter((item) => item.status === "create" || item.status === "update").length,
    [diffs],
  );

  function toggleClient(client: string) {
    setSelectedClients((previous) => (
      previous.includes(client) ? previous.filter((item) => item !== client) : [...previous, client]
    ));
    setDiffs([]);
  }

  async function handleImport(target: InstructionTarget) {
    const content = target.currentContent ?? "";
    if (!content.trim()) return;

    if (draft.trim() && draft !== content) {
      const ok = await confirm({
        title: `从 ${target.label} 导入主文本`,
        message: "当前编辑框已有内容，导入将替换编辑框中的草稿（点击保存或同步前不会改写磁盘）。",
        confirmLabel: "替换草稿",
        cancelLabel: "取消",
      });
      if (!ok) return;
    }

    setDraft(content);
    setDiffs([]);
    setFeedback({ kind: "ok", text: `已将 ${target.label} 的现有内容载入编辑框，保存或预览同步后生效。` });
  }

  async function saveDraft(): Promise<InstructionState | null> {
    const saved = await saveGlobalInstructions<InstructionState>({ content: draft });
    setState(saved);
    setDraft(saved.content ?? "");
    return saved;
  }

  async function handleSave() {
    setBusy(true);
    setFeedback(null);
    try {
      await saveDraft();
      setFeedback({ kind: "ok", text: "已保存个人全局指令主文本。" });
    } catch (error) {
      setFeedback({ kind: "error", text: message(error) || "保存全局指令失败。" });
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    if (selectedClients.length === 0) {
      setFeedback({ kind: "error", text: "请至少选择一个同步目标。" });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      if (isDirty) {
        await saveDraft();
      }
      const response = await previewGlobalInstructionsSync<{ diffs?: InstructionDiff[] }>({
        clients: selectedClients,
        mode,
      });
      setDiffs(response.diffs ?? []);
      setView("preview");
    } catch (error) {
      setFeedback({ kind: "error", text: message(error) || "生成同步预览失败。" });
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    if (selectedClients.length === 0 || writableDiffCount === 0) return;

    setBusy(true);
    setFeedback(null);
    try {
      await applyGlobalInstructionsSync<{ targets?: InstructionTarget[] }>({
        clients: selectedClients,
        mode,
        expectedRevision: state.revision ?? "",
      });
      setDiffs([]);
      await load(true);
      setView("edit");
      setFeedback({ kind: "ok", text: `已备份并同步 ${writableDiffCount} 个目标文件。` });
    } catch (error) {
      setFeedback({ kind: "error", text: message(error) || "应用同步失败。" });
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore(target: InstructionTarget) {
    const ok = await confirm({
      title: `恢复 ${target.label} 备份`,
      message: `将用最近一次备份覆盖 ${target.path}。`,
      confirmLabel: "确认恢复",
      cancelLabel: "取消",
    });
    if (!ok) return;

    setBusy(true);
    setFeedback(null);
    try {
      await restoreGlobalInstructionsSync<InstructionTarget>({
        client: target.client,
        backupPath: target.backupPath ?? "",
      });
      await load(true, true);
      setDiffs([]);
      setFeedback({ kind: "ok", text: `已恢复 ${target.label} 的最近备份。` });
    } catch (error) {
      setFeedback({ kind: "error", text: message(error) || "恢复备份失败。" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <Dialog
      title="全局指令（平台级）"
      className="global-instructions-dialog"
      disableClose={busy}
      dismissOnBackdrop={!busy}
      onClose={onClose}
    >
      <div className="form-stack">
        <p className="hint">在这里统一编辑各助手的个人指令。同步不会修改项目中的 AGENTS.md。</p>
        <SegmentedControl
          label="全局指令视图"
          disabled={loading || busy || !!loadError}
          value={view}
          onChange={(next) => {
            if (next === "preview" && diffs.length === 0) {
              void handlePreview();
              return;
            }
            setView(next as "edit" | "preview");
          }}
          items={[
            { value: "edit", label: "编辑与目标" },
            { value: "preview", label: isDirty ? "保存并预览" : `同步预览${diffs.length ? ` (${writableDiffCount})` : ""}` },
          ]}
        />

        {feedback && (
          <OverlayStack>
            <OperationFeedback
              notice={feedback.kind === "ok" ? feedback.text : undefined}
              error={feedback.kind === "error" ? feedback.text : undefined}
              floating
              dismiss={() => setFeedback(null)}
            />
          </OverlayStack>
        )}

        {loading ? (
          <Loading>正在读取全局指令…</Loading>
        ) : loadError ? (
          <LoadError title="无法读取全局指令" error={loadError} retry={() => void load(Boolean(state.revision), isDirty)} />
        ) : view === "edit" ? (
          <>
            <div className="field-group">
              <div className="global-instructions-meta">
                <label className="field-label" htmlFor="global-instructions-editor">个人全局指令主文本（Markdown）</label>
                {state.updatedAt && <span className="hint">更新于 {new Date(state.updatedAt).toLocaleString("zh-CN")}</span>}
              </div>
              <textarea
                id="global-instructions-editor"
                className="global-instructions-editor"
                rows={10}
                readOnly={busy}
                value={draft}
                placeholder="例如：&#10;- 使用中文回复&#10;- 修改代码后运行相关测试"
                onChange={(event) => {
                  setDraft(event.target.value);
                  setDiffs([]);
                }}
              />
              {state.sourcePath && <p className="hint">主文件：{state.sourcePath}</p>}
            </div>

            <div className="field-group">
              <div className="global-instructions-meta">
                <span className="field-label">同步模式</span>
              </div>
              <SegmentedControl
                label="同步模式"
                disabled={busy}
                value={mode}
                onChange={(next) => {
                  setMode(next as SyncMode);
                  setDiffs([]);
                }}
                items={[
                  { value: "managed_block", label: "托管块合并（推荐）" },
                  { value: "replace", label: "整文件替换" },
                ]}
              />
              <p className="hint">
                {mode === "managed_block"
                  ? "只更新由 skillhub 管理的段落，保留文件中的其他指令。"
                  : "以主文本覆盖目标文件全文（覆盖前自动备份）。"}
              </p>
            </div>

            <div className="field-group">
              <span className="field-label">同步目标</span>
              <div className="global-instructions-targets">
                {targets.map((target) => {
                  const checked = selectedClients.includes(target.client);
                  const isSymlink = target.status === "symlink";
                  const hasContent = !!target.currentContent?.trim();
                  return (
                    <div className="field-card global-instructions-target-card" key={target.client}>
                      <div className="global-instructions-target">
                        <label className="checkbox-row global-instructions-target-main">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy || isSymlink}
                            onChange={() => toggleClient(target.client)}
                          />
                          <span className="global-instructions-target-info">
                            <span className="global-instructions-target-title">
                              <strong>{target.label}</strong>
                              <span className="global-instructions-status" data-status={target.status}>
                                {targetStatusLabels[target.status] ?? target.status}
                              </span>
                              {target.detected && <span className="hint">已检测到</span>}
                            </span>
                            <code className="global-instructions-path">{target.path}</code>
                            {(target.error || target.note) && (
                              <span className="hint">{target.error || target.note}</span>
                            )}
                          </span>
                        </label>
                        <div className="global-instructions-target-actions">
                          {hasContent && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => void handleImport(target)}
                            >
                              导入为主文本
                            </button>
                          )}
                          {target.backupPath && !isSymlink && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => void handleRestore(target)}
                            >
                              恢复备份
                            </button>
                          )}
                        </div>
                      </div>
                      {hasContent && (
                        <details className="disclosure global-instructions-preview">
                          <summary>查看当前内容</summary>
                          <pre className="code-block global-instructions-code">{target.currentContent}</pre>
                        </details>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={onClose}>
                关闭
              </button>
              <button type="button" className="secondary" disabled={busy || !isDirty} onClick={() => void handleSave()}>
                保存主文本
              </button>
              <button type="button" disabled={busy || selectedClients.length === 0} onClick={() => void handlePreview()}>
                {isDirty ? "保存并预览同步" : "预览同步"}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="global-instructions-diffs">
              {diffs.map((diff) => (
                <div className="field-card global-instructions-diff-card" key={diff.client}>
                  <div className="global-instructions-meta">
                    <span className="global-instructions-target-title">
                      <strong>{diff.label}</strong>
                      <span className="global-instructions-status" data-status={diff.status}>
                        {diffStatusLabels[diff.status] ?? diff.status}
                      </span>
                    </span>
                    <code className="global-instructions-path">{diff.path}</code>
                  </div>
                  {diff.warning && <p className="hint">{diff.warning}</p>}
                  {(diff.status === "create" || diff.status === "update") && (
                    <TextDiffViewer
                      label={`${diff.label} 同步差异`}
                      oldValue={diff.currentContent ?? ""}
                      newValue={diff.nextContent ?? ""}
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setView("edit")}>
                返回编辑
              </button>
              <button
                type="button"
                disabled={busy || writableDiffCount === 0}
                onClick={() => void handleApply()}
              >
                {busy ? "正在同步…" : `确认备份并同步 (${writableDiffCount})`}
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
    {confirmDialog}
    </>
  );
}
