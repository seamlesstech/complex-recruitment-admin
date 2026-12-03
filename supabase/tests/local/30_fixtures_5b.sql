-- LOCAL TEST HARNESS ONLY: extra SYNTHETIC fixtures for the Phase 5B document-access scenarios.
-- Layered on top of 20_fixtures.sql (run as supabase_admin). Fixed ids.
--
-- Base data (20_fixtures.sql):  c01 owner Rec1 (docs d00 old/superseded, d01 current)  a01 Rec1 -> d01
--                               c02 owner Rec2 (doc d02)                                a02 Rec2 -> d02
--                               c03 unassigned (no documents)
-- Added here:
--   a03  c01 / job b02, assigned to Rec2, linked to the HISTORICAL version d00   (spec example: two
--        recruiters, one candidate, different CV versions through different applications)
--   d03  a document of the UNASSIGNED candidate c03
--   d04  a NEWER CV of c02 (d02 superseded by it), reached via a04 = c02 / job b02, UNASSIGNED
--   c05  candidate owned by the DISABLED account, with document d05
--   c06  candidate owned by the INVITED account, with document d06
--   c07  ARCHIVED candidate owned by Rec1, with document d07 (archived records grant nothing)
--   a05  c03 / job b03, assigned to Rec1 but with NO document link
--   d08  an OLDER CV of the unassigned candidate c03 (superseded by d03)
--   a06  c03 / job b01, UNASSIGNED application on an UNASSIGNED candidate, linked to d03 only
\set ON_ERROR_STOP on

insert into candidates (id, full_name, email, phone, owner_id, archived_at) values
  ('00000000-0000-4000-8000-000000000c05', 'Test Candidate Five',  'cand.five@test.invalid',  '0000 000005', '00000000-0000-4000-8000-0000000000a7', null),
  ('00000000-0000-4000-8000-000000000c06', 'Test Candidate Six',   'cand.six@test.invalid',   '0000 000006', '00000000-0000-4000-8000-0000000000a6', null),
  ('00000000-0000-4000-8000-000000000c07', 'Test Candidate Seven', 'cand.seven@test.invalid', '0000 000007', '00000000-0000-4000-8000-0000000000a3', now());

insert into applications (id, candidate_id, job_id, owner_id, status) values
  ('00000000-0000-4000-8000-000000000a03', '00000000-0000-4000-8000-000000000c01', '00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-0000000000a4', 'new'),
  ('00000000-0000-4000-8000-000000000a04', '00000000-0000-4000-8000-000000000c02', '00000000-0000-4000-8000-000000000b02', null,                                   'new'),
  ('00000000-0000-4000-8000-000000000a05', '00000000-0000-4000-8000-000000000c03', '00000000-0000-4000-8000-000000000b03', '00000000-0000-4000-8000-0000000000a3', 'new'),
  ('00000000-0000-4000-8000-000000000a06', '00000000-0000-4000-8000-000000000c03', '00000000-0000-4000-8000-000000000b01', null,                                   'new');

insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
select d.id, d.cand, (select id from document_types where name = 'CV'), d.fname, 'application/pdf', 1000, 'candidates/' || d.cand || '/' || d.id, true
from (values
  ('00000000-0000-4000-8000-000000000d03'::uuid, '00000000-0000-4000-8000-000000000c03'::uuid, 'cv-three.pdf'),
  ('00000000-0000-4000-8000-000000000d05'::uuid, '00000000-0000-4000-8000-000000000c05'::uuid, 'cv-five.pdf'),
  ('00000000-0000-4000-8000-000000000d06'::uuid, '00000000-0000-4000-8000-000000000c06'::uuid, 'cv-six.pdf'),
  ('00000000-0000-4000-8000-000000000d07'::uuid, '00000000-0000-4000-8000-000000000c07'::uuid, 'cv-seven.pdf')
) as d(id, cand, fname);

-- d08 is an older CV of c03 (d03 supersedes it).
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
values ('00000000-0000-4000-8000-000000000d08', '00000000-0000-4000-8000-000000000c03', (select id from document_types where name = 'CV'),
        'cv-three-old.pdf', 'application/pdf', 1000, 'candidates/00000000-0000-4000-8000-000000000c03/00000000-0000-4000-8000-000000000d08', false);
update candidate_documents set superseded_by_id = '00000000-0000-4000-8000-000000000d03' where id = '00000000-0000-4000-8000-000000000d08';

-- d04 is the newer CV of c02: insert as current after retiring d02 (the pipeline's own order).
update candidate_documents set is_current = false where id = '00000000-0000-4000-8000-000000000d02';
insert into candidate_documents (id, candidate_id, document_type_id, original_filename, mime_type, size_bytes, object_path, is_current)
values ('00000000-0000-4000-8000-000000000d04', '00000000-0000-4000-8000-000000000c02', (select id from document_types where name = 'CV'),
        'cv-two-v2.pdf', 'application/pdf', 1000, 'candidates/00000000-0000-4000-8000-000000000c02/00000000-0000-4000-8000-000000000d04', true);
update candidate_documents set superseded_by_id = '00000000-0000-4000-8000-000000000d04' where id = '00000000-0000-4000-8000-000000000d02';

insert into storage.objects (bucket_id, name)
select 'candidate-documents', object_path from candidate_documents
where id in ('00000000-0000-4000-8000-000000000d03', '00000000-0000-4000-8000-000000000d04', '00000000-0000-4000-8000-000000000d05',
             '00000000-0000-4000-8000-000000000d06', '00000000-0000-4000-8000-000000000d07', '00000000-0000-4000-8000-000000000d08');

insert into application_documents (application_id, candidate_document_id) values
  ('00000000-0000-4000-8000-000000000a03', '00000000-0000-4000-8000-000000000d00'),
  ('00000000-0000-4000-8000-000000000a04', '00000000-0000-4000-8000-000000000d04'),
  ('00000000-0000-4000-8000-000000000a06', '00000000-0000-4000-8000-000000000d03');
