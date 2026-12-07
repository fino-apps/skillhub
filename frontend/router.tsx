import type { ComponentType } from "react";
import { Link, Navigate, createBrowserRouter } from "react-router-dom";
import AppLayout from "@/app/app-layout";

type PageModule = { default: ComponentType };

function lazyPage(load: () => Promise<PageModule>) {
  return async () => ({ Component: (await load()).default });
}

function RouteLoading() {
  return (
    <main className="home-shell" aria-busy="true">
      <section className="home-hero" aria-live="polite">
        <p className="eyebrow">FINO</p>
        <h1>Loading page</h1>
        <p className="home-copy">Loading…</p>
      </section>
    </main>
  );
}

function NotFoundPage() {
  return (
    <main className="home-shell">
      <section className="home-hero" aria-labelledby="not-found-title">
        <p className="eyebrow">404</p>
        <h1 id="not-found-title">Page not found.</h1>
        <p className="home-copy">The requested page does not exist.</p>
        <Link className="home-link primary" to="/">Return home</Link>
      </section>
    </main>
  );
}

function RouteError() {
  return (
    <main className="home-shell">
      <section className="home-hero" role="alert">
        <h1>页面加载失败</h1>
        <p className="home-copy">请刷新页面后再试。</p>
        <button type="button" onClick={() => window.location.reload()}>刷新页面</button>
      </section>
    </main>
  );
}

export const router = createBrowserRouter([
  {
    Component: AppLayout,
    ErrorBoundary: RouteError,
    HydrateFallback: RouteLoading,
    children: [
      { index: true, lazy: lazyPage(() => import("@/app/home-page")) },
      { path: "skills/:skillId", lazy: lazyPage(() => import("@/app/skill-detail")) },
      { path: "mcp", lazy: lazyPage(() => import("@/app/mcp-page")) },
      { path: "discover", lazy: lazyPage(() => import("@/app/discover-page")) },
      { path: "workspace", lazy: lazyPage(() => import("@/app/workspace-page")) },
      { path: "workspace/skill", lazy: lazyPage(() => import("@/app/workspace-skill-detail")) },
      { path: "settings", element: <Navigate to="/" replace /> },
      { path: "console", lazy: lazyPage(() => import("@/app/console/page")) },
      { path: "issues", lazy: lazyPage(() => import("@/app/issues/page")) },
      { path: "*", Component: NotFoundPage },
    ],
  },
]);
