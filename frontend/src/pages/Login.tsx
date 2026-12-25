import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { Alert } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { PasswordField, TextField } from "../components/ui/field";
import { useTitle } from "../hooks/useTitle";
import { AuthHeading } from "../layouts/AuthLayout";

export default function Login() {
  useTitle("Log in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  // Set only by our own links and redirects, never by the address.
  const from = (useLocation().state as { from?: string } | null)?.from;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(email, password);
      navigate(from ?? "/dashboard", { replace: !!from });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <AuthHeading title="Log in">Welcome back. Log in to book tickets and manage your events.</AuthHeading>
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && <Alert kind="danger">{error}</Alert>}
        <TextField id="email" label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
        <PasswordField id="password" label="Password" value={password} onChange={setPassword} autoComplete="current-password" hint={<Link to="/forgot-password" className="link text-sm coarse:inline-block coarse:py-2">Forgot password?</Link>} />
        <Button type="submit" className="w-full" loading={loading}>{loading ? "Signing in…" : "Sign in"}</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">New to Eventora? <Link to="/register" className="link">Create an account</Link></p>
    </>
  );
}
