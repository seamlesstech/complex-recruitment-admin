// Phase 5D application-side checks: the shared permission helpers, the ownership outcome interpreters, the
// profile / preference validation, and static guards on the source tree (no database, no browser).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  canAccessArea,
  canCreateRecord,
  canInviteStaff,
  canPublishVacancy,
  describeOwner,
  isAdministrator,
  isOperationalRole,
  NOTES_RESTRICTED_MESSAGE,
  LIVE_VACANCY_RELEASE_MESSAGE,
  ownerChoicesFor,
  resolveRecordAccess,
  teamViewFor,
  OWNED_MODULE_KEYS,
} from "../src/lib/permissions/staff.ts";
import { interpretClaim, interpretRelease, isOwnedModule, OWNED_MODULE_TABLES } from "../src/lib/ownership/result.ts";
import { NOT_PERMITTED_MESSAGE, CLAIM_INELIGIBLE_MESSAGE } from "../src/lib/team/assignment-errors.ts";
import { normaliseDisplayName, validatePreferenceChanges, DISPLAY_NAME_MAX } from "../src/lib/settings/validation.ts";
import { greetingFor } from "../src/lib/dashboard/greeting.ts";
import {
  ALL_OWNERS,
  ALL_RECORDS,
  defaultOwnerFilter,
  matchesOwnerFilter,
  ownerFilterOptions,
} from "../src/lib/lists/owner-filter.ts";
import { canOpenRecordDetail } from "../src/lib/permissions/staff.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), "utf8");
/** Source without comments, for guards about what the code does (comments may name what was removed). */
const code = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}
const SRC = walk(join(ROOT, "src")).map((full) => ({ path: relative(ROOT, full), text: readFileSync(full, "utf8") }));

const ME = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const ROLES = ["super_admin", "admin_manager", "recruiter", "viewer"];
const AREAS = ["dashboard", "jobs", "applications", "candidates", "staff-requests", "enquiries", "activity", "notifications", "team", "settings"];

// ---------------------------------------------------------------------------------------------------
// Permission matrix
// ---------------------------------------------------------------------------------------------------

test("navigation areas: operational roles see everything; a Viewer has no activity or notifications; unknown roles nothing", () => {
  for (const role of ["super_admin", "admin_manager", "recruiter"]) {
    for (const area of AREAS) assert.equal(canAccessArea(role, area), true, `${role} ${area}`);
  }
  for (const area of AREAS) {
    assert.equal(canAccessArea("viewer", area), !["activity", "notifications"].includes(area), `viewer ${area}`);
    for (const role of [null, undefined, "", "owner", "SUPER_ADMIN"]) assert.equal(canAccessArea(role, area), false);
  }
});

test("role predicates, record creation, invitations and the Team view fail safe", () => {
  assert.deepEqual(ROLES.map(isAdministrator), [true, true, false, false]);
  assert.deepEqual(ROLES.map(isOperationalRole), [true, true, true, false]);
  assert.deepEqual(ROLES.map(canCreateRecord), [true, true, true, false]);
  assert.deepEqual(ROLES.map(canInviteStaff), [true, false, false, false]);
  assert.deepEqual(ROLES.map(teamViewFor), ["full", "full", "colleagues", "summary"]);
  for (const role of [null, undefined, "x"]) {
    assert.equal(canCreateRecord(role), false);
    assert.equal(canInviteStaff(role), false);
    assert.equal(teamViewFor(role), "summary");
  }
});

test("owner choices on creation: administrators everyone, a Recruiter only themselves, anyone else nobody", () => {
  const options = [{ id: ME, name: "Synthetic A" }, { id: OTHER, name: "Synthetic B" }];
  assert.equal(ownerChoicesFor({ id: ME, role: "super_admin" }, options).length, 2);
  assert.equal(ownerChoicesFor({ id: ME, role: "admin_manager" }, options).length, 2);
  assert.deepEqual(ownerChoicesFor({ id: ME, role: "recruiter" }, options).map((o) => o.id), [ME]);
  assert.deepEqual(ownerChoicesFor({ id: ME, role: "viewer" }, options), []);
  assert.deepEqual(ownerChoicesFor(null, options), []);
});

test("publishing a vacancy needs an administrator or the vacancy's own Recruiter", () => {
  assert.equal(canPublishVacancy({ id: ME, role: "super_admin" }, null), true);
  assert.equal(canPublishVacancy({ id: ME, role: "admin_manager" }, OTHER), true);
  assert.equal(canPublishVacancy({ id: ME, role: "recruiter" }, ME), true);
  assert.equal(canPublishVacancy({ id: ME, role: "recruiter" }, null), false);
  assert.equal(canPublishVacancy({ id: ME, role: "recruiter" }, OTHER), false);
  assert.equal(canPublishVacancy({ id: ME, role: "viewer" }, ME), false);
  assert.equal(canPublishVacancy(null, ME), false);
});

