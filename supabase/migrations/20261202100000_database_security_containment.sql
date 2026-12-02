-- Phase 5A: database security containment and immediate integrity corrections.
--
-- Forward-only and purely RESTRICTIVE: it removes access that was never intended,
-- re-grants exactly the minimum each legitimate flow needs, and adds integrity
-- guards. It changes no row of data, creates no table, and does not touch any
-- RLS policy except to DROP the staff write policies on candidate documents (their
-- write privileges are removed below, so the policies had nothing left to guard).
-- Previously applied migrations are not modified.
--
-- Findings addressed (Phase 4 audit):
--   F-1  effective_notification_preferences readable by anonymous callers (RLS bypass)
--   F-3  anon/authenticated hold ALL privileges on every public table/view/sequence,
--        and default privileges auto-grant them on every new object
--   F-2  any Recruiter can overwrite CV files in Storage, rewrite document records,
--        and link any document to any application
--
-- Who still needs what (verified against both application repositories):
--   anon           public Website reads public_jobs and nothing else. Every other
--                  Website write (applications, CV upload, enquiries, staff requests,
--                  CPC training, rate limiting, orphan cleanup) uses the service-role
--                  key, which this migration does not touch.
--   authenticated  the Admin app, always under the caller's own session and RLS.
--   service_role / postgres / supabase_* provider roles: unchanged.
--
-- Everything runs in one transaction, and a self-check at the end aborts (and so
-- rolls back) the whole migration if the resulting privileges are not exactly those
-- intended.

-- ---------------------------------------------------------------------------
-- 1. F-1: effective_notification_preferences
-- ---------------------------------------------------------------------------
-- The view ran with its OWNER's privileges (no security_invoker), so it bypassed
-- RLS on profiles/notification_preferences, and anon held SELECT: anyone with the
-- public anon key could list every staff profile id with its preferences.
--
-- Now: it evaluates as the CALLER (security_invoker, so profiles'/preferences' RLS
-- applies: a non-active caller sees nothing), it returns only the caller's own
-- rows, and only `authenticated` may select from it. Column list is unchanged.
create or replace view effective_notification_preferences
with (security_invoker = true) as
select
  p.id as profile_id,
  t.key as event_key,
  coalesce(pref.in_app, t.default_in_app) as in_app,
  coalesce(pref.email, t.default_email) as email
from profiles p
cross join notification_event_types t
left join notification_preferences pref
  on pref.profile_id = p.id and pref.event_key = t.key
where p.id = auth.uid();

comment on view effective_notification_preferences is
  'Caller''s own effective notification preferences. security_invoker: RLS applies. authenticated only; never anon.';

-- public_jobs is deliberately NOT changed in behaviour: it is the one explicitly
-- allow-listed anonymous projection (owner-privileged on purpose, see
-- 20260922120313_public_jobs_view.sql). Only its non-SELECT privileges are removed
-- in section 2.

-- ---------------------------------------------------------------------------
-- 2. F-3: table, view and sequence grants for anon / authenticated
-- ---------------------------------------------------------------------------
-- Supabase's default privileges had granted ALL (incl. DELETE, TRUNCATE, TRIGGER,
-- REFERENCES) to anon and authenticated on every public object, silently
-- overriding the narrow grants the earlier migrations asked for. RLS was the only
-- barrier. Reset to nothing, then grant the exact minimum below.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- anon: the public vacancy listing, and nothing else.
grant select on public_jobs to anon;

-- authenticated: read-only reference data and the caller's own preferences view.
grant select on sectors, document_types, notification_event_types to authenticated;
grant select on public_jobs to authenticated;
grant select on effective_notification_preferences to authenticated;

-- authenticated: profiles are read by every active user; self/admin update is
-- governed by RLS plus the protect_profiles_privileged_fields trigger. (Narrowing
-- WHICH columns may be updated is a later phase.)
grant select, update on profiles to authenticated;

