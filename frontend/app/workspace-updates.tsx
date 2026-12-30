import { useEffect, useState } from "react";
import { listWorkspaceUpdates, restoreWorkspaceUpdate } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Dialog, OperationFeedback, OverlayStack, useConfirm, useSkillOperation } from "./skill-ui";

type Update = { id: string; directory: string; updatedAt: string; restored?: boolean };

export function WorkspaceUpdates({ root, onClose, onChanged }: {
  root: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<Update[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const operation = useSkillOperation();
  const { confirm, dialog } = useConfirm();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void listWorkspaceUpdates<{ items?: Update[] }>({ directory: root }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setItems(result.items ?? []); })
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [root, revision]);

  async function restore(item: Update) {
    const ok = await confirm({
      title: t("wup.confirmTitle"),
      message: t("wup.confirmMessage", { dir: item.directory }),
      confirmLabel: t("wup.confirmLabel"),
    });
    if (!ok) return;
    await operation.run(item.id, async () => {
      await restoreWorkspaceUpdate({ directory: item.directory, id: item.id });
      operation.setNotice(t("wup.restoredNotice"));
      setRevision((value) => value + 1);
      onChanged();
    });
  }

  return (
    <Dialog title={t("wup.title")} compact disableClose={!!operation.busy} onClose={onClose}>
      <div className="form-stack">
        <p className="hint">{t("wup.intro")}</p>
        <OverlayStack>
          <OperationFeedback {...operation} floating />
        </OverlayStack>
        {loading ? <Loading>{t("wup.loading")}</Loading> : error ? (
          <p role="alert">{error} <button type="button" className="text-button" onClick={() => setRevision((value) => value + 1)}>{t("common.retry")}</button></p>
        ) : !items.length ? <p className="hint">{t("wup.empty")}</p> : (
          <div className="workspace-trash-list">
            {items.map((item) => (
              <div key={item.id} className="workspace-trash-item">
                <div className="workspace-trash-info">
                  <strong title={item.directory}>{item.directory.split("/").pop()}</strong>
                  <span className="hint">{item.restored ? t("wup.kindRestore") : t("wup.kindUpdate")} · {new Date(item.updatedAt).toLocaleString(locale)}</span>
                  <details className="disclosure"><summary>{t("wup.location")}</summary><code>{item.directory}</code></details>
                </div>
                <button type="button" className="secondary" disabled={!!operation.busy} onClick={() => void restore(item)}>
                  {operation.busy === item.id ? t("wup.restoring") : item.restored ? t("wup.undoRestore") : t("wup.restorePrevious")}
                </button>
              </div>
            ))}
          </div>
        )}
        {dialog}
      </div>
    </Dialog>
  );
}
