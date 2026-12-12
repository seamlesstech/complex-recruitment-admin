// Training enquiry amendment: General Training category (enum) + structured `details` on enquiries.
// Real SQL on the LOCAL throwaway PostgreSQL (tests/db/_harness.mjs), synthetic data only.
//
//   DB_TEST=1 DB_TEST_DB=cx_5c_t        production-equivalent database (through Phase 5C) + the two training migrations (default)
//   DB_TEST=1 DB_TEST_DB=cx_5c_t_m1234  production order of the coordinated release: training migrations, THEN M1 to M4
//   DB_TEST=1 DB_TEST_DB=cx_5c_m1234_t  the other order: M1 to M4, THEN the training migrations (a fresh sorted build)
//   DB_TEST=1 DB_TEST_DB=cx_5c          WITHOUT the migrations: the cases that need them are skipped, the rest still hold
//
// What it proves: both categories store; the category and the structured answers can never disagree; historical
// rows (no details) stay valid and unchanged; the public cannot read or write; staff can read but never edit
// `details`; a Viewer sees nothing of it; and, on the full Phase 5 schema, the activity and notification writers
// carry no answers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { t, ID, P, as, run, adminScript, must, denied, list, HOST, PORT, DB } from "./_harness.mjs";

const q = (p, sql) => list(must(run(p, sql)));
const MARK = "SYNTHETIC-TRAINING-MARKER";
const has = (sql) => list(must(run(P.SA, sql))) === "t";
const migrated = has("select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'enquiries' and column_name = 'details');");
const phase5 = has("select exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'activity_events') and exists (select 1 from pg_proc where proname = 'record_events');");
const tm = (name, fn) => t(name, async () => { if (!migrated) return; await fn(); });

const cpcDetails = (extra = "") => `'{"schema":"training_enquiry","version":1,"trainingType":"cpc","applicantType":"individual","additionalInformation":"${MARK}","qualifications":{"licenceCategories":["C","CE"],"dqc":true,"digitalTachographCard":false,"hgvLicenceDuration":"3_to_6_years"${extra}}}'::jsonb`;
const generalDetails = `'{"schema":"training_enquiry","version":1,"trainingType":"general","applicantType":"employer","participants":12,"trainingRequirements":"${MARK}"}'::jsonb`;
const insert = (type, details, id = "000000000f01") =>
  `insert into enquiries (id, contact_name, email, type, subject, message, source, status, details) values ('${ID(id)}', 'Synthetic Person', 'synthetic@test.invalid', '${type}', 'Synthetic subject', '${MARK} message', 'Website', 'new', ${details});`;

t("the enquiry_type enum keeps its existing values in order and gains general_training at the end", async () => {
  const labels = q(P.SA, "select string_agg(enumlabel, ',' order by enumsortorder) from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'enquiry_type';");
  const base = "employer,candidate,general,partnership,cpc_training";
  if (migrated) assert.equal(labels, `${base},general_training`);
  else assert.equal(labels, base);
});

tm("the Website's key can store a CPC Training and a General Training enquiry, each with its structured answers", () => {
  const r = must(run(P.service, `${as(P.service)}\n${insert("cpc_training", cpcDetails(), "000000000f01")}\n${insert("general_training", generalDetails, "000000000f02")}
select type::text || '|' || (details ->> 'trainingType') || '|' || reference from enquiries where id in ('${ID("000000000f01")}', '${ID("000000000f02")}') order by type::text;`));
  const rows = r.rows.slice(-2);
  assert.match(rows[0], /^cpc_training\|cpc\|ENQ-/);
  assert.match(rows[1], /^general_training\|general\|ENQ-/);
});

tm("the answers round-trip exactly, including 'No' (false) as a real answer", () => {
  const v = q(P.service, `${as(P.service)}\n${insert("cpc_training", cpcDetails(), "000000000f01")}
select (details #>> '{qualifications,digitalTachographCard}') || '|' || (details #>> '{qualifications,dqc}') || '|' || (details #> '{qualifications,licenceCategories}')::text from enquiries where id = '${ID("000000000f01")}';`);
  assert.equal(v, 'false|true|["C", "CE"]');
});

tm("the category can never disagree with the training type, whatever writes the row", () => {
  const bad = [
    ["cpc_training", generalDetails],
    ["general_training", cpcDetails()],
    ["general", cpcDetails()],
    ["employer", generalDetails],
  ];
  for (const [type, details] of bad) {
    const r = run(P.service, `${as(P.service)}\n${insert(type, details)}`);
    assert.equal(r.code, "23514", `${type} with mismatched details must be refused: ${r.code} ${r.message}`);
  }
});

