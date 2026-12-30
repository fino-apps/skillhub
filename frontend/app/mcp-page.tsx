import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { getSkillhubMcp } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { message } from "./library-api";
import { Loading } from "./loading";
import McpConnect, { type McpConnection } from "./mcp-connect";
import McpServers from "./mcp-servers";
import { PageState, LoadError, OperationFeedback, OverlayStack, Tabs, useConfirm } from "./skill-ui";

export default function McpPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const [mcpSupport, setMcpSupport] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [capabilityError, setCapabilityError] = useState("");
  const [initialConnection, setInitialConnection] = useState<McpConnection | null>(null);
  const [syncAvailable, setSyncAvailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { confirm, dialog: confirmDialog } = useConfirm();

  const view: "skillhub" | "servers" = params.get("tab") === "servers" ? "servers" : "skillhub";

  useEffect(() => {
    if (!notice || error) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, error]);

  useEffect(() => {
    const controller = new AbortController();
    setCapabilityError("");
    void getSkillhubMcp<Partial<McpConnection> & { supported?: boolean; syncAvailable?: boolean }>({}, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setMcpSupport(!!result.supported);
      if (result.supported && result.port) {
        setInitialConnection({
          enabled: !!result.enabled,
          running: !!result.running,
          port: result.port,
          token: result.token ?? "",
          error: result.error,
          configStatus: result.configStatus,
          connectedClients: result.connectedClients ?? [],
        });
      }
      setSyncAvailable(!!result.syncAvailable);
    }).catch((err) => {
      if (!controller.signal.aborted) setCapabilityError(message(err));
    });
    return () => controller.abort();
  }, [attempt]);

  function setView(next: "skillhub" | "servers") {
    const updated = new URLSearchParams(params);
    if (next === "servers") updated.set("tab", "servers");
    else updated.delete("tab");
    setParams(updated, { replace: true });
  }

  const pageHeading = (
    <div className="page-detail-heading">
      <div>
        <div className="page-toolbar"><h1 className="page-heading">{t("mcp.heading")}</h1></div>
        <p className="detail-purpose">{view === "servers" ? t("mcp.purpose.servers") : t("mcp.purpose.skillhub")}</p>
      </div>
    </div>
  );

  if (capabilityError) return <main className="page-shell mcp-page">{pageHeading}<LoadError title={t("mcp.loadError")} error={capabilityError} retry={() => setAttempt((value) => value + 1)} /></main>;
  if (mcpSupport === null) return <main className="page-shell mcp-page">{pageHeading}<p role="status" className="empty-state"><Loading>{t("mcp.loading")}</Loading></p></main>;
  if (!mcpSupport) {
    return (
      <main className="page-shell mcp-page">
        {pageHeading}
        <PageState title={t("mcp.unsupportedTitle")} description={t("mcp.unsupportedDesc")}>
          <Link to="/">{t("mcp.goLibrary")}</Link>
          <details className="disclosure"><summary>{t("mcp.requirementsTitle")}</summary>{t("mcp.requirementsDesc")}</details>
        </PageState>
      </main>
    );
  }

  return (
    <main className="page-shell mcp-page">
      {pageHeading}
      <Tabs
        label={t("mcp.tabs.label")}
        value={view}
        items={[{ value: "skillhub", label: t("mcp.tabs.skillhub") }, { value: "servers", label: t("mcp.tabs.servers") }]}
        onChange={setView}
      />

      {(error || notice) && (
        <OverlayStack>
          <OperationFeedback error={error} notice={notice} floating dismiss={() => { setError(""); setNotice(""); }} />
        </OverlayStack>
      )}

      <div hidden={view !== "skillhub"}>
        <McpConnect initialConnection={initialConnection} confirm={confirm} onError={setError} onNotice={setNotice} />
      </div>

      <div hidden={view !== "servers"}>
        <McpServers syncAvailable={syncAvailable} confirm={confirm} onError={setError} onNotice={setNotice} />
      </div>

      {confirmDialog}
    </main>
  );
}