-- authenticated: operational tables. INSERT/UPDATE exactly as the existing RLS
-- policies already allow; no DELETE anywhere (there is no delete policy, and
-- nothing in the app deletes).
grant select, insert, update on
  employers, employer_contacts,
  candidates, staff_requests, jobs, applications, enquiries,
  candidate_notes, application_notes, staff_request_notes, enquiry_notes, job_notes
to authenticated;

-- authenticated: candidate documents are READ-ONLY for staff sessions (F-2). The
-- public CV pipeline writes them through service-role SECURITY DEFINER functions.
grant select on candidate_documents, application_documents to authenticated;

-- authenticated: audit and activity are append-only logs written by trusted
-- server code only. Clients can read what RLS lets them see, never modify it.
grant select on audit_events, activity_events to authenticated;

-- authenticated: notifications. Read own; the only writable column is read_at.
grant select on notifications to authenticated;
grant update (read_at) on notifications to authenticated;

-- authenticated: own notification preferences (RLS limits rows to the caller's).
grant select, insert, update, delete on notification_preferences to authenticated;

-- intake_rate_limit_buckets: no client privilege at all (unchanged, service-role only).

-- Sequences: set_reference() runs as the inserting role and calls nextval().
-- Identity-column sequences (audit/activity) need no client privilege.
grant usage on sequence
  candidates_reference_seq,
  staff_requests_reference_seq,
  jobs_reference_seq,
  applications_reference_seq,
  enquiries_reference_seq
to authenticated;

-- ---------------------------------------------------------------------------
-- 3. F-3: default privileges, so new objects do not silently re-open this
-- ---------------------------------------------------------------------------
-- Objects created by `postgres` (this migration role, the SQL editor, the CLI)
-- in public no longer auto-grant anything to anon/authenticated. service_role and
-- postgres keep theirs. Any future table that Admin needs must be granted
-- explicitly in its own migration, next to its RLS policies.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
-- PostgreSQL grants EXECUTE on new functions to PUBLIC unless told otherwise.
alter default privileges for role postgres revoke execute on functions from public;
-- (Defaults belonging to supabase_admin are managed by the platform and cannot be
-- altered from here; nothing in this project creates objects as supabase_admin.)

-- ---------------------------------------------------------------------------
-- 4. F-3: function execution privileges
-- ---------------------------------------------------------------------------
-- RLS helpers: policies evaluate them AS THE CALLER, so `authenticated` must keep
-- EXECUTE. anon has no policies on any table and never needs them.
revoke execute on function
  current_profile_id(), current_profile_role(), is_active_profile(), is_admin_tier()
from public, anon;
grant execute on function
  current_profile_id(), current_profile_role(), is_active_profile(), is_admin_tier()
to authenticated;

-- Trigger functions are invoked by the trigger machinery, which does not check the
-- firing role's EXECUTE privilege. They were never meant to be callable by clients.
revoke execute on function
  handle_new_user(), protect_profile_privileged_fields(), set_reference(), set_updated_at()
from public, anon, authenticated;

-- convert_enquiry is not called by any application code. It stays available to
-- service_role/postgres; a future Admin feature must grant it deliberately.
revoke execute on function convert_enquiry(uuid, uuid, uuid) from public, anon, authenticated;

-- The five public-intake / maintenance functions are already service_role only.
-- (Extension-owned functions from pg_trgm and pgcrypto are deliberately left alone.)

-- ---------------------------------------------------------------------------
-- 5. F-2: candidate documents become immutable to staff sessions
-- ---------------------------------------------------------------------------
-- 5a. Staff can no longer write document metadata or links (the grants are gone
--     above); drop the now-dead write policies so a future grant can never
--     silently reactivate them.
drop policy if exists candidate_documents_insert on candidate_documents;
drop policy if exists candidate_documents_update on candidate_documents;
drop policy if exists application_documents_insert on application_documents;

-- 5b. Storage: staff keep READ (signed URLs). They can no longer upload or
--     overwrite objects in the private candidate-documents bucket. The Website
--     CV pipeline uses the service role, which bypasses these policies, so it is
--     unaffected. Grants on the storage schema are managed by Supabase and are
--     intentionally left as they are; RLS is the control here.
drop policy if exists "candidate documents uploadable by internal staff" on storage.objects;
drop policy if exists "candidate documents updatable by internal staff" on storage.objects;

-- 5c. Defence in depth for the historical record, enforced even for privileged
--     roles by trigger: a document's identity and content columns never change,
--     a superseded version cannot be promoted back to current or re-pointed.
--     The trusted pipeline only inserts, flips is_current, and sets
--     superseded_by_id, all of which remain allowed. ON DELETE SET NULL on
--     superseded_by_id (a cleared value) is also allowed.
create or replace function guard_candidate_document_history()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id is distinct from old.id
     or new.candidate_id is distinct from old.candidate_id
     or new.document_type_id is distinct from old.document_type_id
     or new.original_filename is distinct from old.original_filename
     or new.mime_type is distinct from old.mime_type
     or new.size_bytes is distinct from old.size_bytes
     or new.object_path is distinct from old.object_path
     or new.uploaded_at is distinct from old.uploaded_at
     or new.uploaded_by is distinct from old.uploaded_by
  then
    raise exception 'candidate_document_immutable' using errcode = '42501';
  end if;

  if old.superseded_by_id is not null
     and new.superseded_by_id is not null
     and new.superseded_by_id is distinct from old.superseded_by_id
  then
    raise exception 'candidate_document_supersession_immutable' using errcode = '42501';
  end if;

  if old.superseded_by_id is not null and new.is_current then
    raise exception 'superseded_candidate_document_cannot_be_current' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke execute on function guard_candidate_document_history() from public, anon, authenticated;

create trigger guard_candidate_documents_history
before update on candidate_documents
for each row execute function guard_candidate_document_history();

-- 5d. An application can only ever link a document that belongs to ITS OWN
--     candidate, and a link, once made, never moves (the "exact CV version an
--     application was submitted with" record). Deleting links is untouched: they
--     cascade when an application is discarded.
create or replace function guard_application_document_link()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_application_candidate uuid;
  v_document_candidate uuid;
begin
  if tg_op = 'UPDATE' then
    if new.application_id is distinct from old.application_id
       or new.candidate_document_id is distinct from old.candidate_document_id
    then
      raise exception 'application_document_link_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  select candidate_id into v_application_candidate from applications where id = new.application_id;
  select candidate_id into v_document_candidate from candidate_documents where id = new.candidate_document_id;

  if v_application_candidate is null
     or v_document_candidate is null
     or v_application_candidate <> v_document_candidate
  then
    raise exception 'application_document_candidate_mismatch' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke execute on function guard_application_document_link() from public, anon, authenticated;

create trigger guard_application_documents_link
before insert or update on application_documents
for each row execute function guard_application_document_link();

-- ---------------------------------------------------------------------------
-- 6. Self-check: abort (and roll back everything above) unless the end state is
--    exactly what was intended.
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_bad text;
begin
  -- anon: SELECT on public_jobs, and no other privilege on any public relation.
  select string_agg(c.relname || ':' || p.priv, ', ') into v_bad
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
  where n.nspname = 'public' and c.relkind in ('r','v','m','p')
    and has_table_privilege('anon', c.oid, p.priv)
    and not (c.relname = 'public_jobs' and p.priv = 'SELECT');
  if v_bad is not null then
    raise exception 'containment check failed: anon retains %', v_bad;
  end if;
  if not has_table_privilege('anon', 'public.public_jobs', 'SELECT') then
    raise exception 'containment check failed: anon lost public_jobs SELECT (public vacancies would break)';
  end if;

  -- authenticated: never TRUNCATE / REFERENCES / TRIGGER; DELETE only on own preferences.
  select string_agg(c.relname || ':' || p.priv, ', ') into v_bad
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join unnest(array['DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
  where n.nspname = 'public' and c.relkind in ('r','v','m','p')
    and has_table_privilege('authenticated', c.oid, p.priv)
    and not (c.relname = 'notification_preferences' and p.priv = 'DELETE');
  if v_bad is not null then
    raise exception 'containment check failed: authenticated retains %', v_bad;
  end if;

  -- authenticated: audit / activity / documents are never writable.
  select string_agg(c.relname || ':' || p.priv, ', ') into v_bad
  from pg_class c
  cross join unnest(array['INSERT','UPDATE']) as p(priv)
  where c.oid in (
    'public.audit_events'::regclass, 'public.activity_events'::regclass,
    'public.candidate_documents'::regclass, 'public.application_documents'::regclass,
    'public.effective_notification_preferences'::regclass, 'public.public_jobs'::regclass
  )
  and has_table_privilege('authenticated', c.oid, p.priv);
  if v_bad is not null then
    raise exception 'containment check failed: authenticated can write %', v_bad;
  end if;

  -- notifications: only read_at is updatable.
  if has_column_privilege('authenticated', 'public.notifications', 'title', 'UPDATE')
     or has_column_privilege('authenticated', 'public.notifications', 'recipient_id', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.notifications', 'read_at', 'UPDATE')
  then
    raise exception 'containment check failed: notifications column privileges are wrong';
  end if;

  -- the preferences view is invoker-evaluated and not anonymous.
  if not exists (
    select 1 from pg_class
    where oid = 'public.effective_notification_preferences'::regclass
      and 'security_invoker=true' = any (coalesce(reloptions, '{}'))
  ) then
    raise exception 'containment check failed: effective_notification_preferences is not security_invoker';
  end if;

  -- functions: anon executes nothing of ours; clients cannot call trigger functions.
  select string_agg(p.proname, ', ') into v_bad
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and has_function_privilege('anon', p.oid, 'EXECUTE');
  if v_bad is not null then
    raise exception 'containment check failed: anon can execute %', v_bad;
  end if;

  select string_agg(p.proname, ', ') into v_bad
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('handle_new_user','protect_profile_privileged_fields','set_reference','set_updated_at',
                      'convert_enquiry','guard_candidate_document_history','guard_application_document_link')
    and has_function_privilege('authenticated', p.oid, 'EXECUTE');
  if v_bad is not null then
    raise exception 'containment check failed: authenticated can execute %', v_bad;
  end if;

  -- RLS must still be able to evaluate its helpers as the caller.
  if not has_function_privilege('authenticated', 'public.is_admin_tier()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.current_profile_role()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.current_profile_id()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.is_active_profile()', 'EXECUTE')
  then
    raise exception 'containment check failed: RLS helper functions are not executable by authenticated';
  end if;

  -- the trusted pipeline keeps its service-role access.
  if not has_function_privilege('service_role', 'public.submit_public_application(text,text,text,text,text,text,text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.attach_public_application_cv(uuid,uuid,text,text,bigint)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.discard_public_application(uuid,boolean)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.check_public_intake_rate_limit(text,integer,integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.find_orphan_candidate_documents(integer)', 'EXECUTE')
  then
    raise exception 'containment check failed: service_role lost a public-intake function';
  end if;

  -- the staff write policies on the candidate-documents bucket are gone; read stays.
  if exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname in ('candidate documents uploadable by internal staff',
                         'candidate documents updatable by internal staff')
  ) or not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'candidate documents readable by internal staff'
  ) then
    raise exception 'containment check failed: storage.objects policies are not as intended';
  end if;

  -- the bucket stays private.
  if exists (select 1 from storage.buckets where id = 'candidate-documents' and public) then
    raise exception 'containment check failed: candidate-documents bucket is public';
  end if;
end;
$verify$;
