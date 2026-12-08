// Phase 5C application-side checks: pure helpers and static guards on the source tree (no database).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { isMissingRelationError } from "../src/lib/supabase/missing-relation.ts";
import { emailFromClaims } from "../src/lib/auth/claims-email.ts";
import {
  assignmentRuleMessage,
  OWNER_NOT_ELIGIBLE_MESSAGE,
  JOB_PUBLISH_REQUIRES_OWNER_MESSAGE,
  INVALID_JOB_TRANSITION_MESSAGE,
  ENQUIRY_CONVERSION_PROTECTED_MESSAGE,
  ARCHIVE_ADMIN_ONLY_MESSAGE,
} from "../src/lib/team/assignment-errors.ts";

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

test("isMissingRelationError recognises exactly the 'object not deployed yet' codes", () => {
  for (const code of ["PGRST205", "PGRST202", "42P01", "42883"]) assert.equal(isMissingRelationError({ code }), true, code);
  for (const code of ["42501", "PGRST116", "23514", "42703", "", null, undefined]) assert.equal(isMissingRelationError({ code }), false, String(code));
  assert.equal(isMissingRelationError(null), false);
  assert.equal(isMissingRelationError(undefined), false);
  assert.equal(isMissingRelationError({ message: "relation does not exist" }), false, "only codes decide, never message text");
});

test("assignmentRuleMessage maps every Phase 5C rule to a friendly sentence and nothing else", () => {
  assert.equal(assignmentRuleMessage({ code: "23514", message: "owner_not_eligible" }), OWNER_NOT_ELIGIBLE_MESSAGE);
  assert.equal(assignmentRuleMessage({ code: "42501", message: "job_publish_requires_owner" }), JOB_PUBLISH_REQUIRES_OWNER_MESSAGE);
  assert.equal(assignmentRuleMessage({ code: "23514", message: "invalid_job_status_transition" }), INVALID_JOB_TRANSITION_MESSAGE);
  assert.equal(assignmentRuleMessage({ code: "23514", message: "enquiry_conversion_protected" }), ENQUIRY_CONVERSION_PROTECTED_MESSAGE);
  assert.equal(assignmentRuleMessage({ code: "42501", message: "archive_admin_only" }), ARCHIVE_ADMIN_ONLY_MESSAGE);
  // the code and the rule name must both match: a rule name under another code, or a generic error, is not mapped
  assert.equal(assignmentRuleMessage({ code: "23505", message: "job_publish_requires_owner" }), null);
  assert.equal(assignmentRuleMessage({ code: "42501", message: "new row violates row-level security policy" }), null);
  assert.equal(assignmentRuleMessage(null), null);
  for (const m of [OWNER_NOT_ELIGIBLE_MESSAGE, JOB_PUBLISH_REQUIRES_OWNER_MESSAGE, INVALID_JOB_TRANSITION_MESSAGE, ENQUIRY_CONVERSION_PROTECTED_MESSAGE, ARCHIVE_ADMIN_ONLY_MESSAGE]) {
    assert.ok(!/23514|42501|owner_not_eligible|_protected|trigger|policy|violates/i.test(m), `no raw database wording in: ${m}`);
  }
});

