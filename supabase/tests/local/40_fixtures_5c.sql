-- LOCAL TEST HARNESS ONLY: entirely synthetic data (.invalid emails, fake names). No production data.
-- Phase 5C fixtures, layered on 20_fixtures.sql + 30_fixtures_5b.sql. Run as supabase_admin (superuser,
-- auth.uid() is null, so the session-only guards do not fire, exactly like a trusted server workflow).
--
-- Ids: b0N jobs, e0N enquiries, f0N staff requests, 1aN employer contacts, e2 = second employer. Owners: a3 = Recruiter One, a4 = Recruiter Two.
\set ON_ERROR_STOP on

insert into employers (id, name, location, created_by) values
  ('00000000-0000-4000-8000-0000000000e2', 'Second Test Employer Ltd', 'Testburgh', '00000000-0000-4000-8000-0000000000a2');

insert into employer_contacts (id, employer_id, name, email, phone, job_title, is_primary) values
  ('00000000-0000-4000-8000-0000000001a1', '00000000-0000-4000-8000-0000000000e1', 'Test Contact Person', 'contact.one@test.invalid', '0000 111111', 'Synthetic Manager', true),
  ('00000000-0000-4000-8000-0000000001a2', '00000000-0000-4000-8000-0000000000e2', 'Other Contact Person', 'contact.two@test.invalid', '0000 222222', 'Synthetic Director', false);

-- Jobs: b01 (open, unassigned), b02 (open, Rec1), b03 (draft, Rec2) exist already.
insert into jobs (id, title, employer_id, status, publish_on_website, owner_id, created_by) values
  ('00000000-0000-4000-8000-000000000b04', 'Test Unassigned Draft',  '00000000-0000-4000-8000-0000000000e1', 'draft',  false, null,                                   '00000000-0000-4000-8000-0000000000a3'),
  ('00000000-0000-4000-8000-000000000b05', 'Test Rec1 Draft',        '00000000-0000-4000-8000-0000000000e1', 'draft',  false, '00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000a3'),
  ('00000000-0000-4000-8000-000000000b06', 'Test Rec1 Closed',       '00000000-0000-4000-8000-0000000000e1', 'closed', false, '00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000a3'),
  ('00000000-0000-4000-8000-000000000b07', 'Test Unassigned Closed', '00000000-0000-4000-8000-0000000000e1', 'closed', false, null,                                   '00000000-0000-4000-8000-0000000000a1');

-- Enquiries: e01 (unassigned, Website), e02 (CPC, Rec1) exist already.
insert into enquiries (id, contact_name, email, phone, type, subject, message, owner_id, source, status, converted_candidate_id) values
  ('00000000-0000-4000-8000-000000000e03', 'Third Contact',    'third@test.invalid',  '0000 333333', 'general',  'Synthetic subject', 'Private synthetic message', '00000000-0000-4000-8000-0000000000a4', 'Website', 'new',       null),
  ('00000000-0000-4000-8000-000000000e04', 'Converted Person', 'conv@test.invalid',   '0000 444444', 'candidate', 'Synthetic subject', 'Converted synthetic message', '00000000-0000-4000-8000-0000000000a3', 'Website', 'converted', '00000000-0000-4000-8000-000000000c01');

-- Staff requests: f01 (unassigned) exists already.
insert into staff_requests (id, employer_id, employer_contact_id, requirement_title, quantity_required, quantity_filled, owner_id, status, source) values
  ('00000000-0000-4000-8000-000000000f02', '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000001a1', 'Test need owned by Rec1', 4, 1, '00000000-0000-4000-8000-0000000000a3', 'assigned', 'Website'),
  ('00000000-0000-4000-8000-000000000f03', '00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000001a2', 'Test need owned by Rec2', 2, 0, '00000000-0000-4000-8000-0000000000a4', 'new',      'Website');

