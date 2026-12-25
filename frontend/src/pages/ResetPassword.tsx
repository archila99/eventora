import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { auth } from "../api";
import { useAuth } from "../AuthContext";
import { NewPasswordFields } from "../components/NewPasswordFields";
import { Alert } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { useTitle } from "../hooks/useTitle";
import { AuthHeading } from "../layouts/AuthLayout";

const tokenIn = (hash: string) => new URLSearchParams(hash.slice(1)).get("token");

export default function ResetPassword() {
  useTitle("New password");
  const [token, setToken] = useState(() => tokenIn(window.location.hash));
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const { sessionStarted } = useAuth();

  // Keep the token in memory only, so it doesn't stay in the address bar or browser history.
  useEffect(() => {
    const take = () => {
      const found = tokenIn(window.location.hash);
      if (!found) return;
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setToken(found);
      setDone(false);
      setError("");
    };
    take();
    // Opening another link in the same tab changes only the hash and does not reload the page.
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (password !== repeated) return setError("The two passwords are different");
    setError("");
    setLoading(true);
    try {
      await auth.resetPassword(token, password);
      setDone(true);
      // Every session has ended, including one in this browser.
      await sessionStarted();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <AuthHeading title={done ? "Password changed" : "Choose a new password"}>
        {done ? "You have been signed out everywhere. Please log in with your new password."
          : token ? "You will then be signed out on all devices."
          : "This page needs the complete link from your email."}
      </AuthHeading>
      {!done && token && (
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && <Alert kind="danger">{error}</Alert>}
          <NewPasswordFields password={password} repeated={repeated} onPassword={setPassword} onRepeated={setRepeated} />
          <Button type="submit" className="w-full" loading={loading}>{loading ? "Saving…" : "Save new password"}</Button>
        </form>
      )}
      {done ? <Button asChild className="w-full"><Link to="/login">Log in</Link></Button> : (
        <p className="mt-6 text-center text-sm text-muted-foreground"><Link to="/forgot-password" className="link">Ask for a new link</Link> · <Link to="/login" className="link">Log in</Link></p>
      )}
    </>
  );
}
