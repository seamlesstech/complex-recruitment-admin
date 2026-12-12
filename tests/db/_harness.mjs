// Shared helpers for the Phase 5B database suites (not itself a test file: the glob is *.test.mjs).
// Runs REAL SQL against a LOCAL throwaway PostgreSQL, switching role/JWT claims as PostgREST does.
// Refuses non-local hosts. Models privileges, RLS, triggers and functions; NOT GoTrue/PostgREST/Storage.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";

export const HOST = process.env.DB_TEST_HOST ?? "127.0.0.1";
export const PORT = process.env.DB_TEST_PORT ?? "54329";
// The Phase 5C suites run on the 5C database by default; the Phase 5B suites on the 5B one. DB_TEST_DB overrides
// both (e.g. to run the 5B suites on cx_5c, or the 5C suites on cx_5c_pre to see that they detect the change).
const SUITE_5C = /(staff-security|role-ownership|viewer-privacy|ui-contract)\.test\.mjs$/.test(process.argv[1] ?? "");
// The training-enquiry amendment runs on cx_5c_t (production-equivalent database + the two training migrations).
const SUITE_TRAINING = /training-enquiries\.test\.mjs$/.test(process.argv[1] ?? "");
export const DB = process.env.DB_TEST_DB ?? (SUITE_TRAINING ? "cx_5c_t" : SUITE_5C ? "cx_5c" : "cx_5bfx");
export const enabled = process.env.DB_TEST === "1";
if (enabled && !["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  throw new Error(`Refusing to run database tests against non-local host ${HOST}`);
}
export const t = (name, fn) => test(name, { skip: !enabled && "set DB_TEST=1 with a local test database" }, fn);

export const ID = (n) => `00000000-0000-4000-8000-${n}`;
export const P = {
  anon: { role: "anon" },
  service: { role: "service_role" },
  SA: { role: "authenticated", uid: ID("0000000000a1") },
  AM: { role: "authenticated", uid: ID("0000000000a2") },
  REC1: { role: "authenticated", uid: ID("0000000000a3") },
  REC2: { role: "authenticated", uid: ID("0000000000a4") },
  VIEW: { role: "authenticated", uid: ID("0000000000a5") },
  INV: { role: "authenticated", uid: ID("0000000000a6") },
  DIS: { role: "authenticated", uid: ID("0000000000a7") },
};
export const C = Object.fromEntries(["c01", "c02", "c03", "c05", "c06", "c07"].map((k) => [k, ID(`000000000${k}`)]));
export const Dn = (k) => ID(`000000000${k}`);
export const A = Object.fromEntries(["a01", "a02", "a03", "a04", "a05", "a06"].map((k) => [k, ID(`000000000${k}`)]));

/** SQL that switches the session identity, as PostgREST does for each request. */
export const as = (p) => {
  const claims = JSON.stringify(p.uid ? { sub: p.uid, role: p.role } : { role: p.role });
  return `select set_config('role', '${p.role}', true) \\gset\nselect set_config('request.jwt.claims', '${claims}', true) \\gset`;
};

const PSQL = ["-X", "-q", "-A", "-t", "-h", HOST, "-p", PORT, "-U", "supabase_admin", "-d", DB, "-v", "ON_ERROR_STOP=1"];

function parse(out, err) {
  const body = out.includes("@@BEGIN@@") ? out.split("@@BEGIN@@")[1].split("@@END@@")[0] : "";
  const m = /ERROR:\s+([0-9A-Z]{5}):\s*(.*)/.exec(err ?? "");
  return {
    ok: out.includes("@@END@@") && !m,
    code: m?.[1] ?? null,
    message: m?.[2] ?? "",
    rows: body.split("\n").map((s) => s.trim()).filter(Boolean),
    stderr: err ?? "",
  };
}

/** One transaction as `principal`, always rolled back. */
export function run(principal, sql) {
  const script = ["\\set VERBOSITY verbose", "begin;", as(principal), "\\echo @@BEGIN@@", sql, "\\echo @@END@@", "rollback;"].join("\n");
  const r = spawnSync("psql", PSQL, { input: script, encoding: "utf8" });
  return parse(r.stdout ?? "", r.stderr ?? "");
}

/** A raw script as the harness superuser, committed. Used only to set up and remove throwaway rows. */
export function adminScript(sql) {
  const r = spawnSync("psql", PSQL, { input: `\\set VERBOSITY verbose\n\\echo @@BEGIN@@\n${sql}\n\\echo @@END@@\n`, encoding: "utf8" });
  return parse(r.stdout ?? "", r.stderr ?? "");
}

/** A concurrent session. `script` is the body; it should manage its own transaction. */
export function runAsync(script) {
  return new Promise((resolve) => {
    const child = spawn("psql", PSQL, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", () => resolve(parse(out, err)));
    child.stdin.end(`\\set VERBOSITY verbose\n\\echo @@BEGIN@@\n${script}\n\\echo @@END@@\n`);
  });
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const must = (r, sql = "") => { assert.ok(r.ok, `${sql}\n${r.stderr}`); return r; };
export const denied = (r, why = "") => assert.equal(r.code, "42501", `expected permission/RLS denial${why ? ` (${why})` : ""}, got ${r.ok ? "success: " + r.rows.join("|") : r.code + " " + r.message}`);
export const list = (r) => (r.rows[r.rows.length - 1] ?? "");
export const updated = (sql) => `with u as (${sql.replace(/;$/, "")} returning 1) select count(*) from u;`;
export const claim = (table, id, p) => `update ${table} set owner_id = '${p.uid}' where id = '${id}';`;

export const DOCS_SQL = "select coalesce(string_agg(right(id::text, 3), ',' order by right(id::text, 3)), '') from candidate_documents;";
export const OBJECTS_SQL = "select coalesce(string_agg(right(name, 3), ',' order by right(name, 3)), '') from storage.objects where bucket_id = 'candidate-documents';";
export const docs = (p, pre = "") => list(must(run(p, `${pre}\n${DOCS_SQL}`)));
export const objects = (p, pre = "") => list(must(run(p, `${pre}\n${OBJECTS_SQL}`)));

/** Service-role pipeline: a public application for `email`, with a CV, against a fresh open vacancy. */
export const PIPELINE = (email, name, jobId = ID("000000000b10")) => `
${as(P.service)}
insert into jobs (id, title, employer_id, status, publish_on_website, owner_id) values ('${jobId}', 'Synthetic Extra Role', '${ID("0000000000e1")}', 'open', true, null);
select reference as ref1 from jobs where id = '${jobId}' \\gset
select candidate_id as cand, application_id as app from submit_public_application(:'ref1', '${name}', '${email}', '07000000000', 'AB1 2CD', 'hello', 'Website') \\gset
select gen_random_uuid() as newdoc \\gset
insert into storage.objects (bucket_id, name) values ('candidate-documents', 'candidates/' || :'cand' || '/' || :'newdoc');
select candidate_document_id as attached from attach_public_application_cv(:'app', :'newdoc', 'new.pdf', 'application/pdf', 1234) \\gset
`;
