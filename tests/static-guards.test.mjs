import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), "utf8");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}
const sources = walk(join(ROOT, "src"));

test("the proxy's public routes are exactly the three auth pages (plus /login handled separately)", () => {
  const src = read("src/lib/supabase/proxy.ts");
  const match = src.match(/PUBLIC_AUTH_ROUTES = new Set\(\[([^\]]*)\]\)/);
  assert.ok(match, "PUBLIC_AUTH_ROUTES found");
  const entries = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(entries, ["/auth/callback", "/auth/confirm", "/auth/error"]);
  assert.ok(src.includes("PUBLIC_AUTH_ROUTES.has(pathname)"), "exact-match lookup, not prefix matching");
  assert.ok(/url\.search = ""/.test(src), "login redirect drops the query string");
});

test("the privileged admin client is only imported by the approved modules", () => {
  const allowed = new Set([
    "src/lib/team/actions.ts",
    "src/lib/auth/invite-actions.ts",
    "src/lib/auth/onboarding.ts",
  ]);
  const offenders = sources
    .filter((f) => /from "@\/lib\/supabase\/admin"/.test(readFileSync(f, "utf8")))
    .map((f) => relative(ROOT, f))
    .filter((f) => !allowed.has(f));
  assert.deepEqual(offenders, []);
});

test("auth code never logs tokens, links or emails", () => {
  const files = [
    "src/lib/auth/email-link-actions.ts",
    "src/lib/auth/invite-actions.ts",
    "src/lib/team/actions.ts",
    "src/lib/team/resend.ts",
    "src/lib/auth/accept-link.ts",
    "src/app/auth/callback/route.ts",
    "src/components/auth/ConfirmEmailLink.tsx",
    "src/components/auth/AuthFragmentRedirect.tsx",
  ];
  for (const f of files) {
    const logLines = read(f).split("\n").filter((l) => /console\./.test(l));
    for (const line of logLines) {
      // The leading label is a function name (e.g. acceptEmailLinkAction), not data.
      const payload = line.replace(/[A-Za-z]+Action:/g, "");
      assert.equal(/token|hash|email|href|url|link/i.test(payload), false, `${f}: ${line.trim()}`);
    }
  }
});

test("the confirmation client never persists the token", () => {
  // Comments describe the rule; only executable code is checked.
  const code = read("src/components/auth/ConfirmEmailLink.tsx")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.equal(/localStorage|sessionStorage|document\.cookie|indexedDB/.test(code), false);
});

test("no code path lets a URL code or fragment create a session", () => {
  const all = sources.map((f) => readFileSync(f, "utf8")).join("\n");
  assert.equal(/exchangeCodeForSession|setSession\(/.test(all), false);
});

test("password-recovery email is sent only through the resend planner", () => {
  const users = sources
    .filter((f) => /resetPasswordForEmail/.test(readFileSync(f, "utf8")))
    .map((f) => relative(ROOT, f));
  assert.deepEqual(users, ["src/lib/team/actions.ts"]);
});

test("sensitive auth routes carry no-store and no-referrer headers", () => {
  const src = read("next.config.ts");
  for (const needle of ["no-store", "no-referrer", '"/auth/:path*"', '"/invite/:path*"', '"/login"']) {
    assert.ok(src.includes(needle), needle);
  }
});