test("record access: administrators edit and reassign every module but never claim or release", () => {
  for (const role of ["super_admin", "admin_manager"]) {
    for (const mod of OWNED_MODULE_KEYS) {
      for (const ownerId of [null, ME, OTHER]) {
        const a = resolveRecordAccess({ id: ME, role }, mod, { ownerId, candidateOwnerId: OTHER, liveVacancy: true });
        assert.equal(a.state, "administrator");
        assert.equal(a.canEdit, true);
        assert.equal(a.canReassign, true);
        assert.equal(a.canClaim, false);
        assert.equal(a.canRelease, false);
        assert.equal(a.notes, "full");
        assert.equal(a.canAddNote, true);
      }
    }
  }
});

test("record access: a Recruiter owns, claims, or reads only, matching the database rules", () => {
  const rec = { id: ME, role: "recruiter" };
  for (const mod of OWNED_MODULE_KEYS) {
    const own = resolveRecordAccess(rec, mod, { ownerId: ME });
    assert.equal(own.state, "owner");
    assert.ok(own.canEdit && own.canRelease && !own.canClaim && !own.canReassign);
    assert.equal(own.notes, "full");

    const free = resolveRecordAccess(rec, mod, { ownerId: null });
    assert.equal(free.state, "claimable");
    // Claim first: an unassigned record opens read-only with Assign to me; notes stay as the database allows.
    assert.ok(free.canClaim && !free.canEdit && !free.canRelease && !free.canReassign);
    assert.equal(free.notes, "full");
    assert.equal(free.canAddNote, true);

    const theirs = resolveRecordAccess(rec, mod, { ownerId: OTHER });
    assert.equal(theirs.state, "assigned-elsewhere");
    assert.ok(!theirs.canEdit && !theirs.canClaim && !theirs.canRelease && !theirs.canAddNote);
    assert.equal(theirs.notes, "restricted");
  }
});

test("record access: the Phase 5B application claim rule and the Phase 5C live-vacancy rule", () => {
  const rec = { id: ME, role: "recruiter" };
  const blocked = resolveRecordAccess(rec, "applications", { ownerId: null, candidateOwnerId: OTHER });
  assert.equal(blocked.state, "claim-blocked");
  assert.ok(!blocked.canClaim && !blocked.canEdit && !blocked.canAddNote);
  assert.equal(blocked.notes, "restricted");
  assert.ok(resolveRecordAccess(rec, "applications", { ownerId: null, candidateOwnerId: ME }).canClaim);
  assert.ok(resolveRecordAccess(rec, "applications", { ownerId: null, candidateOwnerId: null }).canClaim);
  // The candidate rule is applications-only.
  assert.ok(resolveRecordAccess(rec, "candidates", { ownerId: null, candidateOwnerId: OTHER }).canClaim);

  const liveOwned = resolveRecordAccess(rec, "jobs", { ownerId: ME, liveVacancy: true });
  assert.equal(liveOwned.canRelease, false);
  assert.equal(liveOwned.releaseBlockedReason, LIVE_VACANCY_RELEASE_MESSAGE);
  assert.equal(liveOwned.canEdit, true);
  const liveFree = resolveRecordAccess(rec, "jobs", { ownerId: null, liveVacancy: true });
  assert.ok(liveFree.canClaim && !liveFree.canEdit, "an unassigned live vacancy is claimed before it is edited");
  assert.ok(resolveRecordAccess(rec, "jobs", { ownerId: ME, liveVacancy: false }).canRelease);
});

test("record access: a Viewer, a missing context and an unknown role get nothing", () => {
  for (const ctx of [{ id: ME, role: "viewer" }, null, undefined, { id: "", role: "recruiter" }, { id: ME, role: "nobody" }]) {
    for (const mod of OWNED_MODULE_KEYS) {
      const a = resolveRecordAccess(ctx, mod, { ownerId: null });
      assert.equal(a.state, "no-access");
      assert.ok(!a.canEdit && !a.canClaim && !a.canRelease && !a.canReassign && !a.canAddNote);
      assert.equal(a.notes, "restricted");
    }
  }
  assert.match(NOTES_RESTRICTED_MESSAGE, /assigned recruiter and administrators/);
  assert.doesNotMatch(NOTES_RESTRICTED_MESSAGE, /\d/, "the restricted message never carries a count");
});

