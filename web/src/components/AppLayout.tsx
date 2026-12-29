import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { RankUpWatcher } from "./RankUpWatcher";

export function AppLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const isCasesLanding = location.pathname === "/cases";
  const isCaseDetail = /^\/cases\/[^/]+$/.test(location.pathname);
  const isTickets = location.pathname === "/tickets" || /^\/tickets\/[^/]+$/.test(location.pathname);
  const isTeamBoard = location.pathname === "/leaderboard";
  const isMyResults = location.pathname === "/results" || location.pathname === "/org";
  const isReviews = location.pathname === "/admin/reviews";
  const isAdminArea = location.pathname.startsWith("/admin") || location.pathname === "/dashboard";
  // One navbar for the whole site (hero style: top, hides on scroll down, returns on scroll up).
  // Platform-admin screens keep the plain sticky bar.
  const usesHeroNav = !isAdminArea;
  const [heroNavMode, setHeroNavMode] = useState<"top" | "hidden" | "sticky">("top");
  const lastScrollY = useRef(0);

  useEffect(() => {
    if (!usesHeroNav) {
      setHeroNavMode("top");
      lastScrollY.current = 0;
      return;
    }

    function onScroll() {
      const y = window.scrollY;
      const prev = lastScrollY.current;
      const delta = y - prev;

      if (y <= 48) {
        setHeroNavMode("top");
      } else if (delta > 6) {
        // Scrolling down while away from top → hide nav
        setHeroNavMode("hidden");
      } else if (delta < -6) {
        // Scrolling up while down the page → show sticky nav
        setHeroNavMode("sticky");
      }

      lastScrollY.current = y;
    }

    lastScrollY.current = window.scrollY;
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [usesHeroNav, location.pathname]);

  const heroNavClass =
    heroNavMode === "top"
      ? "topbar--hero-scroll is-top"
      : heroNavMode === "sticky"
        ? "topbar--hero-scroll is-sticky"
        : "topbar--hero-scroll is-hidden";

  return (
    <div
      className={`app-shell ${isCasesLanding ? "app-shell--cases" : ""} ${
        isCaseDetail ? "app-shell--case-detail" : ""
      } ${isTickets ? "app-shell--tickets" : ""} ${isTeamBoard ? "app-shell--team-board" : ""} ${
        isMyResults ? "app-shell--results" : ""
      } ${isReviews ? "app-shell--reviews" : ""} ${usesHeroNav ? "app-shell--hero-nav" : ""}`}
    >
      <RankUpWatcher />
      <header className={`topbar ${usesHeroNav ? heroNavClass : ""}`}>
        <Link to="/cases" className="brand" aria-label="DFIR Training Portal — Cases">
          <img
            className="brand-logo brand-logo--nav"
            src="/brand/logo.svg"
            alt="DFIR Training Portal"
          />
        </Link>
        <nav className="nav-links">
          <NavLink to="/cases" end className={({ isActive }) => (isActive ? "active" : "")}>
            Cases
          </NavLink>
          {user?.role === "org_admin" && (
            <NavLink to="/org" className={({ isActive }) => (isActive ? "active" : "")}>
              Team dashboard
            </NavLink>
          )}
          {user?.role === "analyst" && (
            <NavLink to="/results" className={({ isActive }) => (isActive ? "active" : "")}>
              My results
            </NavLink>
          )}
          <NavLink to="/leaderboard" className={({ isActive }) => (isActive ? "active" : "")}>
            Team board
          </NavLink>
          {user?.role === "platform_admin" && (
            <>
              <NavLink to="/dashboard" className={({ isActive }) => (isActive ? "active" : "")}>
                Dashboard
              </NavLink>
              <NavLink to="/admin/users" className={({ isActive }) => (isActive ? "active" : "")}>
                Users
              </NavLink>
              <NavLink to="/admin/reviews" className={({ isActive }) => (isActive ? "active" : "")}>
                Reviews
              </NavLink>
              <NavLink to="/admin/access" className={({ isActive }) => (isActive ? "active" : "")}>
                Access
              </NavLink>
              <NavLink to="/admin" end className={({ isActive }) => (isActive ? "active" : "")}>
                Publish
              </NavLink>
            </>
          )}
          <span className="nav-user">{user?.displayName}</span>
          <NavLink
            to="/tickets"
            className={({ isActive }) =>
              `btn btn-tickets${isActive ? " is-active" : ""}`
            }
          >
            Tickets
          </NavLink>
          <button type="button" className="btn btn-ghost" onClick={logout}>
            Sign out
          </button>
        </nav>
      </header>
      <main
        className={`main ${isCasesLanding ? "main--cases" : ""} ${
          isCaseDetail ? "main--case-detail" : ""
        } ${isMyResults || isTeamBoard ? "main--results" : ""} ${
          usesHeroNav && !isCasesLanding && !isMyResults && !isTeamBoard ? "main--hero-pad" : ""
        }`}
      >
        <Outlet />
      </main>
    </div>
  );
}