-- Notes on every parent, by different authors (a1 Super Admin, a2 Manager, a3 Rec1, a4 Rec2).
insert into candidate_notes (id, candidate_id, author_id, body) values
  ('00000000-0000-4000-8000-0000000002a1', '00000000-0000-4000-8000-000000000c01', '00000000-0000-4000-8000-0000000000a4', 'Note by Recruiter Two on candidate one'),
  ('00000000-0000-4000-8000-0000000002a2', '00000000-0000-4000-8000-000000000c03', '00000000-0000-4000-8000-0000000000a2', 'Note by Manager on unassigned candidate'),
  ('00000000-0000-4000-8000-0000000002a3', '00000000-0000-4000-8000-000000000c01', '00000000-0000-4000-8000-0000000000a3', 'Note by Rec1 on their own candidate one');
insert into application_notes (id, application_id, author_id, body) values
  ('00000000-0000-4000-8000-0000000002b1', '00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-0000000000a3', 'Note by Rec1 on application a01'),
  ('00000000-0000-4000-8000-0000000002b2', '00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-0000000000a4', 'Note by Rec2 on application a02');
insert into job_notes (id, job_id, author_id, body) values
  ('00000000-0000-4000-8000-0000000002c1', '00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-0000000000a3', 'Note by Rec1 on job b02'),
  ('00000000-0000-4000-8000-0000000002c2', '00000000-0000-4000-8000-000000000b01', '00000000-0000-4000-8000-0000000000a2', 'Note by Manager on unassigned job');
insert into enquiry_notes (id, enquiry_id, author_id, body) values
  ('00000000-0000-4000-8000-0000000002d1', '00000000-0000-4000-8000-000000000e02', '00000000-0000-4000-8000-0000000000a3', 'Note by Rec1 on enquiry e02'),
  ('00000000-0000-4000-8000-0000000002d2', '00000000-0000-4000-8000-000000000e03', '00000000-0000-4000-8000-0000000000a4', 'Note by Rec2 on enquiry e03');
insert into staff_request_notes (id, staff_request_id, author_id, body) values
  ('00000000-0000-4000-8000-0000000002e1', '00000000-0000-4000-8000-000000000f02', '00000000-0000-4000-8000-0000000000a3', 'Note by Rec1 on staff request f02'),
  ('00000000-0000-4000-8000-0000000002e2', '00000000-0000-4000-8000-000000000f01', '00000000-0000-4000-8000-0000000000a2', 'Note by Manager on staff request f01');

-- Activity about every kind of entity, plus an event about a profile (administrator-only).
insert into activity_events (actor_profile_id, verb, entity_type, entity_id, detail) values
  ('00000000-0000-4000-8000-0000000000a3', 'noted',    'candidate',     '00000000-0000-4000-8000-000000000c01', 'Synthetic detail about Test Candidate One'),
  ('00000000-0000-4000-8000-0000000000a3', 'assigned', 'application',   '00000000-0000-4000-8000-000000000a01', 'Synthetic detail about an application'),
  ('00000000-0000-4000-8000-0000000000a3', 'replied',  'enquiry',       '00000000-0000-4000-8000-000000000e02', 'Synthetic detail about an enquiry'),
  ('00000000-0000-4000-8000-0000000000a3', 'updated',  'staff_request', '00000000-0000-4000-8000-000000000f02', 'Synthetic detail about a staff request'),
  ('00000000-0000-4000-8000-0000000000a1', 'role_set', 'profile',       '00000000-0000-4000-8000-0000000000a3', 'Synthetic security detail');

insert into notifications (recipient_id, type, title) values
  ('00000000-0000-4000-8000-0000000000a5', 'new_application', 'Synthetic notification for the Viewer'),
  ('00000000-0000-4000-8000-0000000000a7', 'new_application', 'Synthetic notification for a Disabled user');
insert into notification_preferences (profile_id, event_key, in_app, email) values
  ('00000000-0000-4000-8000-0000000000a5', 'new_enquiry', false, false);
