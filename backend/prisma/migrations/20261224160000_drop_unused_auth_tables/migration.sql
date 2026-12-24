-- PERMANENTLY DELETES the authentication tables that nothing uses any more. They hold only old
-- login tokens, expired codes and unfinished sign-ups, never accounts, events or tickets.
-- After this, versions of the application from before Phase 2 no longer work with the database.
DROP TABLE "RefreshToken";
DROP TABLE "PendingSignupSession";
DROP TABLE "OtpCode";
DROP TABLE "EmailVerificationCode";
DROP TABLE "PendingRegistration";
DROP TABLE "PendingPasswordReset";