test("owner description never invents a person", () => {
  assert.equal(describeOwner({ id: ME, role: "recruiter" }, null, "x"), "Unassigned");
  assert.equal(describeOwner({ id: ME, role: "recruiter" }, ME, "Synthetic A"), "You");
  assert.equal(describeOwner({ id: ME, role: "recruiter" }, OTHER, "Synthetic B"), "Synthetic B");
  assert.equal(describeOwner({ id: ME, role: "recruiter" }, OTHER, "  "), "Another team member");
});

// ---------------------------------------------------------------------------------------------------
// Ownership outcomes (compare-and-set)
// ---------------------------------------------------------------------------------------------------

test("claim outcomes: success only when the database confirmed it, honest stale states otherwise", () => {
  assert.deepEqual(interpretClaim("candidates", ME, null, 1, null), { ok: true });
  // A repeated click or second tab: already theirs.
  assert.deepEqual(interpretClaim("candidates", ME, null, 0, { ownerId: ME }), { ok: true });
  const lost = interpretClaim("candidates", ME, null, 0, { ownerId: OTHER });
  assert.equal(lost.ok, false);
  assert.equal(lost.stale, true);
  assert.match(lost.error, /just been assigned to someone else/);
  const gone = interpretClaim("jobs", ME, null, 0, null);
  assert.equal(gone.stale, true);
  assert.match(gone.error, /no longer available/);
  assert.deepEqual(interpretClaim("enquiries", ME, null, 0, { ownerId: null }), { ok: false, error: NOT_PERMITTED_MESSAGE, stale: false });
  const rule = interpretClaim("applications", ME, { code: "42501", message: "application_claim_ineligible" }, 0, null);
  assert.deepEqual(rule, { ok: false, error: CLAIM_INELIGIBLE_MESSAGE, stale: true });
  assert.deepEqual(interpretClaim("jobs", ME, { code: "42501", message: "permission denied" }, 0, null), {
    ok: false,
    error: NOT_PERMITTED_MESSAGE,
    stale: false,
  });
  const generic = interpretClaim("staff-requests", ME, { code: "08006", message: "x" }, 0, null);
  assert.equal(generic.ok, false);
  assert.doesNotMatch(generic.error, /08006|x$/, "database detail is not shown");
});

test("release outcomes mirror claims", () => {
  assert.deepEqual(interpretRelease("jobs", ME, null, 1, null), { ok: true });
  assert.deepEqual(interpretRelease("jobs", ME, null, 0, { ownerId: null }), { ok: true });
  const moved = interpretRelease("jobs", ME, null, 0, { ownerId: OTHER });
  assert.equal(moved.stale, true);
  assert.deepEqual(interpretRelease("jobs", ME, null, 0, { ownerId: ME }), { ok: false, error: NOT_PERMITTED_MESSAGE, stale: false });
  const live = interpretRelease("jobs", ME, { code: "42501", message: "job_publish_requires_owner" }, 0, null);
  assert.equal(live.ok, false);
  assert.equal(live.stale, true);
});

test("ownership modules are a fixed allow-list of the five owned tables", () => {
  assert.deepEqual(Object.keys(OWNED_MODULE_TABLES).sort(), [...OWNED_MODULE_KEYS].sort());
  assert.deepEqual(Object.values(OWNED_MODULE_TABLES).sort(), ["applications", "candidates", "enquiries", "jobs", "staff_requests"]);
  for (const bad of ["profiles", "toString", "__proto__", "constructor", "", null, 1]) assert.equal(isOwnedModule(bad), false);
});

// ---------------------------------------------------------------------------------------------------
// Profile and preference validation
// ---------------------------------------------------------------------------------------------------

