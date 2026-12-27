import { lazy, useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./AuthContext";
import { Skeleton } from "./components/ui/skeleton";
import { ToastProvider } from "./components/ui/toast";
import AuthLayout from "./layouts/AuthLayout";
import { ADMIN, ARTIST } from "./layouts/navigation";
import { SectionLayout } from "./layouts/SectionLayout";
import SiteLayout, { PageLayout } from "./layouts/SiteLayout";
import EventDetail from "./pages/EventDetail";
import ForgotPassword from "./pages/ForgotPassword";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ResetPassword from "./pages/ResetPassword";

// Visitors look at events and sign up without downloading the pages for customers, artists and administrators.
const Privacy = lazy(() => import("./pages/Privacy"));
const Terms = lazy(() => import("./pages/Terms"));
const Account = lazy(() => import("./pages/Account"));
const MyReservations = lazy(() => import("./pages/MyReservations"));
const MyTickets = lazy(() => import("./pages/MyTickets"));
const ArtistOverview = lazy(() => import("./pages/artist/ArtistOverview"));
const MyEvents = lazy(() => import("./pages/artist/MyEvents"));
const CreateEvent = lazy(() => import("./pages/artist/CreateEvent"));
const AdminOverview = lazy(() => import("./pages/admin/AdminOverview"));
const AdminEvents = lazy(() => import("./pages/admin/AdminEvents"));
const AdminReservations = lazy(() => import("./pages/admin/AdminReservations"));
const AdminPurchases = lazy(() => import("./pages/admin/AdminPurchases"));
const AdminUsers = lazy(() => import("./pages/admin/AdminUsers"));
const AdminVenues = lazy(() => import("./pages/admin/AdminVenues"));
const AdminTimeSlots = lazy(() => import("./pages/admin/AdminTimeSlots"));
const AdminAudit = lazy(() => import("./pages/admin/AdminAudit"));

/** Saves people a refused request. The server checks every request itself. */
function PrivateRoute({ children, roles, requireVerified }: { children: React.ReactNode; roles?: string[]; requireVerified?: boolean }) {
  const { user, loading } = useAuth();
  const { pathname, search } = useLocation();
  if (loading) return <div className="page py-8"><Skeleton /></div>;
  if (!user) return <Navigate to="/login" replace state={{ from: pathname + search }} />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  if (requireVerified && !user.emailVerifiedAt && user.role !== "ADMIN") return <Navigate to="/verify-email" replace />;
  return <>{children}</>;
}

/** Leads each person to their first page after logging in. */
function Dashboard() {
  const { user } = useAuth();
  return <Navigate to={user?.role === "ADMIN" ? "/admin" : user?.role === "ARTIST" ? "/artist" : "/"} replace />;
}

/** The code form is part of the sign-up page, which finds an unfinished sign-up by itself. */
function VerifyEmail() {
  const { user } = useAuth();
  return <Navigate to={user?.emailVerifiedAt ? "/dashboard" : "/register"} replace />;
}

function VerificationRedirect() {
  const navigate = useNavigate();
  useEffect(() => {
    const handler = () => navigate("/verify-email", { replace: true });
    window.addEventListener("verification-required", handler);
    return () => window.removeEventListener("verification-required", handler);
  }, [navigate]);
  return null;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <VerificationRedirect />
        <Routes>
          <Route path="verify-email" element={<VerifyEmail />} />
          <Route element={<AuthLayout />}>
            <Route path="login" element={<Login />} />
            <Route path="register" element={<Register />} />
            <Route path="forgot-password" element={<ForgotPassword />} />
            <Route path="reset-password" element={<ResetPassword />} />
          </Route>
          <Route element={<SiteLayout />}>
            <Route index element={<Home />} />
            <Route path="dashboard" element={<PrivateRoute requireVerified><Dashboard /></PrivateRoute>} />
            <Route element={<PageLayout />}>
              <Route path="events/:id" element={<EventDetail />} />
              <Route path="privacy" element={<Privacy />} />
              <Route path="terms" element={<Terms />} />
              <Route path="account" element={<PrivateRoute><Account /></PrivateRoute>} />
              <Route path="reservations" element={<PrivateRoute roles={["USER"]} requireVerified><MyReservations /></PrivateRoute>} />
              <Route path="tickets" element={<PrivateRoute roles={["USER"]} requireVerified><MyTickets /></PrivateRoute>} />
            </Route>
            <Route path="artist" element={<PrivateRoute roles={["ARTIST"]} requireVerified><SectionLayout label="Artist dashboard" places={ARTIST} /></PrivateRoute>}>
              <Route index element={<ArtistOverview />} />
              <Route path="events" element={<MyEvents />} />
              <Route path="events/new" element={<CreateEvent />} />
            </Route>
            <Route path="admin" element={<PrivateRoute roles={["ADMIN"]}><SectionLayout label="Administration" places={ADMIN} /></PrivateRoute>}>
              <Route index element={<AdminOverview />} />
              <Route path="events" element={<AdminEvents />} />
              <Route path="reservations" element={<AdminReservations />} />
              <Route path="purchases" element={<AdminPurchases />} />
              <Route path="users" element={<AdminUsers />} />
              <Route path="venues" element={<AdminVenues />} />
              <Route path="time-slots" element={<AdminTimeSlots />} />
              <Route path="audit" element={<AdminAudit />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  );
}
