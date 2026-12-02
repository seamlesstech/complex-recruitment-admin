import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * A publishable-key Supabase client that holds no session and writes no
 * cookies. Used only to ask Supabase Auth to email a password-setup link for
 * a team member: the cookie-bound client would try to attach a PKCE
 * code-verifier to the Super Admin's own browser, which is neither wanted nor
 * relevant to a link another person will open.
 *
 * Implicit flow means the email carries a plain token hash, which the
 * /auth/confirm page verifies server-side with verifyOtp().
 */
export function createStatelessAuthClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        flowType: "implicit",
      },
    },
  );
}
