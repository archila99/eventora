import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Skeleton } from "../components/ui/skeleton";
import { Footer } from "./Footer";
import { Header } from "./Header";

/** The header and footer around every page except those for signing in. */
export default function SiteLayout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const how = useNavigationType();
  const navigate = useNavigate();
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    if (user && !user.emailVerifiedAt && user.role !== "ADMIN") navigate("/verify-email", { replace: true });
  }, [user, pathname, navigate]);

  // Following a link starts at the top of the new page, for the eyes and for the keyboard. Back keeps the browser's place.
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    if (how === "POP") return;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname, how]);

  return (
    <>
      <Header />
      <main ref={main} id="main" tabIndex={-1} className="flex-1">
        <ErrorBoundary page={pathname}>
          <Suspense fallback={<div className="page py-8"><Skeleton /></div>}><Outlet /></Suspense>
        </ErrorBoundary>
      </main>
      <Footer />
    </>
  );
}

/** Gives a page the usual width and space. The home page brings its own. */
export const PageLayout = () => <div className="page py-6 sm:py-10"><Outlet /></div>;
