import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, auth, type PendingSignup, type Role } from "../api";
import { useAuth } from "../AuthContext";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "../lib/passwordRules";

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export default function Register() {
  const [pending, setPending] = useState<PendingSignup | null>(null);
  const [checking, setChecking] = useState(true);
  const [emailSent, setEmailSent] = useState(true);

  // The browser keeps the sign-up in a cookie that this page can't read, so ask the server.
  useEffect(() => {
    let current = true;
    auth.pendingSignup()
      .then((r) => { if (current) setPending(r.pending); })
      .catch(() => undefined)
      .finally(() => { if (current) setChecking(false); });
    return () => { current = false; };
  }, []);

  if (checking) return null;
  return pending ? (
    <VerifyForm pending={pending} emailSent={emailSent} onRestart={() => setPending(null)}
      onResent={(next, sent) => { setPending(next); setEmailSent(sent); }} />
  ) : (
    <SignupForm onStarted={(next, sent) => { setPending(next); setEmailSent(sent); }} />
  );
}

function VerifyForm({ pending, emailSent, onRestart, onResent }: {
  pending: PendingSignup;
  emailSent: boolean;
  onRestart: () => void;
  onResent: (pending: PendingSignup | null, emailSent: boolean) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [cooldown, setCooldown] = useState(pending.resendInSeconds);
  const navigate = useNavigate();
  const { sessionStarted } = useAuth();

  // Counts to a fixed moment, because phones pause timers while the mail app is open.
  useEffect(() => {
    const until = Date.now() + pending.resendInSeconds * 1000;
    const update = () => setCooldown(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [pending]);

  const fail = useCallback((err: unknown, fallback: string) => {
    setNotice("");
    setError(messageOf(err, fallback));
    if (err instanceof ApiError && err.status === 410) setExpired(true);
  }, []);

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await auth.verifySignup(code);
      await sessionStarted();
      navigate("/dashboard");
    } catch (err: unknown) {
      setCode("");
      fail(err, "Verification failed");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError("");
    setBusy(true);
    try {
      const r = await auth.resendCode();
      setCode("");
      setNotice(r.emailSent ? "We sent a new code. Older codes no longer work." : "");
      onResent(r.pending, r.emailSent);
    } catch (err: unknown) {
      fail(err, "Could not send a new code");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto mt-6 w-full max-w-sm px-1 sm:mt-10">
      <Card className="shadow-sm">
        <CardHeader className="space-y-2">
          <CardTitle>Check your email</CardTitle>
          <CardDescription className="break-words">
            {emailSent
              ? <>We sent an email to <strong>{pending.email}</strong>. Enter the 6-digit code from it. It may take a minute, or be in your spam folder.</>
              : <>We couldn&apos;t send an email to <strong>{pending.email}</strong>. Please try sending it again.</>}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={verify} className="space-y-4">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
            {!expired && (
              <>
                <div className="space-y-2">
                  <label htmlFor="signup-code" className="text-sm font-medium text-muted-foreground">Verification code</label>
                  <Input
                    id="signup-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="000000"
                    value={code}
                    onChange={(e) => {
                      // Not limited by maxLength, which would cut a code pasted with spaces.
                      setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                      setError("");
                    }}
                    className="w-40 font-mono text-base tracking-[0.25em]"
                  />
                </div>
                <Button type="submit" className="w-full min-h-[44px] text-base" disabled={code.length !== 6 || busy}>
                  Verify and continue
                </Button>
                {pending.canResend && (
                  <Button type="button" variant="outline" className="w-full min-h-[44px] text-base" disabled={cooldown > 0 || busy} onClick={resend}>
                    {cooldown > 0 ? `Resend code (in ${cooldown}s)` : "Resend code"}
                  </Button>
                )}
              </>
            )}
            <p className="text-sm text-muted-foreground">
              Wrong address or no more codes?{" "}
              <button type="button" className="underline" onClick={onRestart}>Start again</button>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function SignupForm({ onStarted }: { onStarted: (pending: PendingSignup | null, emailSent: boolean) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("USER");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const r = await auth.register({ email: email.trim(), password, name, role });
      onStarted(r.pending, r.emailSent);
    } catch (err: unknown) {
      setError(messageOf(err, "Registration failed"));
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto mt-6 w-full max-w-sm px-1 sm:mt-10">
      <Card className="shadow-sm">
        <CardHeader className="space-y-2">
          <CardTitle>Create account</CardTitle>
          <CardDescription>We&apos;ll email you a code to confirm your address.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoComplete="name" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Email</label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Password</label>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" />
              <p className="text-xs text-muted-foreground">{PASSWORD_HINT}</p>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Role</label>
              <select className="h-10 min-h-[44px] w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="USER">User (buy tickets)</option>
                <option value="ARTIST">Artist (post events)</option>
              </select>
            </div>
            <Button type="submit" className="w-full min-h-[44px] text-base" disabled={loading}>
              {loading ? "Sending code…" : "Register"}
            </Button>
            <p className="text-sm text-muted-foreground">
              Already have an account? <Link to="/login">Log in</Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
