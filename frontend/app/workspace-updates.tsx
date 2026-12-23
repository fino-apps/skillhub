import { useEffect, useState } from "react";
import { listWorkspaceUpdates, restoreWorkspaceUpdate } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Dialog, OperationFeedback, OverlayStack, useConfirm, useSkillOperation } from "./skill-ui";

type Update = { id: string; directory: string; updatedAt: string; restored?: boolean };

export function WorkspaceUpdates({ root, onClose, onChanged }: {
  root: string;
  onClose: () => void;
  onChanged: () => void;
}) {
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
      title: "恢复到这次操作之前？",
      message: `将替换「${item.directory}」中的技能文件，并备份当前内容。技能库中的版本不受影响。`,
      confirmLabel: "确认恢复",
    });
    if (!ok) return;
    await operation.run(item.id, async () => {
      await restoreWorkspaceUpdate({ directory: item.directory, id: item.id });
      operation.setNotice("已恢复。可通过最新记录撤销这次恢复。");
      setRevision((value) => value + 1);
      onChanged();
    });
  }

  return (
    <Dialog title="更新记录" compact disableClose={!!operation.busy} onClose={onClose}>
      <div className="form-stack">
        <p className="hint">可逐次回到更新前。若文件或关联已改变，恢复会停止，避免覆盖新修改。</p>
        <OverlayStack>
          <OperationFeedback {...operation} floating />
        </OverlayStack>
        {loading ? <Loading>正在读取记录…</Loading> : error ? (
          <p role="alert">{error} <button type="button" className="text-button" onClick={() => setRevision((value) => value + 1)}>重试</button></p>
        ) : !items.length ? <p className="hint">暂无更新记录。移出的技能请到回收站恢复。</p> : (
          <div className="workspace-trash-list">
            {items.map((item) => (
              <div key={item.id} className="workspace-trash-item">
                <div className="workspace-trash-info">
                  <strong title={item.directory}>{item.directory.split("/").pop()}</strong>
                  <span className="hint">{item.restored ? "恢复" : "更新"} · {new Date(item.updatedAt).toLocaleString("zh-CN")}</span>
                  <details className="disclosure"><summary>文件位置</summary><code>{item.directory}</code></details>
                </div>
                <button type="button" className="secondary" disabled={!!operation.busy} onClick={() => void restore(item)}>
                  {operation.busy === item.id ? "恢复中…" : item.restored ? "撤销恢复" : "恢复更新前版本"}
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
