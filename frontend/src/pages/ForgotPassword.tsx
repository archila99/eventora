import { useState } from "react";
import { Link } from "react-router-dom";
import { auth } from "../api";
import { useBotCheck } from "../components/BotCheck";
import { Alert } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { TextField } from "../components/ui/field";
import { useTitle } from "../hooks/useTitle";
import { AuthHeading } from "../layouts/AuthLayout";

export default function ForgotPassword() {
  useTitle("Forgot password");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const bot = useBotCheck("password_reset");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bot.ready) return;
    setError("");
    setLoading(true);
    try {
      await auth.forgotPassword(email.trim(), bot.token);
      setSent(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      // A token works once, also when the request failed.
      bot.renew();
      setLoading(false);
    }
  };

  return (
    <>
      <AuthHeading title={sent ? "Check your email" : "Forgot password"}>
        {sent
          ? <>If <strong className="text-foreground">{email.trim()}</strong> has an account, we sent a link for choosing a new password. It works for 30 minutes. If nothing arrives, check your spam folder and the address.</>
          : "We'll email you a link for choosing a new password."}
      </AuthHeading>
      {!sent && (
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && <Alert kind="danger">{error}</Alert>}
          <TextField id="forgot-email" label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
          {bot.widget}
          <Button type="submit" className="w-full" loading={loading} disabled={!bot.ready}>{loading ? "Sending…" : "Send link"}</Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {sent && <><button type="button" className="link" onClick={() => setSent(false)}>Try again</button> · </>}<Link to="/login" className="link">Back to login</Link>
      </p>
    </>
  );
}
