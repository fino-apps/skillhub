import { RotateCcw, ExternalLink } from "lucide-react";

export function DemoBanner() {
  return (
    <div className="demo-banner" role="region" aria-label="在线演示提示">
      <div className="demo-banner-info">
        <span className="demo-banner-badge">在线演示</span>
        <span>使用示例数据，仅在当前浏览器生效；本机扫描与 MCP 配置需使用桌面版。</span>
      </div>
      <div className="demo-banner-actions">
        <button
          type="button"
          className="demo-banner-button"
          onClick={() => window.dispatchEvent(new CustomEvent("skillhub-demo-reset-request"))}
        >
          <RotateCcw size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>重置数据</span>
        </button>
        <a
          className="demo-banner-link"
          href="https://github.com/fino-apps/skillhub/releases"
          target="_blank"
          rel="noreferrer"
        >
          <span>下载桌面版</span>
          <ExternalLink size={13} strokeWidth={1.8} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
