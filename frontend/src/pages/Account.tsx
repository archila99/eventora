import { Monitor } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { auth, type UserSession } from "../api";
import { useAuth } from "../AuthContext";
import { NewPasswordFields } from "../components/NewPasswordFields";
import { Alert, LoadFailed } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { ReasonDialog } from "../components/ui/dialog";
import { PasswordField } from "../components/ui/field";
import { PageHeader } from "../components/ui/page-header";
import { Skeleton } from "../components/ui/skeleton";
import { useToast } from "../components/ui/toast";
import { usePrivacyContact } from "../hooks/usePrivacyContact";
import { useTitle } from "../hooks/useTitle";
import { moment } from "../lib/dates";

const ROLES = { USER: "Customer", ARTIST: "Artist", ADMIN: "Administrator" };

export default function Account() {
  useTitle("Account settings");
  const { user } = useAuth();
  // Changing the password ends other sessions, so the list must be loaded again.
  const [changes, setChanges] = useState(0);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Account">Your profile, your password and the devices you are logged in on.</PageHeader>
      <div className="space-y-6">
        <Section title="Profile" text="These details were set when you signed up.">
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            {[["Name", user?.name], ["Email", user?.email], ["Account type", user && ROLES[user.role]]].map(([name, value]) => <div key={name}><dt className="text-muted-foreground">{name}</dt><dd className="written font-semibold">{value}</dd></div>)}
          </dl>
        </Section>
        <ChangePassword onChanged={() => setChanges((n) => n + 1)} />
        <Sessions reloadKey={changes} />
        {user && user.role !== "ADMIN" && <YourData />}
      </div>
    </div>
  );
}

const Section = ({ title, text, children }: { title: string; text: string; children: React.ReactNode }) => (
  <section aria-label={title} className="card p-5 sm:p-7">
    <h2 className="text-lg font-bold tracking-tight">{title}</h2>
    <p className="mb-5 mt-1 text-sm text-muted-foreground">{text}</p>
    {children}
  </section>
);

/** Closing an account and requests about data are handled by a person, who first checks who is asking. */
function YourData() {
  const contact = usePrivacyContact();
  return (
    <Section title="Your data and closing your account" text="A person handles these requests and first checks that they come from you.">
      <div className="space-y-3 text-sm leading-relaxed">
        {contact ? <p>Write to <a className="link break-words" href={`mailto:${contact}`}>{contact}</a> from the email address of this account, and say what you would like:</p>
          : <p role="status">{contact === undefined ? "Loading the contact address…" : "The contact address can't be shown at the moment. Please reload the page."}</p>}
        <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground">
          <li><strong className="font-semibold">Close your account.</strong> You are logged out at once and can&apos;t log in again. Unpaid reservations are released, and an artist&apos;s upcoming events are hidden. After 30 days your name, email address and password are erased and those events are cancelled. Until then you can change your mind.</li>
          <li><strong className="font-semibold">Erase your data now,</strong> without the 30 days. This can&apos;t be undone.</li>
          <li><strong className="font-semibold">Get a copy</strong> of your data, or <strong className="font-semibold">correct</strong> your name or email address.</li>
        </ul>
        <p>Never send us your password. The <Link to="/privacy" className="link">privacy notice</Link> explains what is kept.</p>
      </div>
    </Section>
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
    <Section title="Change password" text="Your other devices will be signed out.">
      <form onSubmit={handleSubmit} className="max-w-md space-y-5">
        {error && <Alert kind="danger">{error}</Alert>}
        {saved && <Alert kind="success">Password changed. Other devices were signed out.</Alert>}
        <PasswordField id="current-password" label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" />
        <NewPasswordFields password={password} repeated={repeated} onPassword={setPassword} onRepeated={setRepeated} />
        <Button type="submit" loading={loading}>{loading ? "Saving…" : "Change password"}</Button>
      </form>
    </Section>
  );
}

function Sessions({ reloadKey }: { reloadKey: number }) {
  const [list, setList] = useState<UserSession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const notify = useToast();
  const navigate = useNavigate();
  const { sessionStarted, logout } = useAuth();

  const load = useCallback((signal?: AbortSignal) => auth.sessions(signal).then((sessions) => { setList(sessions); setFailed(false); }, () => { if (!signal?.aborted) setFailed(true); }), []);

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load, reloadKey]);

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await action();
      if (done) notify("ok", done);
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  const end = (id: string) => run(() => auth.endSession(id).finally(() => load()), "Device logged out");
  const endThis = () => run(async () => { await logout(); navigate("/"); });
  const endAll = async () => {
    await auth.logoutEverywhere();
    await sessionStarted();
    navigate("/login");
  };

  return (
    <Section title="Where you’re logged in" text="If you don’t recognise something here, log it out and change your password.">
      {asking && (
        <ReasonDialog title="Log out everywhere?" explanation="You will be logged out on every device, including this one, and need your password to log in again." confirmLabel="Log out everywhere" onConfirm={endAll} onClose={() => setAsking(false)} />
      )}
      {failed ? <LoadFailed onRetry={() => void load()}>Your sessions could not be loaded.</LoadFailed> : !list ? <Skeleton label="Loading your sessions…" /> : (
        <ul className="divide-y rounded-md border">
          {list.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-4 text-sm">
              <Monitor aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{s.device}{s.current && " (this browser)"}</p>
                <p className="text-muted-foreground">Last used {moment(s.lastUsedAt)}. Logged in {moment(s.createdAt)}.</p>
              </div>
              {s.current ? <Badge tone="success">Current</Badge> : <Button size="sm" variant="secondary" disabled={busy} onClick={() => void end(s.id)} aria-label={`Log out ${s.device}`}>Log out</Button>}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <Button variant="secondary" disabled={busy} onClick={() => void endThis()}>Log out of this browser</Button>
        <Button variant="dangerQuiet" disabled={busy} onClick={() => setAsking(true)}>Log out everywhere</Button>
      </div>
    </Section>
  );
}