tm("malformed details are refused: wrong schema or version, not an object, bad applicant, oversized", () => {
  const variants = [
    `'{"schema":"other","version":1,"trainingType":"cpc","applicantType":"individual"}'::jsonb`,
    `'{"schema":"training_enquiry","version":2,"trainingType":"cpc","applicantType":"individual"}'::jsonb`,
    `'{"schema":"training_enquiry","version":1,"trainingType":"cpc","applicantType":"driver"}'::jsonb`,
    `'{"schema":"training_enquiry","version":1,"trainingType":"cpc"}'::jsonb`,
    `'{"version":1,"trainingType":"cpc","applicantType":"individual"}'::jsonb`,
    `'{"schema":"training_enquiry","trainingType":"cpc","applicantType":"individual"}'::jsonb`,
    `'{"schema":"training_enquiry","version":1,"applicantType":"individual"}'::jsonb`,
    `'{}'::jsonb`,
    `'[1,2,3]'::jsonb`,
    `'"text"'::jsonb`,
    `jsonb_build_object('schema','training_enquiry','version',1,'trainingType','cpc','applicantType','individual','pad',repeat('x', 9000))`,
  ];
  for (const details of variants) {
    const r = run(P.service, `${as(P.service)}\n${insert("cpc_training", details)}`);
    assert.equal(r.code, "23514", `${details.slice(0, 70)} must be refused: ${r.code} ${r.message}`);
  }
});

tm("historical and non-training enquiries are valid without details, for every category", () => {
  for (const type of ["employer", "candidate", "general", "partnership", "cpc_training", "general_training"]) {
    must(run(P.service, `${as(P.service)}\n${insert(type, "null")}`));
  }
});

