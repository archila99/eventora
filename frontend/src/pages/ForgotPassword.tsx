import { useState } from "react";
import { Link } from "react-router-dom";
import { auth } from "../api";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../components/ui/card";
import { Input } from "../components/ui/input";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await auth.forgotPassword(email.trim());
      setSent(true);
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
          <CardTitle>{sent ? "Check your email" : "Forgot password"}</CardTitle>
          <CardDescription className="break-words">
            {sent
              ? <>If <strong>{email.trim()}</strong> has an account, we sent a link for choosing a new password. It works for 30 minutes. If nothing arrives, check your spam folder and the address.</>
              : "We'll email you a link for choosing a new password."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sent ? (
            <p className="text-sm text-muted-foreground">
              <button type="button" className="underline" onClick={() => setSent(false)}>Try again</button> · <Link to="/login">Back to login</Link>
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <div className="space-y-2">
                <label htmlFor="forgot-email" className="text-sm font-medium text-muted-foreground">Email</label>
                <Input id="forgot-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
              </div>
              <Button type="submit" className="w-full min-h-[44px] text-base" disabled={loading}>
                {loading ? "Sending…" : "Send link"}
              </Button>
              <p className="text-sm text-muted-foreground">
                <Link to="/login">Back to login</Link>
              </p>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
