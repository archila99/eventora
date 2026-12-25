/** The server decides; these only save a round trip. Keep in step with backend/src/lib/password.ts. */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const PASSWORD_HINT = `At least ${MIN_PASSWORD_LENGTH} characters, with a number and a special character such as ! or #.`;