tm("existing enquiry rows are untouched by the migrations", () => {
  assert.equal(q(P.SA, "select count(*) from enquiries where details is not null;"), "0", "no existing row gained details");
  // Compare with the SAME database before the migrations (cx_5c), when it exists: identical rows, ignoring the new column.
  const fingerprint = (db) => {
    const r = spawnSync("psql", ["-X", "-q", "-A", "-t", "-h", HOST, "-p", PORT, "-U", "supabase_admin", "-d", db, "-c",
      "select count(*) || '|' || coalesce(md5(string_agg((to_jsonb(e) - 'details')::text, ',' order by id::text)), '') from enquiries e;"], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const before = fingerprint("cx_5c");
  if (before === null || DB === "cx_5c") return;
  if (DB !== "cx_5c_t") return; // the M1-M4 databases have their own fixtures
  assert.equal(fingerprint(DB), before, "every pre-existing enquiry row is byte-for-byte unchanged");
});

tm("the public (anon) cannot read, write or change enquiries or their details", () => {
  denied(run(P.anon, "select details from enquiries limit 1;"));
  denied(run(P.anon, "select id from enquiries limit 1;"));
  denied(run(P.anon, `${insert("cpc_training", cpcDetails())}`));
  denied(run(P.anon, `update enquiries set details = null;`));
});

tm("staff can read the answers but cannot edit them; status and owner updates still work", () => {
  const seed = `${as(P.service)}\n${insert("cpc_training", cpcDetails(), "000000000f01")}\n`;
  for (const who of [P.SA, P.AM, P.REC1]) {
    const got = q(who, `${seed}${as(who)}\nselect details ->> 'trainingType' from enquiries where id = '${ID("000000000f01")}';`);
    assert.equal(got, "cpc", "staff read details");
    denied(run(who, `${seed}${as(who)}\nupdate enquiries set details = null where id = '${ID("000000000f01")}';`), "details is not an editable column");
  }
  const ok = q(P.SA, `${seed}${as(P.SA)}\nwith u as (update enquiries set status = 'in_review' where id = '${ID("000000000f01")}' returning 1) select count(*) from u;`);
  assert.equal(ok, "1");
});

tm("a Viewer sees nothing of an enquiry: not the table, not the details, and the Viewer view has no details column", () => {
  const seed = `${as(P.service)}\n${insert("general_training", generalDetails, "000000000f02")}\n${as(P.VIEW)}\n`;
  // The table grant exists, but row-level security gives a Viewer no rows at all.
  assert.equal(q(P.VIEW, `${seed}select count(*) from enquiries;`), "0");
  assert.equal(q(P.VIEW, `${seed}select count(details) from enquiries;`), "0");
  const dump = q(P.VIEW, `${seed}select coalesce(jsonb_agg(to_jsonb(v))::text, '') from viewer_enquiries v;`);
  assert.ok(!dump.includes(MARK), "no training answer reaches a Viewer");
  assert.ok(!dump.includes("details"), "the Viewer projection has no details column");
  assert.equal(q(P.SA, "select count(*) from information_schema.columns where table_name = 'viewer_enquiries' and column_name = 'details';"), "0");
});

tm("the column is not editable by the staff roles at the privilege level", () => {
  assert.equal(q(P.SA, "select has_column_privilege('authenticated', 'public.enquiries', 'details', 'UPDATE');"), "f");
  assert.equal(q(P.SA, "select has_column_privilege('anon', 'public.enquiries', 'details', 'SELECT');"), "f");
  assert.equal(q(P.SA, "select has_column_privilege('anon', 'public.enquiries', 'details', 'INSERT');"), "f");
  assert.equal(q(P.SA, "select has_column_privilege('service_role', 'public.enquiries', 'details', 'INSERT');"), "t");
});

tm("the migrations are idempotent: re-running them changes nothing and fails nothing", () => {
  const r = adminScript(`alter type enquiry_type add value if not exists 'general_training'; alter table public.enquiries add column if not exists details jsonb;`);
  assert.ok(r.ok, r.stderr);
});

tm("Phase 5 only: activity, audit and notifications for a training enquiry carry no answers", () => {
  if (!phase5) return;
  const out = q(P.service, `${as(P.service)}\n${insert("general_training", generalDetails, "000000000f02")}
select coalesce((select string_agg(to_jsonb(a)::text, ' ') from activity_events a where entity_id = '${ID("000000000f02")}'), '') || ' ' ||
       coalesce((select string_agg(to_jsonb(n)::text, ' ') from notifications n where entity_id = '${ID("000000000f02")}'), '') || ' ' ||
       coalesce((select string_agg(to_jsonb(u)::text, ' ') from audit_events u where entity_id = '${ID("000000000f02")}'), '');`);
  assert.ok(!out.includes(MARK), "no submitted text in activity, notifications or audit");
  assert.ok(!out.includes("synthetic@test.invalid"), "no contact details either");
  // The check is only meaningful if the lifecycle really recorded the enquiry: an activity row must exist for it.
  const rows = q(P.service, `${as(P.service)}\n${insert("general_training", generalDetails, "000000000f02")}\nselect count(*) from activity_events where entity_id = '${ID("000000000f02")}';`);
  assert.ok(Number(rows) >= 1, "a General Training enquiry takes part in the same activity lifecycle as any other enquiry");
});

tm("Phase 5 only: a General Training enquiry counts in staff workload and moves with an ownership transfer like any other enquiry", () => {
  if (!has("select exists (select 1 from pg_proc where proname = 'ownership_transfer_execute');")) return;
  const E = ID("000000000f03"), OP = ID("000000000f0a");
  const seed = `${as(P.service)}\n${insert("general_training", generalDetails, "000000000f03")}\nupdate enquiries set owner_id = '${P.REC1.uid}' where id = '${E}';\n${as(P.SA)}\n`;
  const total = (uid) => `select coalesce((select total_count from staff_workload_summary('${uid}') where module = 'enquiries'), 0);`;
  assert.equal(q(P.SA, `${seed}${total(P.REC1.uid)}`), String(Number(q(P.SA, total(P.REC1.uid))) + 1), "it is counted in the owner's workload");
  const label = q(P.SA, `${seed}select coalesce(string_agg(label || '|' || status, ';'), '') from staff_workload_records('${P.REC1.uid}', 'all', 'enquiries', 100, 0) where id = '${E}';`);
  // The database returns the raw category; the application maps it to "General Training" (tests/phase5e-app.test.mjs).
  assert.equal(label, "general_training|new", "it is listed in the staff profile workload");
  const scope = `'{"kind":"records","items":[{"module":"enquiries","id":"${E}"}],"cascade":true}'::jsonb`;
  const moved = q(P.SA, `${seed}select (public.ownership_transfer_preview('${P.REC1.uid}', '${P.REC2.uid}', ${scope}) ->> 'fingerprint') as fp \\gset
select public.ownership_transfer_execute('${OP}'::uuid, '${P.REC1.uid}', '${P.REC2.uid}', ${scope}, :'fp', false);
select right(owner_id::text, 2) from enquiries where id = '${E}';`);
  assert.equal(moved, "a4", "the transfer moved the General Training enquiry to the new owner");
});
