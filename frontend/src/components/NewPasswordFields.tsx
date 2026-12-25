import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "../lib/passwordRules";
import { PasswordField } from "./ui/field";

export function NewPasswordFields({ password, repeated, onPassword, onRepeated }: {
  password: string;
  repeated: string;
  onPassword: (value: string) => void;
  onRepeated: (value: string) => void;
}) {
  return (
    <>
      <PasswordField id="new-password" label="New password" value={password} onChange={onPassword} minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" hint={PASSWORD_HINT} />
      <PasswordField id="repeat-password" label="Repeat new password" value={repeated} onChange={onRepeated} autoComplete="new-password" />
    </>
  );
}
