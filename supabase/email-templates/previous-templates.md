# Previous (pre-hardening) Supabase Auth templates — rollback copies

Captured from Dashboard > Authentication > Emails before the new templates were applied.
Contain only template placeholders; no tokens, links or credentials.

## Invite user
Subject: `You've been invited`

```html
<h2>You've been invited</h2>

<p>You've been invited to create an account. Follow the link below to accept.</p>
<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite">Accept the invite</a>
```

## Reset password
Subject: `Reset your password`

```html
<h2>Reset your password</h2><p>We received a request to reset your password. Follow the link below to choose a new one.</p><p><a href="{{ .ConfirmationURL }}">Reset password</a></p><p>If you didn't request this, you can safely ignore this email.</p>
```

## Previous URL configuration
- Site URL: `http://localhost:3000`
- Redirect URLs: `https://complex-recruitment-admin.vercel.app/auth/callback`
- Email OTP expiry: 3600 s; sign-ups disabled; custom SMTP unchanged.
