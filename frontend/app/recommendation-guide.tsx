import { t } from "@/i18n";
import { useI18n } from "@/i18n/context";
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
  const { locale } = useI18n();
  const sep = locale === "en-US" ? " " : "";
  return (
    <div className="form-stack">
      <div className="field-stack">
        <span className="field-label">{t("review.have.an.ai.assistant.analyze.it")}</span>
        <p className="hint">{t("review.paste.the.prompt.into.an.assistant")}</p>
        <p className="hint">
          {needsConnection ? t("review.the.local.connection.service.is.not") : t("review.not.connected.yet")}
          {sep}
          <Link to="/mcp" onClick={onClose}>{t("review.connect.ai.assistants")}</Link>
        </p>
      </div>
      {prompt.failed ? (
        <p role="alert">{t("review.unable.to.load.the.recommendation.prompt")}{sep}<button type="button" className="text-button" onClick={prompt.retry}>{t("review.retry")}</button></p>
      ) : !prompt.template ? <Loading>{t("review.preparing.prompt")}</Loading> : text && (
        <details className="disclosure">
          <summary>{t("review.view.full.prompt")}</summary>
          <pre className="code-block recommendation-prompt-preview">{text}</pre>
        </details>
      )}
      <div className="dialog-actions">
        {children}
        {onClose && <button type="button" className="secondary" onClick={onClose}>{t("review.close")}</button>}
        <CopyButton value={text} disabled={!text} label={t("review.copy.recommendation.prompt")} copiedLabel={t("review.copied.paste.it.into.your.assistant")} variant="primary" withIcon />
      </div>
    </div>
  );
}
