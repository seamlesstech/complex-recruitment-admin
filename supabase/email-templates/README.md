# Auth email templates and deployment order

These two files are the Supabase Auth templates the invitation / password-setup
flow expects. They are **prepared, not applied**: paste them into
Dashboard > Authentication > Emails only at step 4 below.

| Template (dashboard name) | File | Subject |
|---|---|---|
| Invite user | `invite.html` | You've been invited |
| Reset password | `recovery.html` | Set your password |

## Deployment order (do not reorder)

1. **Additive configuration (safe before the deploy)**
   - Authentication > URL Configuration > Site URL: `https://complex-recruitment-admin.vercel.app`
   - Redirect URLs: **add** `https://complex-recruitment-admin.vercel.app/auth/confirm`;
     **keep** `https://complex-recruitment-admin.vercel.app/auth/callback`.
   - Sign-ups stay disabled (already done).
2. **Deploy the application** (the branch containing `/auth/confirm`, `/auth/error`,
   the proxy exemptions and the resend changes).
   The app asks Supabase for links that return to `/auth/confirm`; that URL must already
   be allow-listed (step 1) or Supabase falls back to the Site URL.
3. **Verify the deployed app** with the existing templates still in place: `/auth/error`,
   `/auth/confirm` (no token -> "invalid"), `/auth/callback` (no params -> `/auth/error`).
   The old query-string template (`{{ .RedirectTo }}?token_hash=...&type=invite`) also works
   against the new app: `/auth/confirm` moves a valid query token into the fragment.
4. **Apply the templates** (Invite user, then Reset password) from this folder.
   Do this before the first resend to an account that has already confirmed its email,
   because that path sends the Reset password template.
5. **Smoke-test with a controlled test address** you own (this sends real email), before
   resending to any real team member.
6. **Resend to the real pending members** (Account A needs the password-setup path;
   Account B is a normal invite resend).

## Rollback

Template changes are instantly reversible by restoring the previous template text.
The application change is backwards compatible with the previous templates (step 3),
so rolling the templates back does not strand the app.
