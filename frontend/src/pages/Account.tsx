import { useState } from "react";
import { auth } from "../api";
import { useAuth } from "../AuthContext";
import { NewPasswordFields } from "../components/NewPasswordFields";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../components/ui/card";
import { Input } from "../components/ui/input";

export default function Account() {
  const { user } = useAuth();
  return (
    <>
      <div className="page-header">
        <h1>Account</h1>
        <p className="break-words">{user?.name} · {user?.email}</p>
      </div>
      <div className="max-w-md space-y-6">
        <ChangePassword />
      </div>
    </>
  );
}

function ChangePassword() {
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
