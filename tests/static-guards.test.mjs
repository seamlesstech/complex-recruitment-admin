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

// ---- Phase 5A: database containment invariants -------------------------------------------
import { readdirSync as _readdir } from "node:fs";

const migrations = _readdir(join(ROOT, "supabase/migrations")).sort();
const containment = migrations.find((f) => f.includes("database_security_containment"));

test("5A migration exists, is the newest migration and is transaction-safe and self-verifying", () => {
  assert.ok(containment, "containment migration present");
  assert.equal(migrations[migrations.length - 1], containment, "must sort after every earlier migration");
  const sql = read(`supabase/migrations/${containment}`);
  const code = sql.replace(/--[^\n]*/g, "");
  // One atomic unit: the runner (SQL editor / CLI) supplies the transaction, so nothing here may
  // need to run outside one, and the self-check at the end must abort everything if it fails.
  const outsideVerify = code.replace(/\$verify\$[\s\S]*?\$verify\$/, "");
  assert.ok(!/\bconcurrently\b|\bvacuum\b|\bcommit\s*;|\bbegin\s*;/i.test(outsideVerify), "no transaction-incompatible or transaction-control statements");
  assert.match(code, /\$verify\$/);
  assert.match(code, /containment check failed/);
});

test("5A migration never grants anon anything beyond SELECT on public_jobs", () => {
  const sql = read(`supabase/migrations/${containment}`).replace(/--[^\n]*/g, "");
  const anonGrants = [...sql.matchAll(/grant\s+([^;]*?)\s+to\s+([^;]*);/gi)].filter((m) => /\banon\b/i.test(m[2]));
  for (const [, privs, , ] of anonGrants) assert.match(privs, /select\s+on\s+(table\s+)?public_jobs/i);
  assert.ok(!/grant\s+all/i.test(sql), "no GRANT ALL anywhere");
});

test("5A migration makes the notification-preferences view security_invoker and anon-less", () => {
  const sql = read(`supabase/migrations/${containment}`);
  assert.match(sql, /effective_notification_preferences\s+with\s*\(\s*security_invoker\s*=\s*true\s*\)/i);
  assert.match(sql, /auth\.uid\(\)/);
});

test("no migration after the containment one re-grants broad access to anon/authenticated", () => {
  for (const f of migrations.filter((m) => m > containment)) {
    const sql = read(`supabase/migrations/${f}`).replace(/--[^\n]*/g, "");
    assert.ok(!/grant\s+all[^;]*\bto\s+[^;]*\b(anon|authenticated)\b/i.test(sql), `${f} re-grants ALL`);
  }
});

test("the Admin app never calls the Storage upload/update APIs with a staff session (CV files are immutable)", () => {
  for (const file of sources) {
    const src = readFileSync(file, "utf8");
    assert.ok(!/\.storage\s*\.from\([^)]*\)\s*\.(upload|update|remove|move|copy)\(/.test(src), `${relative(ROOT, file)} writes to Storage`);
  }
});
