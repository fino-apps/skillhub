import { useEffect } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ThemeToggle } from "@/app/theme-toggle";
import { isDesktop } from "@/lib/config";

const projectTitle = isDesktop ? "SkillHub" : "skillhub | fino";

export default function AppLayout() {
  const { pathname } = useLocation();

  useEffect(() => {
    const pageTitle = pathname === "/issues" ? "Issues" : pathname === "/console" ? "API Console" : pathname === "/discover" ? "发现" : pathname === "/workspace" ? "工作区" : pathname === "/settings" ? "设置" : "";
    document.title = pageTitle ? `${pageTitle} | ${projectTitle}` : projectTitle;
  }, [pathname]);

  const inLibrary = pathname === "/" || pathname.startsWith("/skills/");
  return <div className="desktop-app">
      <aside className="desktop-sidebar">
        <Link className="desktop-brand" to="/" aria-label="SkillHub 首页"><span>SkillHub</span><span aria-hidden="true">S</span></Link>
        <nav className="desktop-navigation" aria-label="主导航">
          <Link className="desktop-nav-link" to="/" aria-current={inLibrary ? "page" : undefined} title="技能库">
            <span className="desktop-nav-icon" aria-hidden="true">▣</span><span className="desktop-nav-label">技能库</span>
          </Link>
          <NavLink className="desktop-nav-link" to="/discover" title="发现">
            <span className="desktop-nav-icon" aria-hidden="true">◇</span><span className="desktop-nav-label">发现</span>
          </NavLink>
          <NavLink className="desktop-nav-link" to="/workspace" title="工作区">
            <span className="desktop-nav-icon" aria-hidden="true">▢</span><span className="desktop-nav-label">工作区</span>
          </NavLink>
          {!isDesktop && <>
            <NavLink className="desktop-nav-link" to="/console" title="API Console">
              <span className="desktop-nav-icon" aria-hidden="true">⌘</span><span className="desktop-nav-label">API Console</span>
            </NavLink>
            <NavLink className="desktop-nav-link" to="/issues" title="Issues">
              <span className="desktop-nav-icon" aria-hidden="true">☷</span><span className="desktop-nav-label">Issues</span>
            </NavLink>
          </>}
        </nav>
        <nav className="desktop-sidebar-bottom" aria-label="应用设置">
          {!isDesktop && <ThemeToggle />}
          <NavLink className="desktop-nav-link" to="/settings" title="设置">
            <span className="desktop-nav-icon" aria-hidden="true">⚙</span><span className="desktop-nav-label">设置</span>
          </NavLink>
        </nav>
      </aside>
      <div className="desktop-content">{isDesktop && <ThemeToggle followSystem />}<Outlet /></div>
    </div>;
}
