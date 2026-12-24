import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "../lib/passwordRules";
import { Input } from "./ui/input";

export function NewPasswordFields({ password, repeated, onPassword, onRepeated }: {
  password: string;
  repeated: string;
  onPassword: (value: string) => void;
  onRepeated: (value: string) => void;
}) {
  return (
    <>
      <div className="space-y-2">
        <label htmlFor="new-password" className="text-sm font-medium text-muted-foreground">New password</label>
        <Input id="new-password" type="password" value={password} onChange={(e) => onPassword(e.target.value)} required
          minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" aria-describedby="new-password-hint" />
        <p id="new-password-hint" className="text-xs text-muted-foreground">{PASSWORD_HINT}</p>
      </div>
      <div className="space-y-2">
        <label htmlFor="repeat-password" className="text-sm font-medium text-muted-foreground">Repeat new password</label>
        <Input id="repeat-password" type="password" value={repeated} onChange={(e) => onRepeated(e.target.value)} required autoComplete="new-password" />
      </div>
    </>
  );
}
