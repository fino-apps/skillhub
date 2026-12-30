import type { ComponentType } from "react";
import { Link, Navigate, createBrowserRouter, createHashRouter, type RouteObject } from "react-router-dom";
import AppLayout from "@/app/app-layout";
import { Loading } from "@/app/loading";
import { useI18n } from "@/i18n/context";
import { isDemo } from "@/lib/config";

type PageModule = { default: ComponentType };

function lazyPage(load: () => Promise<PageModule>) {
  return async () => ({ Component: (await load()).default });
}

function RouteLoading() {
  const { t } = useI18n();
  return (
    <main className="route-fallback" aria-busy="true">
      <p className="route-fallback-eyebrow">skillhub</p>
      <h1>{t("router.loadingTitle")}</h1>
      <p role="status"><Loading>{t("router.loadingHint")}</Loading></p>
    </main>
  );
}

function NotFoundPage() {
  const { t } = useI18n();
  return (
    <main className="route-fallback" aria-labelledby="not-found-title">
      <p className="route-fallback-eyebrow">404</p>
      <h1 id="not-found-title">{t("router.notFoundTitle")}</h1>
      <p>{t("router.notFoundHint")}</p>
      <Link className="route-fallback-link" to="/">{t("router.backToLibrary")}</Link>
    </main>
  );
}

function RouteError() {
  const { t } = useI18n();
  return (
    <main className="route-fallback" role="alert">
      <h1>{t("router.errorTitle")}</h1>
      <p>{t("router.errorHint")}</p>
      <button type="button" onClick={() => window.location.reload()}>{t("router.refresh")}</button>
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
