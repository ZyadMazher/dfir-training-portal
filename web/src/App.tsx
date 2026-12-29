import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { AppLayout } from "./components/AppLayout";
import { AdminPage } from "./pages/AdminPage";
import { AdminReviewsPage } from "./pages/AdminReviewsPage";
import { AdminUsersPage } from "./pages/AdminUsersPage";
import { AdminAccessPage } from "./pages/AdminAccessPage";
import { OrgDashboardPage } from "./pages/OrgDashboardPage";
import { ChangePasswordPage } from "./pages/ChangePasswordPage";
import { CaseDetailPage } from "./pages/CaseDetailPage";
import { CasesPage } from "./pages/CasesPage";
import { LeaderboardPage } from "./pages/LeaderboardPage";
import { LoginPage } from "./pages/LoginPage";
import { MyResultsPage } from "./pages/MyResultsPage";
import { StaffDashboardPage } from "./pages/StaffDashboardPage";
import { TicketDetailPage } from "./pages/TicketDetailPage";
import { TicketsPage } from "./pages/TicketsPage";
import type { Role } from "./lib/api";

function ProtectedRoute({ roles }: { roles?: Role[] }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="muted" style={{ padding: "2rem" }}>Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/cases" replace />;
  }
  return <Outlet />;
}

function HomeRedirect() {
  const { user } = useAuth();
  if (user?.role === "platform_admin") {
    return <Navigate to="/dashboard" replace />;
  }
  if (user?.role === "org_admin") {
    return <Navigate to="/org" replace />;
  }
  return <Navigate to="/cases" replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/change-password" element={<ChangePasswordPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<HomeRedirect />} />
          <Route path="/cases" element={<CasesPage />} />
          <Route path="/cases/:id" element={<CaseDetailPage />} />
          <Route path="/results" element={<MyResultsPage />} />
          <Route path="/tickets" element={<TicketsPage />} />
          <Route path="/tickets/:id" element={<TicketDetailPage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route element={<ProtectedRoute roles={["org_admin"]} />}>
            <Route path="/org" element={<OrgDashboardPage />} />
          </Route>
          <Route element={<ProtectedRoute roles={["platform_admin"]} />}>
            <Route path="/dashboard" element={<StaffDashboardPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/admin/reviews" element={<AdminReviewsPage />} />
            <Route path="/admin/users" element={<AdminUsersPage />} />
            <Route path="/admin/access" element={<AdminAccessPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="/challenges" element={<Navigate to="/cases" replace />} />
      <Route path="/challenges/:id" element={<Navigate to="/cases" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
