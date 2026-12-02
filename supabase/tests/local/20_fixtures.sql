-- LOCAL TEST HARNESS ONLY: entirely synthetic data (.invalid emails, fake names). No production data.
-- Run as supabase_admin (superuser). Fixed ids so the regression tests can refer to them.
\set ON_ERROR_STOP on

-- Team: one account per role/status. handle_new_user() creates each profile as viewer/invited;
-- the trusted (auth.uid() is null) context then sets the role and status, as an operator would.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', 'super.admin@test.invalid', '{"display_name":"Test Super Admin"}'),
  ('00000000-0000-4000-8000-0000000000a2', 'manager@test.invalid',     '{"display_name":"Test Manager"}'),
  ('00000000-0000-4000-8000-0000000000a3', 'recruiter.one@test.invalid','{"display_name":"Test Recruiter One"}'),
  ('00000000-0000-4000-8000-0000000000a4', 'recruiter.two@test.invalid','{"display_name":"Test Recruiter Two"}'),
  ('00000000-0000-4000-8000-0000000000a5', 'viewer@test.invalid',      '{"display_name":"Test Viewer"}'),
  ('00000000-0000-4000-8000-0000000000a6', 'invited@test.invalid',     '{"display_name":"Test Invited"}'),
  ('00000000-0000-4000-8000-0000000000a7', 'disabled@test.invalid',    '{"display_name":"Test Disabled"}');
update profiles set role = 'super_admin',   status = 'active',   joined_at = now() where id = '00000000-0000-4000-8000-0000000000a1';
update profiles set role = 'admin_manager', status = 'active',   joined_at = now() where id = '00000000-0000-4000-8000-0000000000a2';
update profiles set role = 'recruiter',     status = 'active',   joined_at = now() where id = '00000000-0000-4000-8000-0000000000a3';
update profiles set role = 'recruiter',     status = 'active',   joined_at = now() where id = '00000000-0000-4000-8000-0000000000a4';
update profiles set role = 'viewer',        status = 'active',   joined_at = now() where id = '00000000-0000-4000-8000-0000000000a5';
update profiles set role = 'recruiter',     status = 'invited'                         where id = '00000000-0000-4000-8000-0000000000a6';
update profiles set role = 'recruiter',     status = 'disabled', joined_at = now()     where id = '00000000-0000-4000-8000-0000000000a7';

insert into employers (id, name, location) values ('00000000-0000-4000-8000-0000000000e1', 'Test Employer Ltd', 'Testville');

insert into jobs (id, title, employer_id, status, publish_on_website, owner_id, created_by) values
  ('00000000-0000-4000-8000-000000000b01', 'Test Forklift Driver',  '00000000-0000-4000-8000-0000000000e1', 'open',  true,  null,                                   '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-000000000b02', 'Test Warehouse Picker', '00000000-0000-4000-8000-0000000000e1', 'open',  true,  '00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-000000000b03', 'Test Draft Role',       '00000000-0000-4000-8000-0000000000e1', 'draft', false, '00000000-0000-4000-8000-0000000000a4', '00000000-0000-4000-8000-0000000000a1');

insert into candidates (id, full_name, email, phone, owner_id) values
  ('00000000-0000-4000-8000-000000000c01', 'Test Candidate One',   'cand.one@test.invalid',   '0000 000001', '00000000-0000-4000-8000-0000000000a3'),
  ('00000000-0000-4000-8000-000000000c02', 'Test Candidate Two',   'cand.two@test.invalid',   '0000 000002', '00000000-0000-4000-8000-0000000000a4'),
  ('00000000-0000-4000-8000-000000000c03', 'Test Candidate Three', 'cand.three@test.invalid', '0000 000003', null);

insert into applications (id, candidate_id, job_id, owner_id, status) values
  ('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-000000000c01', '00000000-0000-4000-8000-000000000b01', '00000000-0000-4000-8000-0000000000a3', 'new'),
  ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-000000000c02', '00000000-0000-4000-8000-000000000b01', '00000000-0000-4000-8000-0000000000a4', 'reviewing');

-- Candidate One has a superseded CV (D0) and a current CV (D1); Candidate Two has one (D2).
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
select d.id, d.cand, (select id from document_types where name = 'CV'), d.fname, 'application/pdf', 1000, 'candidates/' || d.cand || '/' || d.id, d.cur
from (values
  ('00000000-0000-4000-8000-000000000d00'::uuid, '00000000-0000-4000-8000-000000000c01'::uuid, 'cv-one-old.pdf', false),
  ('00000000-0000-4000-8000-000000000d02'::uuid, '00000000-0000-4000-8000-000000000c02'::uuid, 'cv-two.pdf',     true)
) as d(id, cand, fname, cur);
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
values ('00000000-0000-4000-8000-000000000d01', '00000000-0000-4000-8000-000000000c01', (select id from document_types where name = 'CV'),
        'cv-one.pdf', 'application/pdf', 1000, 'candidates/00000000-0000-4000-8000-000000000c01/00000000-0000-4000-8000-000000000d01', true);
update candidate_documents set superseded_by_id = '00000000-0000-4000-8000-000000000d01' where id = '00000000-0000-4000-8000-000000000d00';

insert into storage.objects (bucket_id, name) values
  ('candidate-documents', 'candidates/00000000-0000-4000-8000-000000000c01/00000000-0000-4000-8000-000000000d00'),
  ('candidate-documents', 'candidates/00000000-0000-4000-8000-000000000c01/00000000-0000-4000-8000-000000000d01'),
  ('candidate-documents', 'candidates/00000000-0000-4000-8000-000000000c02/00000000-0000-4000-8000-000000000d02');

insert into application_documents (application_id, candidate_document_id) values
  ('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-000000000d01'),
  ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-000000000d02');

insert into candidate_notes (candidate_id, author_id, body) values
  ('00000000-0000-4000-8000-000000000c01', '00000000-0000-4000-8000-0000000000a3', 'Synthetic internal note');

insert into enquiries (id, contact_name, email, type, message, owner_id, source) values
  ('00000000-0000-4000-8000-000000000e01', 'Test Contact', 'enq@test.invalid', 'employer',     'Synthetic enquiry', null, 'Website'),
  ('00000000-0000-4000-8000-000000000e02', 'Test Trainee', 'cpc@test.invalid', 'cpc_training', 'Synthetic CPC enquiry', '00000000-0000-4000-8000-0000000000a3', 'Website');

insert into staff_requests (id, employer_id, requirement_title, quantity_required) values
  ('00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000e1', 'Test staffing need', 5);

insert into notifications (recipient_id, type, title) values
  ('00000000-0000-4000-8000-0000000000a3', 'new_application', 'Synthetic notification');
insert into notification_preferences (profile_id, event_key, in_app, email) values
  ('00000000-0000-4000-8000-0000000000a3', 'new_enquiry', false, false);

insert into audit_events (actor_profile_id, action, entity_type, entity_id) values
  ('00000000-0000-4000-8000-0000000000a1', 'test.seed', 'job', '00000000-0000-4000-8000-000000000b01');
insert into activity_events (actor_profile_id, verb, entity_type, entity_id) values
  ('00000000-0000-4000-8000-0000000000a1', 'seeded', 'job', '00000000-0000-4000-8000-000000000b01');
