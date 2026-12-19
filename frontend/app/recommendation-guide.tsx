import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Loading } from "./loading";
import { CopyButton } from "./skill-ui";
import type { useRecommendationPrompt } from "./use-recommendation-runner";

export function RecommendationGuide({ prompt, text, needsConnection, onClose, children }: {
  prompt: ReturnType<typeof useRecommendationPrompt>;
  text: string;
  needsConnection: boolean;
  onClose?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="form-stack">
      <div className="field-stack">
        <span className="field-label">交给 AI 助手分析</span>
        <p className="hint">将指令粘贴到已连接 skillhub 的助手中。助手提交建议后，回到项目推荐查看并选择要安装的技能。</p>
        <p className="hint">
          {needsConnection ? "本机连接服务尚未启动。" : "还没连接？"}
          <Link to="/mcp" onClick={onClose}>连接 AI 助手</Link>
        </p>
      </div>
      {prompt.failed ? (
        <p role="alert">无法读取推荐指令。<button type="button" className="text-button" onClick={prompt.retry}>重试</button></p>
      ) : !prompt.template ? <Loading>正在准备指令…</Loading> : text && (
        <details className="disclosure">
          <summary>查看完整指令</summary>
          <pre className="code-block recommendation-prompt-preview">{text}</pre>
        </details>
      )}
      <div className="dialog-actions">
        {children}
        {onClose && <button type="button" className="secondary" onClick={onClose}>关闭</button>}
        <CopyButton value={text} disabled={!text} label="复制推荐指令" copiedLabel="已复制，去助手中粘贴" variant="primary" withIcon />
      </div>
    </div>
  );
}
