import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { auth, type UserSession } from "../api";
import { useAuth } from "../AuthContext";
import { NewPasswordFields } from "../components/NewPasswordFields";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../components/ui/card";
import { Input } from "../components/ui/input";

export default function Account() {
  const { user } = useAuth();
  // Changing the password ends other sessions, so the list must be loaded again.
  const [changes, setChanges] = useState(0);
  return (
    <>
      <div className="page-header">
        <h1>Account</h1>
        <p className="break-words">{user?.name} · {user?.email}</p>
      </div>
      <div className="max-w-md space-y-6">
        <ChangePassword onChanged={() => setChanges((n) => n + 1)} />
        <Sessions reloadKey={changes} />
      </div>
    </>
  );
}

function ChangePassword({ onChanged }: { onChanged: () => void }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(false);
    if (password !== repeated) return setError("The two passwords are different");
    setError("");
    setLoading(true);
    try {
      await auth.changePassword(current, password);
      setCurrent("");
      setPassword("");
      setRepeated("");
      setSaved(true);
      onChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="shadow-sm">
      <CardHeader className="space-y-2">
        <CardTitle>Change password</CardTitle>
        <CardDescription>Your other devices will be signed out.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {saved && <p role="status" className="text-sm text-message-success">Password changed. Other devices were signed out.</p>}
          <div className="space-y-2">
            <label htmlFor="current-password" className="text-sm font-medium text-muted-foreground">Current password</label>
            <Input id="current-password" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" />
          </div>
          <NewPasswordFields password={password} repeated={repeated} onPassword={setPassword} onRepeated={setRepeated} />
          <Button type="submit" className="min-h-[44px] text-base" disabled={loading}>
            {loading ? "Saving…" : "Change password"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function Sessions({ reloadKey }: { reloadKey: number }) {
  const [list, setList] = useState<UserSession[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { sessionStarted } = useAuth();

  const load = useCallback((signal?: AbortSignal) => auth.sessions(signal).then(setList).catch((err: unknown) => {
    if ((err as { name?: string })?.name !== "AbortError") setError("Could not load your sessions");
  }), []);

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load, reloadKey]);

  const run = async (action: () => Promise<unknown>) => {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  const end = (id: string) => run(() => auth.endSession(id).finally(() => load()));
  const endAll = () => run(async () => {
    await auth.logoutEverywhere();
    await sessionStarted();
    navigate("/login");
  });

  return (
    <Card className="shadow-sm">
      <CardHeader className="space-y-2">
        <CardTitle>Where you&apos;re logged in</CardTitle>
        <CardDescription>If you don&apos;t recognise something here, log it out and change your password.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <ul className="space-y-3">
          {list?.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 text-sm">
              <div>
                <div className="font-medium">{s.device}{s.current && " (this browser)"}</div>
                <div className="text-muted-foreground">
                  Since {new Date(s.createdAt).toLocaleDateString()} · Last used {new Date(s.lastUsedAt).toLocaleString()}
                </div>
              </div>
              {!s.current && (
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void end(s.id)} aria-label={`Log out ${s.device}`}>
                  Log out
                </Button>
              )}
            </li>
          ))}
        </ul>
        <Button type="button" variant="outline" className="min-h-[44px]" disabled={busy} onClick={() => void endAll()}>
          Log out everywhere
        </Button>
      </CardContent>
    </Card>
  );
}
