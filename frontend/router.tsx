import type { ComponentType } from "react";
import { Link, Navigate, createBrowserRouter, createHashRouter, type RouteObject } from "react-router-dom";
import AppLayout from "@/app/app-layout";
import { Loading } from "@/app/loading";
import { isDemo } from "@/lib/config";

type PageModule = { default: ComponentType };

function lazyPage(load: () => Promise<PageModule>) {
  return async () => ({ Component: (await load()).default });
}

function RouteLoading() {
  return (
    <main className="route-fallback" aria-busy="true">
      <p className="route-fallback-eyebrow">skillhub</p>
      <h1>正在加载页面</h1>
      <p role="status"><Loading>请稍候…</Loading></p>
    </main>
  );
}

function NotFoundPage() {
  return (
    <main className="route-fallback" aria-labelledby="not-found-title">
      <p className="route-fallback-eyebrow">404</p>
      <h1 id="not-found-title">页面不存在</h1>
      <p>访问的地址无效或已被移除。</p>
      <Link className="route-fallback-link" to="/">返回技能库</Link>
    </main>
  );
}

function RouteError() {
  return (
    <main className="route-fallback" role="alert">
      <h1>页面加载失败</h1>
      <p>请刷新页面后再试。</p>
      <button type="button" onClick={() => window.location.reload()}>刷新页面</button>
    </main>
  );
}

const routes: RouteObject[] = [
  {
    Component: AppLayout,
    ErrorBoundary: RouteError,
    HydrateFallback: RouteLoading,
    children: [
      { index: true, lazy: lazyPage(() => import("@/app/home-page")) },
      { path: "skills/:skillId", lazy: lazyPage(() => import("@/app/skill-detail")) },
      { path: "stats", lazy: lazyPage(() => import("@/app/stats-page")) },
      { path: "mcp", lazy: lazyPage(() => import("@/app/mcp-page")) },
      { path: "discover", lazy: lazyPage(() => import("@/app/discover-page")) },
      { path: "discover/recommendations", lazy: lazyPage(() => import("@/app/recommendations-page")) },
      { path: "workspace", lazy: lazyPage(() => import("@/app/workspace-page")) },
      { path: "workspace/skill", lazy: lazyPage(() => import("@/app/workspace-skill-detail")) },
      { path: "settings", element: <Navigate to="/" replace /> },
      { path: "console", lazy: lazyPage(() => import("@/app/console/page")) },
      { path: "issues", lazy: lazyPage(() => import("@/app/issues/page")) },
      { path: "*", Component: NotFoundPage },
    ],
  },
];

export const router = isDemo ? createHashRouter(routes) : createBrowserRouter(routes);
