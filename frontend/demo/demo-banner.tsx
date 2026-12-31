import { t } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { RotateCcw, ExternalLink } from "lucide-react";

export function DemoBanner() {
  useI18n();
  return (
    <div className="demo-banner" role="region" aria-label={t("demo.banner.aria")}>
      <div className="demo-banner-info">
        <span className="demo-banner-badge">{t("demo.banner.badge")}</span>
        <span>{t("demo.banner.desc")}</span>
      </div>
      <div className="demo-banner-actions">
        <button
          type="button"
          className="demo-banner-button"
          onClick={() => window.dispatchEvent(new CustomEvent("skillhub-demo-reset-request"))}
        >
          <RotateCcw size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>{t("demo.banner.reset")}</span>
        </button>
        <a
          className="demo-banner-link"
          href="https://github.com/fino-apps/skillhub/releases"
          target="_blank"
          rel="noreferrer"
        >
          <span>{t("demo.banner.download")}</span>
          <ExternalLink size={13} strokeWidth={1.8} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
