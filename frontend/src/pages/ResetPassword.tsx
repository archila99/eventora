import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { auth } from "../api";
import { useAuth } from "../AuthContext";
import { NewPasswordFields } from "../components/NewPasswordFields";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../components/ui/card";

const tokenIn = (hash: string) => new URLSearchParams(hash.slice(1)).get("token");

export default function ResetPassword() {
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
    <div className="mx-auto mt-6 w-full max-w-sm px-1 sm:mt-10">
      <Card className="shadow-sm">
        <CardHeader className="space-y-2">
          <CardTitle>{done ? "Password changed" : "Choose a new password"}</CardTitle>
          <CardDescription>
            {done ? "You have been signed out everywhere. Please log in with your new password."
              : token ? "You will then be signed out on all devices."
              : "This page needs the complete link from your email."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!done && token && (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <NewPasswordFields password={password} repeated={repeated} onPassword={setPassword} onRepeated={setRepeated} />
              <Button type="submit" className="w-full min-h-[44px] text-base" disabled={loading}>
                {loading ? "Saving…" : "Save new password"}
              </Button>
            </form>
          )}
          <p className="text-sm text-muted-foreground">
            {!done && <><Link to="/forgot-password">Ask for a new link</Link> · </>}
            <Link to="/login">Log in</Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
