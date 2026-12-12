import test from "node:test";
import assert from "node:assert/strict";
import { parseTrainingDetails, LICENCE_CATEGORY_LABELS, HGV_DURATION_LABELS } from "../src/lib/enquiries/training-details.ts";
import { enquiryTypeFromDb, enquiryTypes } from "../src/lib/enquiries/enums.ts";

// Training enquiries keep their answers in enquiries.details. The parser must never trust that JSON, must never
// invent an answer, and must treat "No" (false) as a real answer distinct from "not answered" (null).

const cpc = (q = {}) => ({
  schema: "training_enquiry", version: 1, trainingType: "cpc", applicantType: "individual",
  qualifications: { licenceCategories: ["C", "CE"], dqc: false, digitalTachographCard: true, hgvLicenceDuration: "3_to_6_years", ...q },
});

test("an individual CPC enquiry yields its qualification answers, with No kept as No", () => {
  const d = parseTrainingDetails(cpc());
  assert.equal(d.trainingType, "cpc");
  assert.equal(d.applicantType, "individual");
  assert.deepEqual(d.qualifications.licenceCategories, [LICENCE_CATEGORY_LABELS.C, LICENCE_CATEGORY_LABELS.CE]);
  assert.equal(d.qualifications.dqc, false);
  assert.equal(d.qualifications.digitalTachographCard, true);
  assert.equal(d.qualifications.hgvLicenceDuration, HGV_DURATION_LABELS["3_to_6_years"]);
});

test("a missing answer is null (not answered), never an invented No", () => {
  const d = parseTrainingDetails(cpc({ dqc: undefined, digitalTachographCard: "yes", hgvLicenceDuration: undefined }));
  assert.equal(d.qualifications.dqc, null);
  assert.equal(d.qualifications.digitalTachographCard, null, "a non-boolean is not an answer");
  assert.equal(d.qualifications.hgvLicenceDuration, null);
});

test("no structured answers: null, so Admin says 'not provided' for historical enquiries", () => {
  for (const raw of [null, undefined, {}, [], "text", 5, { schema: "other" }, { schema: "training_enquiry", trainingType: "cpc" }, { schema: "training_enquiry", trainingType: "x", applicantType: "individual" }]) {
    assert.equal(parseTrainingDetails(raw), null);
  }
});

test("qualification answers are shown only for an individual CPC enquiry, wherever they appear", () => {
  const employer = parseTrainingDetails({ ...cpc(), applicantType: "employer", participants: 12 });
  assert.equal(employer.qualifications, null);
  assert.equal(employer.participants, 12);
  const general = parseTrainingDetails({ ...cpc(), trainingType: "general", trainingRequirements: "Forklift refresher" });
  assert.equal(general.qualifications, null, "stale CPC answers never surface on General Training");
  assert.equal(general.trainingRequirements, "Forklift refresher");
});

test("unknown licence codes and durations are kept as plain received text, truncated", () => {
  const d = parseTrainingDetails(cpc({ licenceCategories: ["C", "Z9", "x".repeat(100)], hgvLicenceDuration: "mystery" }));
  assert.equal(d.qualifications.licenceCategories[1], "Z9");
  assert.equal(d.qualifications.licenceCategories[2].length, 40);
  assert.equal(d.qualifications.hgvLicenceDuration, "mystery");
});

test("junk in free-text and numeric fields is dropped or bounded, never thrown on", () => {
  const d = parseTrainingDetails({ ...cpc(), applicantType: "employer", participants: "12", courseFormat: 7, preferredTiming: "  next month ", additionalInformation: "y".repeat(5000) });
  assert.equal(d.participants, null, "a numeric string is not a count");
  assert.equal(d.courseFormat, null);
  assert.equal(d.preferredTiming, "next month");
  assert.equal(d.additionalInformation.length, 2000);
});

test("General Training is a separate category from CPC Training, in the filter and the labels", () => {
  assert.equal(enquiryTypeFromDb.cpc_training, "CPC Training");
  assert.equal(enquiryTypeFromDb.general_training, "General Training");
  assert.ok(enquiryTypes.includes("CPC Training") && enquiryTypes.includes("General Training"));
  assert.equal(new Set(enquiryTypes).size, enquiryTypes.length);
  // Existing categories are unchanged.
  for (const [db, ui] of [["employer", "Employer"], ["candidate", "Candidate"], ["general", "General"], ["partnership", "Partnership"]]) assert.equal(enquiryTypeFromDb[db], ui);
});

// ---- Static guards: the two training migrations -------------------------------------------------------------------
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const T1 = "supabase/migrations/20261212120000_enquiry_type_general_training.sql";
const T2 = "supabase/migrations/20261212120100_enquiry_training_details.sql";
const sqlOf = (p) => readFileSync(join(ROOT, p), "utf8").replace(/^\s*--.*$/gm, "");

test("the enum value is added alone, in its own migration, and nothing in that migration uses it", () => {
  const s = sqlOf(T1);
  assert.match(s, /alter type enquiry_type add value if not exists 'general_training'/i);
  assert.doesNotMatch(s.replace(/alter type enquiry_type add value if not exists 'general_training'/i, ""), /general_training/i, "the new value is never used in the transaction that adds it");
  assert.doesNotMatch(s, /\b(create|drop|delete|update|insert|grant|revoke|truncate)\b/i);
});

test("the details migration is additive and self-verifying: one nullable column, one check, no grant, no policy, no data change", () => {
  const s = sqlOf(T2);
  assert.match(s, /add column if not exists details jsonb;/i);
  assert.match(s, /enquiries_details_shape/);
  assert.match(s, /do \$verify\$/);
  assert.doesNotMatch(s, /\bgrant\b|create\s+policy|alter\s+policy|disable\s+row|\bdrop\s+(table|column)\b|\b(insert\s+into|update\s+public|delete\s+from|truncate)\b/i);
  assert.doesNotMatch(s, /\bconcurrently\b|\bvacuum\b|\bcommit\s*;|\brollback\s*;/i, "no transaction control: the CLI runs each file in one transaction");
});

test("the training migrations sort after every Phase 5 migration, so neither order of release can break the other", () => {
  const files = readdirSync(join(ROOT, "supabase/migrations")).sort();
  const i = (name) => files.indexOf(name);
  assert.ok(i(T1.split("/").pop()) > i("20261211120000_activity_audit_and_notifications.sql"));
  assert.ok(i(T2.split("/").pop()) > i(T1.split("/").pop()));
});