test("display names are trimmed, whitespace-collapsed, bounded and free of control or bidi characters", () => {
  assert.deepEqual(normaliseDisplayName("  Synthetic   Person  "), { ok: true, value: "Synthetic Person" });
  assert.deepEqual(normaliseDisplayName("Synthetic\tPerson"), { ok: true, value: "Synthetic Person" });
  assert.equal(normaliseDisplayName("").ok, false);
  assert.equal(normaliseDisplayName("   ").ok, false);
  assert.equal(normaliseDisplayName(null).ok, false);
  assert.equal(normaliseDisplayName(42).ok, false);
  assert.equal(normaliseDisplayName("a".repeat(DISPLAY_NAME_MAX)).ok, true);
  assert.equal(normaliseDisplayName("a".repeat(DISPLAY_NAME_MAX + 1)).ok, false);
  for (const bad of ["Bad\u0000Name", "Bad\u0007", "Bad‮Name", "Bad Name", "Bad⁦Name", "Bad\u0085"]) {
    assert.equal(normaliseDisplayName(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(normaliseDisplayName("Zoë O’Brien-Ng").ok, true);
});

test("preference changes accept only known event keys, booleans and no duplicates; anything else is rejected whole", () => {
  const keys = new Set(["new_application", "assignment"]);
  assert.deepEqual(validatePreferenceChanges([{ eventKey: "assignment", inApp: true, email: false }], keys), {
    ok: true,
    value: [{ eventKey: "assignment", inApp: true, email: false }],
  });
  for (const bad of [
    [],
    null,
    "x",
    [{ eventKey: "unknown", inApp: true, email: true }],
    [{ eventKey: "assignment", inApp: "yes", email: true }],
    [{ eventKey: "assignment", inApp: true }],
    [{ eventKey: "assignment", inApp: true, email: true }, { eventKey: "assignment", inApp: false, email: false }],
    [{ eventKey: "assignment", inApp: true, email: true }, { eventKey: "new_application", inApp: true, email: true }, { eventKey: "x", inApp: true, email: true }],
    [null],
  ]) {
    assert.equal(validatePreferenceChanges(bad, keys).ok, false, JSON.stringify(bad));
  }
});

test("the dashboard greeting follows UK time, not the server clock", () => {
  assert.equal(greetingFor(new Date("2026-01-15T08:00:00Z")), "Good morning");
  assert.equal(greetingFor(new Date("2026-07-15T11:30:00Z")), "Good afternoon", "12:30 BST");
  assert.equal(greetingFor(new Date("2026-01-15T19:00:00Z")), "Good evening");
  assert.equal(greetingFor(new Date("2026-01-15T02:00:00Z")), "Good evening");
});

// ---------------------------------------------------------------------------------------------------
// Static guards: mock removal
// ---------------------------------------------------------------------------------------------------

test("no mock module, mock provider or fabricated activity remains in the application bundle", () => {
  assert.equal(existsSync(join(ROOT, "src/lib/mock")), false);
  for (const gone of [
    "src/components/admin/notifications/NotificationsProvider.tsx",
    "src/components/admin/dashboard/RecentActivityPanel.tsx",
    "src/components/admin/activity/ActivityToolbar.tsx",
    "src/components/admin/notifications/NotificationsToolbar.tsx",
  ]) {
    assert.equal(existsSync(join(ROOT, gone)), false, gone);
  }
  for (const { path, text } of SRC) {
    assert.doesNotMatch(text, /lib\/mock|NotificationsProvider|useNotifications\(|recentNotifications|RecentActivityPanel/, path);
    assert.doesNotMatch(text, /Preview only/i, `${path} has no fake "preview only" save`);
  }
});

test("the notification bell has no unread badge or count", () => {
  const bell = code("src/components/admin/NotificationPopover.tsx");
  assert.doesNotMatch(bell, /unread|badge|count/i);
  assert.match(bell, /aria-expanded=\{open\}/);
  assert.match(bell, /Escape/);
  assert.match(read("src/components/admin/Topbar.tsx"), /canAccessArea\(role, "notifications"\) \? <NotificationPopover \/> : null/);
});

test("Activity and Notifications pages show honest unavailable states and restrict Viewers", () => {
  const content = read("src/components/admin/states/FeatureStates.tsx");
  for (const page of ["activity", "notifications"]) {
    const src = read(`src/app/(admin)/${page}/page.tsx`);
    assert.match(src, /requireActiveProfile\(\)/);
    assert.match(src, /role=\{profile\.role\}/);
    assert.match(content, new RegExp(`canAccessArea\\(role, "${page}"\\)`));
  }
  assert.equal(content.match(/kind="unavailable"/g).length, 2);
  assert.equal(content.match(/kind="restricted"/g).length, 2);
});

test("navigation is filtered through canAccessArea and every entry names its area", () => {
  const config = read("src/components/admin/nav-config.ts");
  const entries = config.match(/\{ label: "[^"]+", href: "[^"]+", icon: \w+(, area: "[^"]+")? \}/g);
  assert.ok(entries && entries.length === 9);
  for (const entry of entries) assert.match(entry, /area: "/, entry);
  const sidebar = read("src/components/admin/Sidebar.tsx");
  for (const list of ["mainNavItems", "managementNavItems", "bottomNavItems"]) {
    assert.match(sidebar, new RegExp(`visibleNavItems\\(${list}, role\\)`));
  }
});

test("the dashboard has no activity feed and shows real ownership counts only to operational roles", () => {
  const page = read("src/app/(admin)/page.tsx");
  const view = code("src/components/admin/dashboard/DashboardView.tsx");
  assert.doesNotMatch(view, /Activity/);
  assert.doesNotMatch(view + page, /Good morning/);
  assert.match(page, /greetingFor\(new Date\(\)\)/);
  assert.match(page, /operational \? getWorkSummary\(profile\.id\) : Promise\.resolve\(null\)/);
  const queries = read("src/lib/dashboard/queries.ts");
  const work = queries.slice(queries.indexOf("export async function getWorkSummary"));
  assert.match(work, /count: "exact", head: true/);
  assert.doesNotMatch(work, /createAdminClient|service_role|Math\.random/);
});

// ---------------------------------------------------------------------------------------------------
// Static guards: ownership and records
// ---------------------------------------------------------------------------------------------------

test("claim and release are compare-and-set updates with the user's own session", () => {
  const actions = read("src/lib/ownership/actions.ts");
  assert.match(actions, /\.update\(\{ owner_id: profile\.id \}\)\s*\.eq\("id", id\)\s*\.is\("owner_id", null\)/);
  assert.match(actions, /\.update\(\{ owner_id: null \}\)\s*\.eq\("id", id\)\s*\.eq\("owner_id", profile\.id\)/);
  assert.match(actions, /from "@\/lib\/supabase\/server"/);
  assert.doesNotMatch(actions, /createAdminClient|supabase\/admin|SERVICE_ROLE/);
  assert.match(actions, /UUID_PATTERN\.test\(id\)/);
  assert.match(actions, /isOwnedModule\(module\)/);
});

test("the ownership control is never optimistic and blocks duplicate submissions", () => {
  const hook = read("src/components/admin/detail/useOwnershipAction.ts");
  assert.match(hook, /if \(inFlight\.current\) return false;/);
  // Success and failure both re-read the record from the server; nothing is unlocked from the client.
  assert.equal((code("src/components/admin/detail/useOwnershipAction.ts").match(/router\.refresh\(\)/g) ?? []).length, 2);
  const field = read("src/components/admin/detail/OwnershipField.tsx");
  const banner = read("src/components/admin/detail/ClaimBanner.tsx");
  for (const [name, src] of [["OwnershipField", field], ["ClaimBanner", banner]]) {
    assert.match(src, /useOwnershipAction\(module, recordId\)/, name);
    assert.match(src, /disabled=\{pending !== null\}/, name);
    // The owner shown comes from props (the server), never from the claim result.
    assert.doesNotMatch(src, /setOwner|useOptimistic/, name);
  }
  assert.match(field, /<ConfirmDialog/);
  assert.match(banner, /if \(!access\.canClaim\) return null;/);
});

test("every detail view uses the shared ownership field and is keyed on the persisted owner", () => {
  for (const [view, page] of [
    ["candidates/detail/CandidateDetailView.tsx", "candidates/[id]/page.tsx"],
    ["applications/detail/ApplicationDetailView.tsx", "applications/[id]/page.tsx"],
    ["staff-requests/detail/StaffRequestDetailView.tsx", "staff-requests/[id]/page.tsx"],
    ["enquiries/detail/EnquiryDetailView.tsx", "enquiries/[id]/page.tsx"],
  ]) {
    const v = read(`src/components/admin/${view}`);
    assert.match(v, /<OwnershipField/, view);
    assert.match(v, /resolveRecordAccess\(/, view);
    assert.match(v, /visibility=\{access\.notes\}/, view);
    assert.match(v, /canAddNote=\{access\.canAddNote\}/, view);
    const p = read(`src/app/(admin)/${page}`);
    assert.match(p, /key=\{detail\.ownerId \?\? "unassigned"\}/, page);
    assert.match(p, /<RecordNotFound/, page);
  }
  const editor = read("src/components/admin/jobs/editor/JobEditor.tsx");
  assert.match(editor, /<OwnershipField/);
  assert.match(editor, /<fieldset disabled=\{!canEdit \|\| isSubmitting\}/);
  assert.match(read("src/app/(admin)/jobs/[id]/edit/page.tsx"), /key=\{job\.draft\.owner \|\| "unassigned"\}/);
});

test("notes fail safe: restricted and read-only unless the caller says otherwise", () => {
  const notes = read("src/components/admin/detail/NotesSection.tsx");
  assert.match(notes, /visibility = "restricted"/);
  assert.match(notes, /canAddNote = false/);
  assert.match(notes, /NOTES_RESTRICTED_MESSAGE/);
});

test("only administrators change an owner through Save; everyone else keeps it", () => {
  for (const file of [
    "src/lib/candidates/actions.ts",
    "src/lib/applications/actions.ts",
    "src/lib/staff-requests/actions.ts",
    "src/lib/enquiries/actions.ts",
  ]) {
    assert.match(read(file), /isAdministrator\(profile\.role\) \? /, file);
  }
  assert.match(read("src/lib/jobs/actions.ts"), /updateJob\(id, draft, status, isAdministrator\(profile\.role\)\)/);
  assert.match(read("src/lib/jobs/queries.ts"), /if \(!changeOwner\) delete \(row as \{ owner_id\?: unknown \}\)\.owner_id;/);
});

test("creating records: Viewers refused, Recruiters only for themselves or unassigned", () => {
  for (const file of ["src/lib/jobs/actions.ts", "src/lib/candidates/actions.ts"]) {
    const src = read(file);
    assert.match(src, /if \(!canCreateRecord\(profile\.role\)\) return \{ ok: false, error: NOT_PERMITTED_MESSAGE \}/, file);
    assert.match(src, /!isAdministrator\(profile\.role\) && (draft|input)\.owner(Id)? && (draft|input)\.owner(Id)? !== profile\.id/, file);
  }
  assert.match(read("src/components/admin/candidates/AddCandidateModal.tsx"), /ownerChoicesFor\(/);
  assert.match(read("src/components/admin/candidates/CandidatesPageClient.tsx"), /canCreateRecord\(role\)/);
});

test("job row actions are real only and gated by edit access", () => {
  const menu = code("src/components/admin/jobs/RowActionMenu.tsx");
  assert.doesNotMatch(menu, /Duplicate|Delete draft/);
  assert.match(menu, /canEdit/);
  assert.match(read("src/components/admin/jobs/JobsTable.tsx"), /showActions = isOperationalRole\(role\)/);
});

test("Team: invitations stay Super Admin only and no Phase 5E controls exist", () => {
  const team = read("src/components/admin/team/TeamPageClient.tsx") + read("src/components/admin/team/TeamTable.tsx");
  assert.match(team, /canInviteStaff\(currentUser\.role\)/);
  assert.match(team, /teamViewFor\(currentUser\.role\)/);
  assert.doesNotMatch(team, /Change role|Disable account|Re-enable|Delete account|Transfer workload/i);
});

// ---------------------------------------------------------------------------------------------------
// Static guards: settings
// ---------------------------------------------------------------------------------------------------

test("My profile saves only the display name, with the user's own session, and confirms after the database", () => {
  const actions = read("src/lib/settings/actions.ts");
  assert.match(actions, /\.update\(\{ display_name: parsed\.value \}\)\s*\.eq\("id", profile\.id\)/);
  assert.match(actions, /data\.length !== 1/);
  const profileUpdates = actions.match(/from\("profiles"\)[\s\S]*?\.update\(\{([^}]*)\}\)/g) ?? [];
  assert.equal(profileUpdates.length, 1);
  assert.doesNotMatch(profileUpdates[0], /email|role|status|initials|avatar/);
  assert.doesNotMatch(actions, /createAdminClient|SERVICE_ROLE/);
  const section = read("src/components/admin/settings/ProfileSection.tsx");
  assert.match(section, /id="profile-email"[^>]*readOnly/);
  assert.match(section, /id="profile-role"[^>]*readOnly/);
  assert.match(section, /id="profile-status"/);
  assert.doesNotMatch(section, /onChange=\{\(event\) => onFieldChange\("email"/);
});

test("notification preferences persist own rows, validated against the event types, and say delivery is off", () => {
  const actions = read("src/lib/settings/actions.ts");
  assert.match(actions, /from\("notification_event_types"\)\.select\("key"\)/);
  assert.match(actions, /profile_id: profile\.id/);
  assert.match(actions, /onConflict: "profile_id,event_key"/);
  assert.match(actions, /data\.length !== parsed\.value\.length/);
  const section = read("src/components/admin/settings/NotificationsSection.tsx");
  assert.match(section, /data-testid="delivery-not-enabled"/);
  assert.match(section, /Notifications aren’t switched on yet/);
  assert.match(section, /disabled=\{pending \|\| !dirty\}/);
  const page = read("src/app/(admin)/settings/page.tsx");
  assert.doesNotMatch(page, /"use client"/);
  assert.match(page, /hasNotifications \? await getNotificationPreferences\(\) : null/);
});

test("no temporary preview route or authentication bypass is left behind", () => {
  assert.equal(existsSync(join(ROOT, "src/app/preview-5d")), false);
  for (const { path, text } of SRC) assert.doesNotMatch(text, /preview-5d|PREVIEW BYPASS/, path);
  const proxy = read("src/lib/supabase/proxy.ts");
  assert.match(proxy, /if \(!user && !isLoginRoute && !isPublicAuthRoute\) \{/);
  assert.match(proxy, /const PUBLIC_AUTH_ROUTES = new Set\(\["\/auth\/confirm", "\/auth\/callback", "\/auth\/error"\]\);/);
});

// ---------------------------------------------------------------------------------------------------
// Phase 5D refinements: claim first, Viewer lists, dashboard terminology, ownership freshness
// ---------------------------------------------------------------------------------------------------

test("claim first: every module opens an eligible unassigned record read-only behind Assign to me", () => {
  const rec = { id: ME, role: "recruiter" };
  for (const mod of OWNED_MODULE_KEYS) {
    for (const liveVacancy of [false, true]) {
      const free = resolveRecordAccess(rec, mod, { ownerId: null, liveVacancy });
      assert.equal(free.state, "claimable", mod);
      assert.equal(free.canEdit, false, `${mod}: no Save before the claim`);
      assert.equal(free.canClaim, true, mod);
      assert.equal(free.notes, "full", `${mod}: legitimate note access is preserved`);
      assert.equal(free.canAddNote, true, mod);
      assert.match(free.explanation, /Assign it to yourself to make changes\./);
    }
    // Administrators keep their editing and assignment on unassigned records.
    for (const role of ["super_admin", "admin_manager"]) {
      const admin = resolveRecordAccess({ id: ME, role }, mod, { ownerId: null });
      assert.ok(admin.canEdit && admin.canReassign && !admin.canClaim, `${role} ${mod}`);
    }
  }
  // The rule is the interface's, not the database's: nothing about it lives in a server action.
  for (const f of ["candidates", "applications", "enquiries", "staff-requests", "jobs"]) {
    assert.doesNotMatch(code(`src/lib/${f}/actions.ts`), /claimable|canClaim|claim.?first/i, f);
  }
});

test("claim first: the banner leads every record and the sidebar no longer duplicates the claim button", () => {
  for (const view of [
    "candidates/detail/CandidateDetailView.tsx",
    "applications/detail/ApplicationDetailView.tsx",
    "staff-requests/detail/StaffRequestDetailView.tsx",
    "enquiries/detail/EnquiryDetailView.tsx",
    "jobs/editor/JobEditor.tsx",
  ]) {
    assert.match(read(`src/components/admin/${view}`), /<ClaimBanner module="[a-z-]+" recordId=\{[a-zA-Z.!]+\} access=\{access!?\} \/>/, view);
  }
  const field = code("src/components/admin/detail/OwnershipField.tsx");
  assert.doesNotMatch(field, /Assign to me<|run\("claim"\)/);
});

test("ownership freshness: detail views re-read the record on focus and after any refused change", () => {
  const hook = code("src/components/admin/detail/useRecordFreshness.ts");
  assert.match(hook, /addEventListener\("visibilitychange"/);
  assert.match(hook, /addEventListener\("focus"/);
  assert.match(hook, /router\.refresh\(\)/);
  assert.match(hook, /MIN_INTERVAL_MS/);
  for (const view of [
    "candidates/detail/CandidateDetailView.tsx",
    "applications/detail/ApplicationDetailView.tsx",
    "staff-requests/detail/StaffRequestDetailView.tsx",
    "enquiries/detail/EnquiryDetailView.tsx",
  ]) {
    const v = code(`src/components/admin/${view}`);
    assert.match(v, /useRecordFreshness\(\)/, view);
    // Save failure and note failure both re-read.
    assert.equal((v.match(/refreshAfterFailure\(\)/g) ?? []).length, 2, view);
  }
  assert.match(code("src/components/admin/jobs/editor/JobEditor.tsx"), /if \(mode === "edit"\) refreshAfterFailure\(\);/);
  // Documents are never served from page state: each View / Download is re-authorized by the server.
  assert.match(read("src/components/admin/detail/DocumentsSection.tsx"), /\/api\/documents\/\$\{encodeURIComponent\(documentId\)\}/);
});

test("Viewer lists: assignment-only owner filter over the rows already loaded", () => {
  assert.equal(defaultOwnerFilter("named"), ALL_OWNERS);
  assert.equal(defaultOwnerFilter("assignment"), ALL_RECORDS);
  assert.deepEqual(ownerFilterOptions("assignment", [{ name: "Synthetic Person" }]).map((o) => o.value), [
    "All records",
    "Assigned",
    "Unassigned",
  ]);
  assert.deepEqual(ownerFilterOptions("named", [{ name: "Synthetic Person" }]).map((o) => o.value), [
    "All owners",
    "Synthetic Person",
    "Unassigned",
  ]);
  const rows = ["Assigned", null, "Assigned"];
  const pick = (mode, filter) => rows.filter((owner) => matchesOwnerFilter(mode, filter, owner)).length;
  assert.equal(pick("assignment", "All records"), 3);
  assert.equal(pick("assignment", "Assigned"), 2);
  assert.equal(pick("assignment", "Unassigned"), 1);
  assert.equal(pick("named", "All owners"), 3);
  assert.equal(pick("named", "Unassigned"), 1);
  assert.equal(matchesOwnerFilter("named", "Synthetic Person", "Synthetic Person"), true);
  assert.equal(matchesOwnerFilter("named", "Synthetic Person", "Someone Else"), false);
  for (const page of ["jobs", "candidates", "applications", "staff-requests", "enquiries"]) {
    const src = code(`src/app/(admin)/${page}/page.tsx`);
    assert.match(src, /ownerOptionsFor\(profile\.role\)/, page);
    assert.doesNotMatch(src, /getAssignableOwnerOptions/, page);
  }
});

test("Viewer lists: no row links, arrows, action menus, hover or pointer where there is no detail page", () => {
  assert.equal(canOpenRecordDetail("viewer"), false);
  assert.equal(canOpenRecordDetail(null), false);
  assert.equal(canOpenRecordDetail("recruiter"), true);
  assert.equal(canOpenRecordDetail("admin_manager"), true);
  for (const table of [
    "candidates/CandidatesTable.tsx",
    "applications/ApplicationsTable.tsx",
    "staff-requests/StaffRequestsTable.tsx",
    "enquiries/EnquiriesTable.tsx",
  ]) {
    const src = code(`src/components/admin/${table}`);
    assert.match(src, /const linkRows = canOpenRecordDetail\(role\);/, table);
    assert.match(src, /onClick=\{linkRows \? /, table);
    assert.match(src, /className=\{linkRows \? "group cursor-pointer" : undefined\}/, table);
    assert.match(src, /interactive=\{linkRows\}/, table);
    assert.match(src, /enabled=\{linkRows\}/, table);
    assert.match(src, /\{linkRows \? \(\s*<TableCell[^>]*>\s*<ChevronRight/, table);
    assert.doesNotMatch(src, /<Link\b/, table);
  }
  const jobs = code("src/components/admin/jobs/JobsTable.tsx");
  assert.match(jobs, /interactive=\{showActions\}/);
  assert.match(jobs, /\{showActions \? \(\s*<TableHeaderCell/);
  const link = code("src/components/admin/RecordLink.tsx");
  assert.match(link, /if \(!enabled\) return <div className=\{className\}>\{children\}<\/div>;/);
  // The server still refuses the detail routes themselves.
  for (const page of ["candidates/[id]", "applications/[id]", "staff-requests/[id]", "enquiries/[id]", "jobs/[id]/edit"]) {
    assert.match(read(`src/app/(admin)/${page}/page.tsx`), /<RestrictedDetail/, page);
  }
});

test("dashboard work panel: personal, unassigned and organisation-wide counts are labelled apart", () => {
  const panel = code("src/components/admin/dashboard/WorkPanel.tsx");
  for (const heading of ["Assigned to you", "Unassigned", "All open"]) assert.match(panel, new RegExp(`>\\s*${heading}\\s*<`));
  assert.match(panel, /organisation-wide/);
  assert.match(panel, /\{row\.scope\}/);
  const queries = code("src/lib/dashboard/queries.ts");
  assert.match(queries, /candidates have no closed status/);
  assert.match(queries, /total: results\[index \* 3 \+ 2\]\.count \?\? 0/);
  assert.doesNotMatch(queries, /Math\.random|createAdminClient/);
});

test("Viewer lists: page descriptions are read-only for Viewers and unchanged for operational staff", () => {
  const pages = {
    "jobs/JobsPageClient.tsx": "Manage vacancies, ownership and recruitment activity.",
    "candidates/CandidatesPageClient.tsx": "Manage registered candidates, availability and recruiter ownership.",
    "applications/ApplicationsPageClient.tsx": "Review and progress candidate applications across active vacancies.",
    "staff-requests/StaffRequestsPageClient.tsx": "Manage employer staffing requirements, ownership and fulfilment.",
    "enquiries/EnquiriesPageClient.tsx": "Review and manage inbound enquiries across Complex Recruitment.",
  };
  for (const [file, staffCopy] of Object.entries(pages)) {
    const source = read(`src/components/admin/${file}`);
    const escaped = staffCopy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Operational staff keep their description; everyone else (a Viewer) gets the read-only one.
    assert.match(source, new RegExp(`isOperationalRole\\(role\\)\\s*\\?\\s*"${escaped}"\\s*:[^"]*"A read-only view of [^"]+"`), file);
    assert.doesNotMatch(source.split(staffCopy)[1].split("</p>")[0], /\b(Manage|manage|progress)\b/, file);
  }
});
