import { Mic, Ticket } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, auth, type PendingSignup, type Role } from "../api";
import { useAuth } from "../AuthContext";
import { useBotCheck } from "../components/BotCheck";
import { Alert } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { control, Field, PasswordField, TextField } from "../components/ui/field";
import { useTitle } from "../hooks/useTitle";
import { AuthHeading } from "../layouts/AuthLayout";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "../lib/passwordRules";
import { cn } from "../lib/utils";

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

export default function Register() {
  useTitle("Create account");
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
    <>
      <AuthHeading title="Check your email">
        {emailSent
          ? <>We sent an email to <strong className="text-foreground">{pending.email}</strong>. Enter the 6-digit code from it. It may take a minute, or be in your spam folder.</>
          : <>We couldn&apos;t send an email to <strong className="text-foreground">{pending.email}</strong>. Please try sending it again.</>}
      </AuthHeading>
      <form onSubmit={verify} className="space-y-5">
        {error && <Alert kind="danger">{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}
        {!expired && (
          <>
            <Field id="signup-code" label="Verification code" required plain>
              {(field) => (
                <input
                  {...field}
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
                  className={cn(control(), "h-14 text-center font-mono !text-2xl tracking-[0.4em] placeholder:text-muted-foreground/40")}
                />
              )}
            </Field>
            <Button type="submit" className="w-full" disabled={code.length !== 6 || busy}>Verify and continue</Button>
            {pending.canResend && (
              <Button variant="secondary" className="w-full tabular-nums" disabled={cooldown > 0 || busy} onClick={resend}>
                {cooldown > 0 ? `Resend code (in ${cooldown}s)` : "Resend code"}
              </Button>
            )}
          </>
        )}
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Wrong address or no more codes? <button type="button" className="link" onClick={onRestart}>Start again</button>
      </p>
    </>
  );
}

const ROLES = [["USER", "Buy tickets", "Discover and book events", Ticket], ["ARTIST", "Post events", "Publish events as an artist", Mic]] as const;

/** Never ticked in advance. The browser refuses to send the form without it, and so does the server. */
const Confirmation = ({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode }) => (
  <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm coarse:min-h-11">
    <input type="checkbox" required checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-primary" />
    <span>{children}</span>
  </label>
);

function SignupForm({ onStarted }: { onStarted: (pending: PendingSignup | null, emailSent: boolean) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("USER");
  const [isAdult, setIsAdult] = useState(false);
  const [acceptsTerms, setAcceptsTerms] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const bot = useBotCheck("register");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bot.ready) return;
    setError("");
    setLoading(true);
    try {
      const r = await auth.register({ email: email.trim(), password, name, role, isAdult, acceptsTerms, botToken: bot.token });
      onStarted(r.pending, r.emailSent);
    } catch (err: unknown) {
      setError(messageOf(err, "Registration failed"));
      // A token works once. What was typed stays.
      bot.renew();
      setLoading(false);
    }
  };

  return (
    <>
      <AuthHeading title="Create account">We&apos;ll email you a code to confirm your address.</AuthHeading>
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && <Alert kind="danger">{error}</Alert>}
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">I want to</legend>
          <div className="grid grid-cols-2 gap-3">
            {ROLES.map(([value, label, text, Icon]) => (
              <label key={value} className="relative flex cursor-pointer flex-col gap-1 rounded-md border border-input bg-card p-3.5 text-sm transition-colors hover:border-foreground/60 has-[:checked]:border-primary has-[:checked]:bg-info-soft has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background">
                <input type="radio" name="role" value={value} checked={role === value} onChange={() => setRole(value)} className="absolute right-3 top-3 size-4 accent-primary focus-visible:ring-0" />
                <Icon aria-hidden="true" className="mb-1 size-5 text-info" />
                <span className="font-semibold">{label}</span>
                <span className="text-xs text-muted-foreground">{text}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <TextField id="name" label="Name" value={name} onChange={setName} maxLength={100} autoComplete="name" hint="Shown with your comments and events" />
        <TextField id="email" label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
        <PasswordField id="password" label="Password" value={password} onChange={setPassword} minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" hint={PASSWORD_HINT} />
        <div className="space-y-2">
          <Confirmation checked={isAdult} onChange={setIsAdult}>I am 18 or over.</Confirmation>
          <Confirmation checked={acceptsTerms} onChange={setAcceptsTerms}>
            {/* A new tab, so that nothing typed here is lost. */}
            I have read and accept the <a href="/terms" target="_blank" rel="noreferrer" className="link">terms of use<span className="sr-only"> (opens in a new tab)</span></a>.
          </Confirmation>
        </div>
        {bot.widget}
        <Button type="submit" className="w-full" loading={loading} disabled={!bot.ready}>{loading ? "Sending code…" : "Register"}</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">Already have an account? <Link to="/login" className="link">Log in</Link></p>
    </>
  );
}
