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

test("5A migration exists, sorts after every pre-5A migration and is transaction-safe and self-verifying", () => {
  assert.ok(containment, "containment migration present");
  const pre5A = migrations.filter((m) => m < containment);
  assert.ok(pre5A.length > 0 && migrations.indexOf(containment) === pre5A.length, "no migration may sort between the earlier ones and 5A out of order");
  assert.ok(migrations.slice(pre5A.length + 1).every((m) => m > containment), "later migrations come strictly after 5A");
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

// ---- Phase 5B: candidate document access control -----------------------------------------
const docAccess = migrations.find((f) => f.includes("candidate_document_access_control"));

test("5B migration exists, sorts after the 5A migration and is transaction-safe and self-verifying", () => {
  assert.ok(docAccess, "document access migration present");
  assert.ok(docAccess > containment, "must apply after the 5A containment migration");
  // Phase 5C (and later migrations) came after; 5B must still be the newest one that came before 5C.
  const phase5c = migrations.find((f) => f.includes("staff_security_ownership_and_viewer_privacy"));
  const before5c = migrations.filter((f) => !phase5c || f < phase5c);
  assert.equal(before5c[before5c.length - 1], docAccess, "must be the newest migration before Phase 5C");
  const code = read(`supabase/migrations/${docAccess}`).replace(/--[^\n]*/g, "");
  const outsideVerify = code.replace(/\$verify\$[\s\S]*?\$verify\$/, "");
  assert.ok(!/\bconcurrently\b|\bvacuum\b|\bcommit\s*;|\bbegin\s*;/i.test(outsideVerify), "no transaction control");
  assert.match(code, /document access check failed/);
});

test("5B migration: every function is SECURITY DEFINER with an EMPTY search_path, and no client role can run the triggers", () => {
  const code = read(`supabase/migrations/${docAccess}`).replace(/--[^\n]*/g, "");
  const names = [
    "staff_can_read_candidate_document",
    "staff_can_read_candidate_document_object",
    "guard_candidate_ownership_identity",
    "guard_application_ownership_identity",
  ];
  const defs = code.match(/create or replace function public\.\w+\([^)]*\)[\s\S]*?\$\$;/gi) ?? [];
  assert.equal(defs.length, names.length, "exactly the four functions are defined");
  for (const def of defs) {
    assert.match(def, /security definer/i);
    assert.match(def, /set search_path = ''/i, "empty search_path");
    assert.ok(!/(?<!distinct\s)\bfrom\s+(?!public\.|pg_catalog\.|\()\w+/i.test(def), "every table reference is schema-qualified");
    assert.ok(!/\bjoin\s+(?!public\.)\w+/i.test(def), "every join is schema-qualified");
  }
  for (const fn of names) {
    assert.match(code, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated`, "i"));
  }
  for (const fn of names.slice(0, 2)) {
    assert.match(code, new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated`, "i"));
  }
  assert.ok(!/grant[^;]*\bto\b[^;]*\b(anon|public)\b/i.test(code), "nothing is granted to anon or PUBLIC");
  assert.ok(!/grant execute[^;]*guard_/i.test(code), "trigger functions are not granted to anyone");
});

test("5B migration: all three read paths use the shared function; no 'any recruiter' and no administrator-only Storage exception remains", () => {
  const code = read(`supabase/migrations/${docAccess}`).replace(/--[^\n]*/g, "");
  assert.match(code, /alter policy candidate_documents_select on public\.candidate_documents\s+using \(public\.staff_can_read_candidate_document\(id\)\)/i);
  assert.match(code, /alter policy application_documents_select on public\.application_documents\s+using \(public\.staff_can_read_candidate_document\(candidate_document_id\)\)/i);
  const storage = code.match(/alter policy "candidate documents readable by internal staff" on storage\.objects[\s\S]*?;/i)?.[0] ?? "";
  assert.match(storage, /public\.staff_can_read_candidate_document_object\(name\)/);
  assert.match(storage, /bucket_id = 'candidate-documents'/);
  assert.ok(!/is_admin_tier/.test(storage), "no administrator exception for objects without a metadata record");
  const policies = code.match(/alter policy[\s\S]*?;/gi) ?? [];
  assert.equal(policies.length, 5, "three read policies and the two insert policies");
  for (const body of policies.slice(0, 3)) assert.ok(!/current_profile_role\(\)[^;]*recruiter/i.test(body), "no blanket recruiter predicate");
  assert.ok(!/create policy|grant\s+(insert|update|delete|all)/i.test(code), "5B adds no policy or write privilege");
});

test("5B migration: ownership guards exist for candidates and applications and bind inactive assignees for every caller", () => {
  const code = read(`supabase/migrations/${docAccess}`).replace(/--[^\n]*/g, "");
  assert.match(code, /create trigger guard_candidates_ownership_identity\s+before insert or update of owner_id, email on public\.candidates/i);
  assert.match(code, /create trigger guard_applications_ownership_identity\s+before insert or update of owner_id, candidate_id on public\.applications/i);
  assert.match(code, /alter policy candidates_insert[\s\S]*owner_id is null or owner_id = public\.current_profile_id\(\)/i);
  assert.match(code, /alter policy applications_insert[\s\S]*owner_id is null or owner_id = public\.current_profile_id\(\)/i);
  assert.match(code, /raise exception 'owner_not_eligible' using errcode = '23514'/);
  assert.match(code, /p\.role in \('super_admin', 'admin_manager', 'recruiter'\)/, "assignees are limited to active Super Admins, Managers and Recruiters");
  assert.match(code, /application_has_linked_documents/);
  assert.match(code, /application_claim_ineligible/);
  assert.match(code, /candidate_identity_protected/);
});

test("signed document URLs stay short-lived, are minted from the caller's own session and never use the privileged client", () => {
  const src = read("src/lib/documents/access.ts");
  assert.match(src, /SIGNED_URL_TTL_SECONDS = 120/);
  assert.ok(!/supabase\/admin/.test(src), "document access must use the caller's session so RLS and Storage policies apply");
  assert.match(src, /createSignedUrl\(/);
  assert.ok(!/createSignedUrls\(|getPublicUrl\(/.test(src), "no batch or permanent public URLs");
});

test("the Documents card renders only document ids in links (no Storage paths, no signed URLs)", () => {
  const code = read("src/components/admin/detail/DocumentsSection.tsx");
  assert.ok(!/object_path|objectPath|signedUrl|createSignedUrl|storage\./i.test(code));
  assert.match(code, /\/api\/documents\/\$\{encodeURIComponent\(documentId\)\}/);
});

test("document queries never select Storage paths and skip the query entirely for roles without document access", () => {
  for (const f of ["src/lib/candidates/queries.ts", "src/lib/applications/queries.ts"]) {
    const src = read(f);
    assert.ok(!/object_path/.test(src), `${f} must not read object_path`);
    assert.match(src, /access\.level === "none"\) return \[\]/);
  }
});

test("candidate and application assignment selectors offer exactly the roles the database accepts as assignees", () => {
  const lookups = read("src/lib/lookups/queries.ts");
  const roles = lookups.match(/ASSIGNABLE_ROLES = \[([^\]]*)\]/)?.[1].match(/"([^"]+)"/g)?.map((x) => x.replace(/"/g, "")).sort();
  assert.deepEqual(roles, ["admin_manager", "recruiter", "super_admin"]);
  const mig = read(`supabase/migrations/${docAccess}`);
  assert.match(mig, /p\.role in \('super_admin', 'admin_manager', 'recruiter'\)/);
  for (const page of [
    "src/app/(admin)/candidates/page.tsx",
    "src/app/(admin)/candidates/[id]/page.tsx",
    "src/app/(admin)/applications/page.tsx",
    "src/app/(admin)/applications/[id]/page.tsx",
  ]) {
    const src = read(page);
    assert.match(src, /getAssignableOwnerOptions\(\)|ownerOptionsFor\(profile\.role\)/, page);
    assert.ok(!/getOwnerOptions\(\)/.test(src), `${page} must not offer Viewers as assignees`);
  }
});