test("every owner selector offers only eligible assignees: no unrestricted 'all active members' lookup remains", () => {
  assert.ok(!/getOwnerOptions/.test(sources.map((f) => readFileSync(f, "utf8")).join("\n")), "getOwnerOptions was removed");
  const lookups = read("src/lib/lookups/queries.ts");
  assert.match(lookups, /\.in\("role", \[\.\.\.ASSIGNABLE_ROLES\]\)/);
  assert.match(lookups, /\.eq\("status", "active"\)/);
  for (const page of [
    "src/app/(admin)/jobs/page.tsx", "src/app/(admin)/jobs/new/page.tsx", "src/app/(admin)/jobs/[id]/edit/page.tsx",
    "src/app/(admin)/enquiries/page.tsx", "src/app/(admin)/enquiries/[id]/page.tsx",
    "src/app/(admin)/staff-requests/page.tsx", "src/app/(admin)/staff-requests/[id]/page.tsx",
    "src/app/(admin)/candidates/page.tsx", "src/app/(admin)/applications/page.tsx",
  ]) assert.match(read(page), /getAssignableOwnerOptions\(\)|ownerOptionsFor\(profile\.role\)/, page);
  // Phase 5D: list pages go through ownerOptionsFor, which is the same eligible-assignee lookup for staff
  // and nothing at all for a Viewer.
  assert.match(lookups, /isOperationalRole\(role\) \? getAssignableOwnerOptions\(\) : \[\]/);
});

test("emailFromClaims: present, absent, malformed and padded claims (display only)", () => {
  assert.equal(emailFromClaims({ sub: "u1", email: "person@example.test" }), "person@example.test");
  assert.equal(emailFromClaims({ sub: "u1", email: "  person@example.test  " }), "person@example.test");
  assert.equal(emailFromClaims({ sub: "u1" }), "", "absent claim gives an empty display value, never an error");
  assert.equal(emailFromClaims({ sub: "u1", email: null }), "");
  assert.equal(emailFromClaims({ sub: "u1", email: 42 }), "");
  assert.equal(emailFromClaims({ sub: "u1", email: ["a@b.test"] }), "");
  assert.equal(emailFromClaims(null), "");
  assert.equal(emailFromClaims(undefined), "");
  assert.equal(emailFromClaims("person@example.test"), "", "only a claims object is read");
});

