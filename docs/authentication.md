# Staff authentication and invitation recovery

## Flow
1. A Super Admin invites a member (`inviteTeamMemberAction`) or resends (`resendInvitationAction`).
   Supabase emails a link to `<site>/auth/confirm#token_hash=…&type=invite|recovery`.
2. The one-time token travels in the URL **fragment**, so it is never sent to the server or
   written to request logs. `/auth/confirm` only consumes it after an explicit "Continue"
   click (email scanners that GET the link cannot burn it).
3. `acceptEmailLinkAction` verifies the token, then `assessOnboarding` checks the session
   user, profile (status `invited`), `invited_at` provenance (set only by service-role admin
   invite/link calls), confirmed email and not banned. Otherwise the session is dropped and
   the user lands on `/auth/error?reason=…`.
4. `/invite/set-password` re-checks eligibility; `completeInvitationAction` re-checks, sets the
   password and activates the profile (`status = 'invited'` guard). Active/Disabled accounts
   cannot be activated through onboarding.
5. Public sign-up is disabled in Supabase; an Invited profile alone grants no access.

`/auth/callback` is a legacy shim: it only forwards a valid token to `/auth/confirm`; it never
creates a session. There is **no Forgot Password** feature (not implemented); an Active account
that opens an old invitation link is told it is already set up and to sign in.

## Resend
- Super Admin only, enforced server-side.
- Cooldown (60 s, from provider timestamps) is enforced server-side; the UI countdown is cosmetic.
- Unconfirmed → invite email. Confirmed but incomplete (with `invited_at`) → recovery email.
- **Concurrency limitation:** the in-flight lock is per server instance. Across instances the
  backstops are the provider timestamps and Supabase's per-user 60 s interval. Worst case: two
  emails and the earlier link superseded.
- Expired or consumed old links cannot be recovered; the user is told to ask an admin for a new one.

## Logging policy
The app never logs passwords, OTPs, token hashes, session tokens, invitation links or
credentials. Server logs carry only stage names, an 8-char id tag and provider status/code.
Dev-only: `next.config.ts` sets `logging.serverFunctions: false` and ignores request lines
for `/auth`, `/invite`, `/login`, because the Next dev server otherwise prints server-action
arguments (including password fields). Production does not print them. Remaining dev-only
limitation: other routes' request lines still appear in dev output. Never use real staff
credentials in development.

## Rollback
- Templates: restore `supabase/email-templates/previous-templates.md` in Dashboard > Authentication > Emails.
- URL config: the previous Site URL was `http://localhost:3000`; keep `/auth/callback` allow-listed.
- Code: revert the hardening commit; the app remains compatible with the old templates.