test("no client session reads the Auth email from profiles; identity never rests on the display email", () => {
  // every session-level profiles select across the app must not name the email column, except the
  // non-Viewer deployment-safety fallback in team/queries.ts (reachable only while team_directory() is missing)
  for (const f of sources) {
    const rel = relative(ROOT, f);
    const src = readFileSync(f, "utf8");
    if (/from "@\/lib\/supabase\/admin"/.test(src)) continue; // service-role modules are checked below
    const selects = [...src.matchAll(/\.from\("profiles"\)\s*\.select\(\s*"([^"]*)"/g)].map((m) => m[1]);
    for (const cols of selects) {
      if (!/\bemail\b/.test(cols)) continue;
      assert.equal(rel, "src/lib/team/queries.ts", `${rel} selects profiles.email under a user session`);
    }
  }
  const profile = read("src/lib/auth/profile.ts");
  assert.match(profile, /emailFromClaims\(claimsData\?\.claims\)/);
  assert.match(profile, /claims\?\.sub/, "identity is the verified user id");

  const team = read("src/lib/team/queries.ts");
  assert.match(team, /rpc\("team_directory"\)/);
  const beforeFallback = team.slice(0, team.indexOf("const fallback"));
  assert.match(beforeFallback, /isMissingRelationError\(error\)/);
  assert.match(beforeFallback, /if \(await isViewerSession\(\)\) return getOwnRowOnly\(\);/, "a Viewer never takes the full-roster fallback");
  const ownRow = team.slice(team.indexOf("async function getOwnRowOnly"));
  assert.ok(!/select\("[^"]*\bemail\b/.test(ownRow.slice(0, ownRow.indexOf("\n}\n"))), "own-row fallback does not select email");

  // password change re-authenticates with the Auth server's address for the same user id, not the display email
  const actions = read("src/lib/auth/actions.ts");
  const change = actions.slice(actions.indexOf("export async function changePasswordAction"));
  assert.match(change, /auth\.getUser\(\)/);
  assert.match(change, /userData\?\.user\?\.id === profile\.id/);
  assert.match(change, /reauthData\.user\?\.id !== profile\.id/);
  assert.ok(!/email:\s*profile\.email/.test(change), "never re-authenticates with the claims email");

  // invitation duplicate pre-check and resend read with the service role, so Active, Invited and Disabled
  // accounts are all still detected after profiles.email is closed to sessions
  const teamActions = read("src/lib/team/actions.ts");
  const pre = teamActions.slice(teamActions.indexOf("export async function inviteTeamMemberAction"), teamActions.indexOf("inviteUserByEmail"));
  assert.match(pre, /admin\s*\.from\("profiles"\)/);
  assert.ok(!/\.eq\("status"/.test(pre), "the duplicate check is not limited to one status");
  assert.match(teamActions, /admin\.from\("profiles"\)\.select\("id, email, status"\)/, "resend loads the target with the service role");
  assert.match(read("src/lib/auth/onboarding.ts"), /admin\.from\("profiles"\)\.select\("id, email, status"\)/);
});

const VIEWER_SOURCES = [
  ["src/lib/candidates/queries.ts", "viewer_candidates", "getCandidates"],
  ["src/lib/applications/queries.ts", "viewer_applications", "getApplications"],
  ["src/lib/enquiries/queries.ts", "viewer_enquiries", "getEnquiries"],
  ["src/lib/jobs/queries.ts", "viewer_jobs", "getJobs"],
  ["src/lib/staff-requests/queries.ts", "viewer_staff_requests", "getStaffRequests"],
];

test("a Viewer's lists come only from the allow-listed views, with no fallback to the base tables", () => {
  assert.ok(!sources.some((f) => /viewer_job_application_counts|viewer-counts/.test(readFileSync(f, "utf8"))), "the removed view is not referenced");
  for (const [file, view, list] of VIEWER_SOURCES) {
    const src = read(file);
    assert.ok(src.includes(`"${view}"`), `${file} uses ${view}`);
    assert.ok(!/isMissingRelationError/.test(src), `${file} does not branch to another query on a missing object`);
    assert.match(src, /from "@\/lib\/viewer\/projection"/, `${file} goes through the Viewer projection helpers`);
    // the list function decides the Viewer branch first and returns from it
    const fn = src.slice(src.indexOf(`export async function ${list}(`));
    assert.match(fn.slice(0, 200), /if \(await isViewerSession\(\)\) return get\w+ForViewer\(\);/, `${list} returns the Viewer projection directly`);
    // no Viewer select names a personal or identity column
    for (const m of src.matchAll(/\.from\("viewer_\w+"\)\s*\.select\("([^"]+)"/g)) {
      for (const forbidden of ["full_name", "email", "phone", "location", "message", "subject", "contact_name", "owner_id", "owner_name", "candidate_id", "job_id", "requirement_title", "description", "pay_from", "pay_to"]) {
        assert.ok(!new RegExp(`\\b${forbidden}\\b`).test(m[1]), `${file} Viewer select must not include ${forbidden}`);
      }
    }
  }
  const projection = read("src/lib/viewer/projection.ts");
  assert.match(projection, /isMissingRelationError\(result\.error\)\) \{[\s\S]*?return \[\];/, "a missing view gives an empty list");
  assert.match(projection, /isMissingRelationError\(result\.error\)\) \{[\s\S]*?return 0;/, "a missing view gives zero");
  assert.match(projection, /throw new Error/, "any other error fails closed");
  const team = read("src/lib/team/queries.ts");
  const workload = team.slice(team.indexOf("export async function getTeamWorkloadByMemberId"));
  assert.match(workload.slice(0, 300), /if \(await isViewerSession\(\)\) \{\s*return Object\.fromEntries\(members\.map\(\(member\) => \[member\.id, EMPTY_WORKLOAD\]\)\);/);
  assert.ok(!/viewer_applications|viewer_enquiries/.test(team), "no per-person workload is derived for a Viewer");
});

test("Viewer detail and editor pages are restricted before any record query runs", () => {
  for (const [page, query] of [
    ["candidates/[id]/page.tsx", /getCandidateForDetail\(id\)/],
    ["applications/[id]/page.tsx", /getApplicationForDetail\(id\)/],
    ["enquiries/[id]/page.tsx", /getEnquiryForDetail\(id\)/],
    ["staff-requests/[id]/page.tsx", /getStaffRequestForDetail\(id\)/],
    ["jobs/[id]/edit/page.tsx", /getJobForEditor\(id\)/],
    ["jobs/new/page.tsx", /getEmployerOptions\(\)/],
  ]) {
    const src = read(`src/app/(admin)/${page}`);
    // Phase 5D: the vacancy creator is gated by the shared canCreateRecord() (Viewer and unknown roles refused).
    const gate = page === "jobs/new/page.tsx" ? src.search(/if \(!canCreateRecord\(creator\.role\)\)/) : src.indexOf("isViewerSession()");
    const q = src.search(query);
    assert.ok(gate > 0 && q > 0 && gate < q, `${page} gates the Viewer before its queries`);
    assert.match(src, /<RestrictedDetail/);
  }
  assert.match(read("src/app/(admin)/jobs/page.tsx"), /canCreate=\{canCreateRecord\(profile\.role\)\}/);
  assert.match(read("src/components/admin/dashboard/DashboardView.tsx"), /\{canCreateRecord\(role\) \? \(/);
});

test("the migration, the owner selectors and the Viewer views agree on the eligible roles and the view names", () => {
  const files = readdirSync(join(ROOT, "supabase/migrations")).filter((n) => n.includes("staff_security_ownership_and_viewer_privacy"));
  assert.equal(files.length, 1);
  const mig = read(`supabase/migrations/${files[0]}`);
  for (const [, view] of VIEWER_SOURCES) {
    assert.ok(mig.includes(`create view public.${view} with (security_barrier = true)`), view);
  }
  assert.ok(!mig.includes("create view public.viewer_job_application_counts"));
  assert.match(mig, /create function public\.team_directory\(\)/);
  assert.match(mig, /create function public\.team_summary\(\)/);
  assert.ok(sources.some((f) => /rpc\("team_directory"\)/.test(readFileSync(f, "utf8"))));
  assert.ok(sources.some((f) => /rpc\("team_summary"\)/.test(readFileSync(f, "utf8"))));
  // every column the app selects from a Viewer view exists in that view's definition
  for (const [file, view] of VIEWER_SOURCES) {
    const def = mig.slice(mig.indexOf(`create view public.${view}`));
    const body = def.slice(0, def.indexOf(";"));
    for (const m of read(file).matchAll(new RegExp(`\\.from\\("${view}"\\)\\s*\\.select\\("([^"]+)"`, "g"))) {
      for (const col of m[1].split(",").map((c) => c.trim())) {
        assert.match(body, new RegExp(`(\\.${col}\\b|\\bas ${col}\\b)`), `${view}.${col} used by ${file}`);
      }
    }
  }
});

test("the privileged admin client is still limited to the approved modules after Phase 5C", () => {
  const allowed = new Set(["src/lib/team/actions.ts", "src/lib/auth/invite-actions.ts", "src/lib/auth/onboarding.ts"]);
  const offenders = sources
    .filter((f) => /from "@\/lib\/supabase\/admin"/.test(readFileSync(f, "utf8")))
    .map((f) => relative(ROOT, f))
    .filter((f) => !allowed.has(f));
  assert.deepEqual(offenders, []);
});

test("no server action introduces a service-role write for an operational record", () => {
  for (const f of ["jobs", "candidates", "applications", "enquiries", "staff-requests"]) {
    const src = readdirSync(join(ROOT, "src/lib", f)).map((n) => read(`src/lib/${f}/${n}`)).join("\n");
    assert.ok(!/createAdminClient|supabase\/admin/.test(src), `${f} must run under the caller's own session`);
  }
});
