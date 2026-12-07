-- Phase 5C: staff profile security, consistent record ownership, provenance, role permission
-- hardening and Viewer data minimisation.
--
-- Builds on Phase 5A (least privilege, document integrity) and Phase 5B (document access and
-- candidate/application ownership). Nothing from either phase is weakened or duplicated.
-- Forward-only, creates no table, deletes and rewrites no row, modifies no applied migration. The one
-- schema addition is a nullable candidates.created_by (provenance), left NULL for every existing row.
--
--   1. Staff profiles      only display_name and avatar_url are self-editable; nobody edits another
--                          profile through the API; no direct role/status/email/identity/date writes;
--                          the last active Super Admin cannot be removed by any path; staff emails
--                          are not readable by SELECT (see 8).
--   2. Ownership           jobs, staff_requests and enquiries get the same rules candidates and
--                          applications already have: Recruiters create unassigned or self-owned
--                          records, assignees must be an active Super Admin/Manager/Recruiter (any
--                          caller), records are never re-assigned automatically.
--   3. Provenance          creation, ownership, last change and source of intake are different things.
--                          created_by is stamped from the session and immutable; the source of an
--                          internally created record is stamped by the database, not claimed by the
--                          client; reference/id never change; public-intake provenance is untouched.
--   4. Jobs                publishing needs legitimate ownership; status moves are restricted to the
--                          lifecycle the Admin app implements.
--   5. Enquiries / staff requests: intake content is not editable by staff; conversion cannot be
--                          faked through a direct update.
--   6. Employers / contacts: Managers and Super Admins edit and archive; Recruiters read and create
--                          employers only; Viewers read no employer or contact rows.
--   7. Notes               attribution cannot be rewritten; only the author edits a note; only an
--                          administrator soft-deletes or restores. Administrators read all notes; a
--                          Recruiter reads, adds and edits notes only on records they may manage
--                          (assigned to them, or eligible unassigned, including the Phase 5B application
--                          claim rule); seeing a linked CV grants no note access; Viewers read none.
--   8. Viewer              Viewers lose direct access to every operational table (candidates,
--                          applications, enquiries, jobs, staff requests, employers, contacts, notes,
--                          activity) and to colleagues' profiles. They read five narrow, allow-listed
--                          security_barrier views that check the caller is an Active Viewer, expose
--                          ownership only as assigned / unassigned, and carry no names, contact
--                          details, locations, messages, requirement text, pay, notes or documents; plus
--                          their own profile and team_summary() totals. Filtered by the database, not
--                          the UI.
--   9. Activity/audit/notifications: only the Super Admin reads security audit events; activity follows
--                          the access rules of the record it describes, for administrators and
--                          Recruiters only; personal notifications and preferences need an Active profile.
--
-- Service-role connections (the Website, invitations, onboarding) and the SQL editor have no
-- auth.uid(); every session-only rule below is skipped for them, exactly as in Phases 5A/5B. The
-- rules that protect data integrity (eligible assignee, last Super Admin) apply to everyone.

-- ---------------------------------------------------------------------------
-- 0. Provenance column for manually created candidates
-- ---------------------------------------------------------------------------
-- NULL = created by public intake (service role) or before this column existed. It is never
-- backfilled: unknown authorship is not fabricated.
alter table public.candidates
  add column if not exists created_by uuid references public.profiles (id) on delete restrict;

comment on column public.candidates.created_by is
  'Phase 5C. The staff member who created the record through the Admin app (stamped by the database from the session). NULL for public-intake candidates and for rows created before this column existed.';

-- ---------------------------------------------------------------------------
-- 1. Staff profiles
-- ---------------------------------------------------------------------------
-- 1a. Privileges. Writes: display_name and avatar_url only (initials are derived). Reads: every column
--     except email; staff emails are served by team_directory() below, role-aware.
revoke select on public.profiles from authenticated;
grant select (id, display_name, initials, avatar_url, role, status, invited_at, joined_at, created_at, updated_at)
  on public.profiles to authenticated;

revoke update on public.profiles from authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

-- 1b. Policy: an Active user edits their own row, and nobody edits anybody else's through the API.
--     Account administration (invite, activate, role, status) stays a trusted server workflow.
drop policy if exists profiles_update_self_or_admin on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid() and public.is_active_profile())
  with check (id = auth.uid() and public.is_active_profile());

-- 1c. Defence in depth if a grant ever regresses: a session can never change identity, email, role,
--     status, or the invitation/joining/creation dates. (Replaces the Phase 0 guard, which only
--     covered role/status and let a Manager rewrite everything else.)
create or replace function public.protect_profile_privileged_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;  -- trusted server workflow (service role / SQL editor)
  end if;
  if new.id is distinct from old.id
     or new.email is distinct from old.email
     or new.role is distinct from old.role
     or new.status is distinct from old.status
     or new.invited_at is distinct from old.invited_at
     or new.joined_at is distinct from old.joined_at
     or new.created_at is distinct from old.created_at
  then
    raise exception 'profile_field_protected' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- 1d. Presentation fields are validated, initials are derived from the display name (same rule the
--     Admin app uses as a fallback), never typed.
create or replace function public.derive_profile_initials(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when n = 0 then '?'
    when n = 1 then upper(left(parts[1], 2))
    else upper(left(parts[1], 1) || left(parts[n], 1))
  end
  from (
    select coalesce(array_length(p, 1), 0) as n, p as parts
    from (select regexp_split_to_array(nullif(btrim(p_name), ''), '\s+') as p) s
  ) t;
$$;

create or replace function public.guard_profile_presentation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' or new.display_name is distinct from old.display_name then
      if char_length(btrim(new.display_name)) not between 1 and 80
         or new.display_name ~ '[[:cntrl:]]'
      then
        raise exception 'invalid_profile_field' using errcode = '23514';
      end if;
    end if;
    if new.avatar_url is not null
       and (tg_op = 'INSERT' or new.avatar_url is distinct from old.avatar_url)
       and (new.avatar_url !~ '^https://[^[:space:][:cntrl:]]+$' or char_length(new.avatar_url) > 2048)
    then
      raise exception 'invalid_profile_field' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'INSERT' or new.display_name is distinct from old.display_name then
    new.display_name := btrim(new.display_name);
    new.initials := public.derive_profile_initials(new.display_name);
  end if;
  return new;
end;
$$;

create trigger guard_profile_presentation
  before insert or update of display_name, avatar_url on public.profiles
  for each row execute function public.guard_profile_presentation();

-- 1e. The last active Super Admin can never be demoted, disabled or deleted (any caller, including the
--     service role and cascades from Auth). A transaction-scoped advisory lock serialises two
--     concurrent demotions so each sees the other's committed result.
create or replace function public.guard_last_super_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'super_admin' and old.status = 'active'
     and (tg_op = 'DELETE' or new.role is distinct from 'super_admin' or new.status is distinct from 'active')
  then
    perform pg_advisory_xact_lock(hashtext('complex.last_super_admin'));
    if not exists (
      select 1 from public.profiles p
      where p.role = 'super_admin' and p.status = 'active' and p.id <> old.id
    ) then
      raise exception 'last_super_admin_protected' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger guard_last_super_admin
  before update of role, status or delete on public.profiles
  for each row execute function public.guard_last_super_admin();

-- ---------------------------------------------------------------------------
-- 2. Consistent ownership: jobs, staff_requests, enquiries
-- ---------------------------------------------------------------------------
-- Same assignee rule Phase 5B applies to candidates and applications.
create or replace function public.guard_record_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.owner_id is not null
     and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
     and exists (
       select 1 from public.profiles p
       where p.id = new.owner_id
         and not (p.status = 'active' and p.role in ('super_admin', 'admin_manager', 'recruiter'))
     )
  then
    raise exception 'owner_not_eligible' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger guard_jobs_owner before insert or update of owner_id on public.jobs
  for each row execute function public.guard_record_owner();
create trigger guard_staff_requests_owner before insert or update of owner_id on public.staff_requests
  for each row execute function public.guard_record_owner();
create trigger guard_enquiries_owner before insert or update of owner_id on public.enquiries
  for each row execute function public.guard_record_owner();

-- A Recruiter creates unassigned or self-owned records only (the INSERT counterpart of the UPDATE
-- policies, as 5B did for candidates and applications).
alter policy jobs_insert on public.jobs
  with check (
    public.is_admin_tier()
    or (public.current_profile_role() = 'recruiter'
        and (owner_id is null or owner_id = public.current_profile_id()))
  );
alter policy staff_requests_insert on public.staff_requests
  with check (
    public.is_admin_tier()
    or (public.current_profile_role() = 'recruiter'
        and (owner_id is null or owner_id = public.current_profile_id()))
  );
alter policy enquiries_insert on public.enquiries
  with check (
    public.is_admin_tier()
    or (public.current_profile_role() = 'recruiter'
        and (owner_id is null or owner_id = public.current_profile_id()))
  );

-- ---------------------------------------------------------------------------
-- 3. Provenance and immutable identifiers
-- ---------------------------------------------------------------------------
-- created_by comes from the session, never from the payload; it never changes afterwards.
create or replace function public.stamp_created_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.created_by := auth.uid();
    elsif new.created_by is distinct from old.created_by then
      raise exception 'provenance_protected' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger stamp_jobs_created_by before insert or update of created_by on public.jobs
  for each row execute function public.stamp_created_by();
create trigger stamp_employers_created_by before insert or update of created_by on public.employers
  for each row execute function public.stamp_created_by();
create trigger stamp_candidates_created_by before insert or update of created_by on public.candidates
  for each row execute function public.stamp_created_by();

-- The source of intake. A record created through the Admin app is labelled by the database; a session
-- cannot claim "Website" (or anything else), and cannot rewrite the source later. The service role
-- (the Website) keeps full control of its own labels.
create or replace function public.stamp_internal_source()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0], 'Complex Admin (internal)'));
    elsif to_jsonb(new) ->> tg_argv[0] is distinct from to_jsonb(old) ->> tg_argv[0] then
      raise exception 'provenance_protected' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger stamp_candidates_source before insert or update on public.candidates
  for each row execute function public.stamp_internal_source('registration_source');
create trigger stamp_applications_source before insert or update on public.applications
  for each row execute function public.stamp_internal_source('source');
create trigger stamp_enquiries_source before insert or update on public.enquiries
  for each row execute function public.stamp_internal_source('source');
create trigger stamp_staff_requests_source before insert or update on public.staff_requests
  for each row execute function public.stamp_internal_source('source');

-- Public identifiers never change through a session (the Website links to JOB-xxxx references).
create or replace function public.guard_identity_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null
     and (new.id is distinct from old.id or new.reference is distinct from old.reference)
  then
    raise exception 'identifier_protected' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_candidates_identity before update of id, reference on public.candidates
  for each row execute function public.guard_identity_immutable();
create trigger guard_applications_identity before update of id, reference on public.applications
  for each row execute function public.guard_identity_immutable();
create trigger guard_jobs_identity before update of id, reference on public.jobs
  for each row execute function public.guard_identity_immutable();
create trigger guard_staff_requests_identity before update of id, reference on public.staff_requests
  for each row execute function public.guard_identity_immutable();
create trigger guard_enquiries_identity before update of id, reference on public.enquiries
  for each row execute function public.guard_identity_immutable();

-- Archiving is an administrator decision on every shared record (no hard deletion exists).
create or replace function public.guard_archive_admin_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null
     and new.archived_at is distinct from old.archived_at
     and not public.is_admin_tier()
  then
    raise exception 'archive_admin_only' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_candidates_archive before update of archived_at on public.candidates
  for each row execute function public.guard_archive_admin_only();
create trigger guard_applications_archive before update of archived_at on public.applications
  for each row execute function public.guard_archive_admin_only();
create trigger guard_jobs_archive before update of archived_at on public.jobs
  for each row execute function public.guard_archive_admin_only();
create trigger guard_staff_requests_archive before update of archived_at on public.staff_requests
  for each row execute function public.guard_archive_admin_only();
create trigger guard_enquiries_archive before update of archived_at on public.enquiries
  for each row execute function public.guard_archive_admin_only();
create trigger guard_employers_archive before update of archived_at on public.employers
  for each row execute function public.guard_archive_admin_only();
create trigger guard_employer_contacts_archive before update of archived_at on public.employer_contacts
  for each row execute function public.guard_archive_admin_only();

-- ---------------------------------------------------------------------------
-- 4. Jobs: publication needs legitimate ownership; lifecycle transitions
-- ---------------------------------------------------------------------------
-- Lifecycle the Admin app implements: draft -> open (publish), open -> closed, closed -> open
-- (reopen, never re-published on its own). Nothing returns to draft; a draft is not closed.
-- Putting a vacancy live (open + publish_on_website) needs the assignment: an administrator, or the
-- Recruiter the job is assigned to. A Recruiter claims an unassigned vacancy by assigning it to
-- themselves first (the existing claim workflow), then publishes it.
create or replace function public.guard_job_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status = 'closed' then
      raise exception 'invalid_job_status_transition' using errcode = '23514';
    end if;
  elsif new.status is distinct from old.status
        and (old.status, new.status) not in (('draft', 'open'), ('open', 'closed'), ('closed', 'open'))
  then
    raise exception 'invalid_job_status_transition' using errcode = '23514';
  end if;

  if new.status = 'open' and new.publish_on_website
     and not public.is_admin_tier()
     and new.owner_id is distinct from auth.uid()
  then
    raise exception 'job_publish_requires_owner' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_jobs_rules before insert or update on public.jobs
  for each row execute function public.guard_job_rules();

-- ---------------------------------------------------------------------------
-- 5. Enquiries and staff requests
-- ---------------------------------------------------------------------------
-- Staff work the enquiry/request (status, owner, read state; for requests also urgency and the filled
-- count). The intake content (contact, message, type, source, relationships) and the conversion
-- links are not editable through the API.
revoke update on public.enquiries from authenticated;
grant update (owner_id, status, read_at, archived_at) on public.enquiries to authenticated;
revoke update on public.staff_requests from authenticated;
grant update (owner_id, status, urgency, quantity_filled, archived_at) on public.staff_requests to authenticated;

-- A converted enquiry stays converted and a direct update cannot fake a conversion: conversion is a
-- trusted workflow (not built yet; it will be a SECURITY DEFINER function, which the Admin app does not
-- grant to staff today).
create or replace function public.guard_enquiry_conversion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null
     and (
       (new.status = 'converted') is distinct from (old.status = 'converted')
       or new.converted_candidate_id is distinct from old.converted_candidate_id
       or new.converted_staff_request_id is distinct from old.converted_staff_request_id
     )
  then
    raise exception 'enquiry_conversion_protected' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger guard_enquiries_conversion
  before update of status, converted_candidate_id, converted_staff_request_id on public.enquiries
  for each row execute function public.guard_enquiry_conversion();

-- ---------------------------------------------------------------------------
-- 6. Employers and contacts
-- ---------------------------------------------------------------------------
-- Recruiters create employers (the job editor's inline "new client") and read them; Managers and
-- Super Admins edit and archive. Contacts are created and edited by administrators.
revoke update on public.employers from authenticated;
grant update (name, location, archived_at) on public.employers to authenticated;
revoke update on public.employer_contacts from authenticated;
grant update (name, email, phone, job_title, is_primary, archived_at) on public.employer_contacts to authenticated;

alter policy employers_update on public.employers
  using (public.is_admin_tier()) with check (public.is_admin_tier());
alter policy employer_contacts_insert on public.employer_contacts
  with check (public.is_admin_tier());
alter policy employer_contacts_update on public.employer_contacts
  using (public.is_admin_tier()) with check (public.is_admin_tier());
-- Contact details (people's names, emails, phones): administrators and Recruiters only. Viewers read no
-- employer or contact row at all (section 8); employer names reach them only through the Viewer views.
alter policy employer_contacts_select on public.employer_contacts
  using (public.is_admin_tier() or (public.current_profile_role() = 'recruiter' and archived_at is null));

-- ---------------------------------------------------------------------------
-- 7. Internal notes
-- ---------------------------------------------------------------------------
-- Super Admins and Managers read operational notes across the team, add notes to any record, and may
-- soft-delete or restore a note; they never rewrite another author's words or attribution.
-- Recruiters read, add and edit (their own) notes only on records they may legitimately manage: records
-- assigned to them, and unassigned records they are eligible to claim (for an application, the Phase 5B
-- rule: its candidate must be unassigned or theirs). Seeing a CV linked to an application grants no note
-- access. Recruiters cannot delete notes. Viewers, Invited and Disabled accounts have no note access.

-- Whether the calling Recruiter may manage (and therefore read, add notes to) a record. Security definer so
-- the claim-eligibility check can see the candidate's owner; it reveals only a boolean about a record id the
-- caller already supplies, and is false for every other role.
create or replace function public.recruiter_may_manage_record(p_kind text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_profile_role() = 'recruiter', false)
     and case p_kind
       when 'candidate' then exists (
         select 1 from public.candidates r
         where r.id = p_id and r.archived_at is null and (r.owner_id is null or r.owner_id = auth.uid()))
       when 'application' then exists (
         select 1 from public.applications r
         join public.candidates c on c.id = r.candidate_id
         where r.id = p_id and r.archived_at is null
           and (r.owner_id = auth.uid()
                or (r.owner_id is null and (c.owner_id is null or c.owner_id = auth.uid()))))
       when 'job' then exists (
         select 1 from public.jobs r
         where r.id = p_id and r.archived_at is null and (r.owner_id is null or r.owner_id = auth.uid()))
       when 'enquiry' then exists (
         select 1 from public.enquiries r
         where r.id = p_id and r.archived_at is null and (r.owner_id is null or r.owner_id = auth.uid()))
       when 'staff_request' then exists (
         select 1 from public.staff_requests r
         where r.id = p_id and r.archived_at is null and (r.owner_id is null or r.owner_id = auth.uid()))
       else false
     end;
$$;

create or replace function public.guard_note_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parent text := tg_argv[0];
  v_admin boolean;
begin
  if auth.uid() is null then
    return new;  -- trusted server workflow
  end if;
  v_admin := public.is_admin_tier();

  -- Attribution and anchoring never change.
  if new.id is distinct from old.id
     or new.author_id is distinct from old.author_id
     or new.created_at is distinct from old.created_at
     or to_jsonb(new) ->> v_parent is distinct from to_jsonb(old) ->> v_parent
  then
    raise exception 'note_attribution_protected' using errcode = '42501';
  end if;

  -- Only the author rewrites a note; the edit stamp is set here, not supplied.
  if new.body is distinct from old.body then
    if old.author_id is distinct from auth.uid() then
      raise exception 'note_edit_author_only' using errcode = '42501';
    end if;
    new.edited_at := now();
  else
    new.edited_at := old.edited_at;
  end if;

  -- Soft delete and restore are administrator operations; a deletion time is never rewritten.
  if new.deleted_at is distinct from old.deleted_at then
    if not v_admin then
      raise exception 'note_delete_admin_only' using errcode = '42501';
    end if;
    if old.deleted_at is not null and new.deleted_at is not null then
      raise exception 'note_attribution_protected' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

do $notes$
declare
  r record;
begin
  for r in
    select * from (values
      ('candidate_notes',      'candidate',      'candidate_id'),
      ('application_notes',    'application',    'application_id'),
      ('job_notes',            'job',            'job_id'),
      ('enquiry_notes',        'enquiry',        'enquiry_id'),
      ('staff_request_notes',  'staff_request',  'staff_request_id')
    ) as v(note_table, kind, parent_col)
  loop
    execute format($f$
      alter policy %1$I on public.%2$I
        using (
          public.is_admin_tier()
          or (deleted_at is null and public.recruiter_may_manage_record(%3$L, %4$I))
        )$f$, r.note_table || '_select', r.note_table, r.kind, r.parent_col);

    execute format($f$
      alter policy %1$I on public.%2$I
        with check (
          author_id = public.current_profile_id()
          and (public.is_admin_tier() or public.recruiter_may_manage_record(%3$L, %4$I))
        )$f$, r.note_table || '_insert', r.note_table, r.kind, r.parent_col);

    execute format($f$
      alter policy %1$I on public.%2$I
        using (public.is_admin_tier()
               or (author_id = public.current_profile_id() and public.recruiter_may_manage_record(%3$L, %4$I)))
        with check (public.is_admin_tier()
               or (author_id = public.current_profile_id() and public.recruiter_may_manage_record(%3$L, %4$I)))$f$,
      r.note_table || '_update', r.note_table, r.kind, r.parent_col);

    execute format(
      'create trigger guard_%1$s_update before update on public.%1$I for each row execute function public.guard_note_update(%2$L)',
      r.note_table, r.parent_col);
  end loop;
end;
$notes$;

-- ---------------------------------------------------------------------------
-- 8. Viewer data minimisation
-- ---------------------------------------------------------------------------
-- RLS filters rows, not columns, so a Viewer cannot be given a "safe subset" of a table by hiding fields
-- in the UI. Instead a Viewer reads NO operational base table (candidates, applications, enquiries, jobs,
-- staff requests, employers, employer contacts, notes, documents) and no other staff member's profile.
-- They read narrow, allow-listed views that are restricted to the Viewer role and an Active account.
-- Unchanged for administrators and Recruiters.
alter policy candidates_select on public.candidates
  using (public.is_admin_tier() or (public.current_profile_role() = 'recruiter' and archived_at is null));
alter policy applications_select on public.applications
  using (public.is_admin_tier() or (public.current_profile_role() = 'recruiter' and archived_at is null));
alter policy enquiries_select on public.enquiries
  using (public.is_admin_tier() or (public.current_profile_role() = 'recruiter' and archived_at is null));
alter policy jobs_select on public.jobs
  using (public.is_admin_tier() or (public.current_profile_role() = 'recruiter' and archived_at is null));
alter policy staff_requests_select on public.staff_requests
  using (public.is_admin_tier() or (public.current_profile_role() = 'recruiter' and archived_at is null));
alter policy employers_select on public.employers
  using (public.is_admin_tier() or (public.current_profile_role() = 'recruiter' and archived_at is null));
-- A Viewer reads their own profile (account settings, sign-in checks) and nobody else's. Other Active roles
-- keep reading colleagues' non-sensitive columns (names resolve on the records they own).
alter policy profiles_select_active on public.profiles
  using (public.is_active_profile() and (public.current_profile_role() <> 'viewer' or id = auth.uid()));
-- (employer_contacts_select is restricted in section 6; notes in section 7; documents and audit were closed.)

-- The views run as their owner (they must read the tables the Viewer cannot) and filter inside the view:
-- the caller must be an ACTIVE VIEWER (current_profile_role() is NULL for Invited/Disabled), rows must be
-- non-archived, and only the columns listed here are exposed. No name, email, phone, location of a person,
-- message, subject, note, document, requirement text, pay, owner identity or other free text; ownership
-- is exposed only as assigned / unassigned. security_barrier stops caller-supplied functions from seeing
-- rows before the filter. Granted to `authenticated` only; not writable.
create view public.viewer_candidates with (security_barrier = true) as
  select c.id,
         c.reference,
         c.availability,
         c.registered_at,
         c.last_activity_at,
         c.registration_source,
         (c.owner_id is not null) as assigned,
         s.name as sector_name,
         (select count(*) from public.applications a
           where a.candidate_id = c.id and a.archived_at is null)::integer as application_count
  from public.candidates c
  left join public.sectors s on s.id = c.primary_sector_id
  where c.archived_at is null and public.current_profile_role() = 'viewer';

create view public.viewer_applications with (security_barrier = true) as
  select a.id,
         a.reference,
         a.status,
         a.source,
         a.submitted_at,
         (a.owner_id is not null) as assigned,
         j.reference as job_reference,
         j.title as job_title,
         e.name as employer_name,
         s.name as sector_name
  from public.applications a
  join public.jobs j on j.id = a.job_id
  left join public.employers e on e.id = j.employer_id
  left join public.sectors s on s.id = j.sector_id
  where a.archived_at is null and public.current_profile_role() = 'viewer';

create view public.viewer_enquiries with (security_barrier = true) as
  select q.id,
         q.reference,
         q.type,
         q.status,
         q.source,
         q.received_at,
         (q.owner_id is not null) as assigned
  from public.enquiries q
  where q.archived_at is null and public.current_profile_role() = 'viewer';

create view public.viewer_jobs with (security_barrier = true) as
  select j.id,
         j.reference,
         j.title,
         j.status,
         j.publish_on_website,
         j.closing_date,
         j.created_at,
         j.vacancies_count,
         j.workplace_type,
         j.employment_type,
         (j.owner_id is not null) as assigned,
         e.name as employer_name,
         s.name as sector_name,
         (select count(*) from public.applications a
           where a.job_id = j.id and a.archived_at is null)::integer as application_count
  from public.jobs j
  left join public.employers e on e.id = j.employer_id
  left join public.sectors s on s.id = j.sector_id
  where j.archived_at is null and public.current_profile_role() = 'viewer';

create view public.viewer_staff_requests with (security_barrier = true) as
  select r.id,
         r.reference,
         r.status,
         r.urgency,
         r.quantity_required,
         r.quantity_filled,
         r.submitted_at,
         r.needed_by,
         r.employment_type,
         r.work_pattern,
         r.source,
         (r.owner_id is not null) as assigned,
         e.name as employer_name,
         s.name as sector_name
  from public.staff_requests r
  left join public.employers e on e.id = r.employer_id
  left join public.sectors s on s.id = r.sector_id
  where r.archived_at is null and public.current_profile_role() = 'viewer';

revoke all on public.viewer_candidates, public.viewer_applications, public.viewer_enquiries,
  public.viewer_jobs, public.viewer_staff_requests from public, anon, authenticated;
grant select on public.viewer_candidates, public.viewer_applications, public.viewer_enquiries,
  public.viewer_jobs, public.viewer_staff_requests to authenticated;

comment on view public.viewer_candidates is 'Phase 5C. Active Viewers only. No name, email, phone, location, notes, documents or owner identity.';
comment on view public.viewer_applications is 'Phase 5C. Active Viewers only. No candidate link, applicant message, documents or owner identity.';
comment on view public.viewer_enquiries is 'Phase 5C. Active Viewers only. No contact, subject, company text, message or owner identity.';
comment on view public.viewer_jobs is 'Phase 5C. Active Viewers only. Vacancy facts and counts; no description text, pay, staff-request link or owner identity.';
comment on view public.viewer_staff_requests is 'Phase 5C. Active Viewers only. No contact, requirement text, location, pay or owner identity.';

-- The team list. Staff sign-in emails are not readable from profiles by any client; this function returns
-- them to administrators and Recruiters (and to the person themselves). Administrators see every member;
-- Recruiters see Active members plus themselves; a Viewer sees only their own row (team oversight for a
-- Viewer is the aggregate team_summary() below).
create function public.team_directory()
returns table (
  id uuid,
  display_name text,
  email text,
  initials text,
  avatar_url text,
  role public.profile_role,
  status public.profile_status,
  invited_at timestamptz,
  joined_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         p.display_name,
         case when p.id = auth.uid()
                or public.current_profile_role() in ('super_admin', 'admin_manager', 'recruiter')
              then p.email end,
         p.initials,
         p.avatar_url,
         p.role,
         p.status,
         p.invited_at,
         p.joined_at
  from public.profiles p
  where public.is_active_profile()
    and (
      public.is_admin_tier()
      or (public.current_profile_role() = 'recruiter' and (p.status = 'active' or p.id = auth.uid()))
      or p.id = auth.uid()
    )
  order by p.display_name;
$$;

-- Aggregate team oversight: the number of Active members per role. No names, ids or emails.
create function public.team_summary()
returns table (role public.profile_role, active_members integer)
language sql
stable
security definer
set search_path = ''
as $$
  select p.role, count(*)::integer
  from public.profiles p
  where public.is_active_profile() and p.status = 'active'
  group by p.role
  order by p.role;
$$;

revoke all on function public.team_directory() from public, anon, authenticated;
grant execute on function public.team_directory() to authenticated;
revoke all on function public.team_summary() from public, anon, authenticated;
grant execute on function public.team_summary() to authenticated;
comment on function public.team_directory() is
  'Phase 5C. Role-aware team list; staff emails only for administrators, Recruiters and the person themselves; a Viewer sees only themselves.';
comment on function public.team_summary() is 'Phase 5C. Active members per role; no individual information.';

-- ---------------------------------------------------------------------------
-- 9. Activity, audit and notifications
-- ---------------------------------------------------------------------------
-- Security audit events: Super Admin only (Managers no longer read them). No client can write them
-- (no INSERT/UPDATE grant since Phase 5A); real event writers belong to Phase 5F.
alter policy audit_events_select on public.audit_events using (public.current_profile_role() = 'super_admin');

-- Activity follows the access rules of the record it describes, and is closed to Viewers outright: an
-- activity description is free text written by a future event writer (Phase 5F) and could repeat what a
-- Viewer may not see, so Viewers read no activity at all. For Recruiters the record subquery runs under
-- their own row-level security. Events about anything else (profiles, security) are administrator-only.
alter policy activity_events_select on public.activity_events
  using (
    public.is_admin_tier()
    or (
      public.current_profile_role() = 'recruiter'
      and (
        (entity_type = 'job' and exists (select 1 from public.jobs x where x.id = entity_id))
        or (entity_type = 'staff_request' and exists (select 1 from public.staff_requests x where x.id = entity_id))
        or (entity_type = 'candidate' and exists (select 1 from public.candidates x where x.id = entity_id))
        or (entity_type = 'application' and exists (select 1 from public.applications x where x.id = entity_id))
        or (entity_type = 'enquiry' and exists (select 1 from public.enquiries x where x.id = entity_id))
      )
    )
  );

-- Personal notifications and preferences: the owner, and only while Active (a Disabled or Invited account
-- with a still-valid token reads and changes nothing).
alter policy notifications_select on public.notifications
  using (recipient_id = public.current_profile_id() and public.is_active_profile());
alter policy notifications_update_own on public.notifications
  using (recipient_id = public.current_profile_id() and public.is_active_profile())
  with check (recipient_id = public.current_profile_id() and public.is_active_profile());
alter policy notification_preferences_select on public.notification_preferences
  using (profile_id = public.current_profile_id() and public.is_active_profile());
alter policy notification_preferences_insert on public.notification_preferences
  with check (profile_id = public.current_profile_id() and public.is_active_profile());
alter policy notification_preferences_update on public.notification_preferences
  using (profile_id = public.current_profile_id() and public.is_active_profile())
  with check (profile_id = public.current_profile_id() and public.is_active_profile());
alter policy notification_preferences_delete on public.notification_preferences
  using (profile_id = public.current_profile_id() and public.is_active_profile());

create or replace view public.effective_notification_preferences
  with (security_invoker = true) as
  select p.id as profile_id,
         t.key as event_key,
         coalesce(pref.in_app, t.default_in_app) as in_app,
         coalesce(pref.email, t.default_email) as email
  from public.profiles p
  cross join public.notification_event_types t
  left join public.notification_preferences pref on pref.profile_id = p.id and pref.event_key = t.key
  where p.id = auth.uid() and public.is_active_profile();

-- ---------------------------------------------------------------------------
-- 10. Privileges for the new functions
-- ---------------------------------------------------------------------------
revoke all on function public.protect_profile_privileged_fields() from public, anon, authenticated;
revoke all on function public.derive_profile_initials(text) from public, anon, authenticated;
revoke all on function public.guard_profile_presentation() from public, anon, authenticated;
revoke all on function public.guard_last_super_admin() from public, anon, authenticated;
revoke all on function public.guard_record_owner() from public, anon, authenticated;
revoke all on function public.stamp_created_by() from public, anon, authenticated;
revoke all on function public.stamp_internal_source() from public, anon, authenticated;
revoke all on function public.guard_identity_immutable() from public, anon, authenticated;
revoke all on function public.guard_archive_admin_only() from public, anon, authenticated;
revoke all on function public.guard_job_rules() from public, anon, authenticated;
revoke all on function public.guard_enquiry_conversion() from public, anon, authenticated;
revoke all on function public.guard_note_update() from public, anon, authenticated;
-- Used inside the note policies, so the authenticated role must be able to call it; it is false for every
-- role but an Active Recruiter and reveals only a boolean about a record id the caller supplies.
revoke all on function public.recruiter_may_manage_record(text, uuid) from public, anon, authenticated;
grant execute on function public.recruiter_may_manage_record(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Self-check: abort (rolling back everything above) unless the end state is exactly intended.
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_bad text;
  v_cols text[];
  t text;
begin
  -- profiles: only display_name and avatar_url writable, no email read, one self-only UPDATE policy.
  if exists (
    select 1 from pg_attribute a
    where a.attrelid = 'public.profiles'::regclass and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('authenticated', 'public.profiles', a.attname, 'UPDATE')
      and a.attname not in ('display_name', 'avatar_url')
  ) or not has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE')
     or has_column_privilege('authenticated', 'public.profiles', 'email', 'SELECT')
     or has_column_privilege('anon', 'public.profiles', 'id', 'SELECT')
     or not has_column_privilege('authenticated', 'public.profiles', 'role', 'SELECT')
  then
    raise exception 'staff security check failed: profile column privileges are wrong';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'profiles' and cmd = 'UPDATE') <> 1
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles'
                    and policyname = 'profiles_update_self' and qual like '%auth.uid()%' and qual not like '%is_admin_tier%')
  then
    raise exception 'staff security check failed: profile UPDATE policy is wrong';
  end if;

  -- narrowed column writes
  if has_column_privilege('authenticated', 'public.enquiries', 'message', 'UPDATE')
     or has_column_privilege('authenticated', 'public.enquiries', 'converted_candidate_id', 'UPDATE')
     or has_column_privilege('authenticated', 'public.enquiries', 'email', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.enquiries', 'status', 'UPDATE')
     or has_column_privilege('authenticated', 'public.staff_requests', 'employer_id', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.staff_requests', 'urgency', 'UPDATE')
     or has_column_privilege('authenticated', 'public.employers', 'created_by', 'UPDATE')
     or has_column_privilege('authenticated', 'public.employer_contacts', 'employer_id', 'UPDATE')
  then
    raise exception 'staff security check failed: column update privileges are wrong';
  end if;

  -- every trigger present, enabled, on the right table
  select string_agg(x.tgname, ', ') into v_bad
  from (values
    ('guard_last_super_admin', 'profiles'), ('guard_profile_presentation', 'profiles'),
    ('protect_profiles_privileged_fields', 'profiles'),
    ('guard_jobs_owner', 'jobs'), ('guard_staff_requests_owner', 'staff_requests'), ('guard_enquiries_owner', 'enquiries'),
    ('stamp_jobs_created_by', 'jobs'), ('stamp_employers_created_by', 'employers'), ('stamp_candidates_created_by', 'candidates'),
    ('stamp_candidates_source', 'candidates'), ('stamp_applications_source', 'applications'),
    ('stamp_enquiries_source', 'enquiries'), ('stamp_staff_requests_source', 'staff_requests'),
    ('guard_candidates_identity', 'candidates'), ('guard_applications_identity', 'applications'),
    ('guard_jobs_identity', 'jobs'), ('guard_staff_requests_identity', 'staff_requests'), ('guard_enquiries_identity', 'enquiries'),
    ('guard_candidates_archive', 'candidates'), ('guard_applications_archive', 'applications'), ('guard_jobs_archive', 'jobs'),
    ('guard_staff_requests_archive', 'staff_requests'), ('guard_enquiries_archive', 'enquiries'),
    ('guard_employers_archive', 'employers'), ('guard_employer_contacts_archive', 'employer_contacts'),
    ('guard_jobs_rules', 'jobs'), ('guard_enquiries_conversion', 'enquiries'),
    ('guard_candidate_notes_update', 'candidate_notes'), ('guard_application_notes_update', 'application_notes'),
    ('guard_job_notes_update', 'job_notes'), ('guard_enquiry_notes_update', 'enquiry_notes'),
    ('guard_staff_request_notes_update', 'staff_request_notes'),
    -- Phase 5A/5B triggers are still there
    ('guard_candidate_documents_history', 'candidate_documents'), ('guard_application_documents_link', 'application_documents'),
    ('guard_candidates_ownership_identity', 'candidates'), ('guard_applications_ownership_identity', 'applications')
  ) x(tgname, tbl)
  where not exists (
    select 1 from pg_trigger g
    where g.tgname = x.tgname and not g.tgisinternal and g.tgenabled = 'O' and g.tgrelid = ('public.' || x.tbl)::regclass
  );
  if v_bad is not null then
    raise exception 'staff security check failed: trigger missing or disabled: %', v_bad;
  end if;

  -- functions: no client role can execute a trigger or helper function; team_directory is authenticated only.
  if exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('protect_profile_privileged_fields', 'derive_profile_initials', 'guard_profile_presentation',
                        'guard_last_super_admin', 'guard_record_owner', 'stamp_created_by', 'stamp_internal_source',
                        'guard_identity_immutable', 'guard_archive_admin_only', 'guard_job_rules',
                        'guard_enquiry_conversion', 'guard_note_update')
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  ) then
    raise exception 'staff security check failed: a client role can execute a trigger or helper function';
  end if;
  for t in select unnest(array['public.team_directory()', 'public.team_summary()', 'public.recruiter_may_manage_record(text,uuid)'])
  loop
    if not has_function_privilege('authenticated', t, 'EXECUTE')
       or has_function_privilege('anon', t, 'EXECUTE')
       or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  where p.oid = t::regprocedure and a.grantee = 0)
    then
      raise exception 'staff security check failed: % privileges are wrong', t;
    end if;
  end loop;
  -- security-definer functions keep an empty search_path
  if exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('guard_last_super_admin', 'guard_record_owner', 'guard_profile_presentation', 'team_directory',
                        'team_summary', 'recruiter_may_manage_record')
      and not (p.prosecdef and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""'))
  ) then
    raise exception 'staff security check failed: a security-definer function lacks an empty search_path';
  end if;

  -- Viewer views: exactly the allow-listed columns (no personal data can be added by accident).
  for t, v_cols in
    select * from (values
      ('viewer_candidates', array['id','reference','availability','registered_at','last_activity_at','registration_source','assigned','sector_name','application_count']),
      ('viewer_applications', array['id','reference','status','source','submitted_at','assigned','job_reference','job_title','employer_name','sector_name']),
      ('viewer_enquiries', array['id','reference','type','status','source','received_at','assigned']),
      ('viewer_jobs', array['id','reference','title','status','publish_on_website','closing_date','created_at','vacancies_count','workplace_type','employment_type','assigned','employer_name','sector_name','application_count']),
      ('viewer_staff_requests', array['id','reference','status','urgency','quantity_required','quantity_filled','submitted_at','needed_by','employment_type','work_pattern','source','assigned','employer_name','sector_name'])
    ) as v(view_name, cols)
  loop
    if (select array_agg(a.attname::text order by a.attname) from pg_attribute a
         where a.attrelid = ('public.' || t)::regclass and a.attnum > 0 and not a.attisdropped)
       is distinct from (select array_agg(c order by c) from unnest(v_cols) c)
    then
      raise exception 'staff security check failed: view % does not expose exactly its allow-list', t;
    end if;
    if not has_table_privilege('authenticated', 'public.' || t, 'SELECT')
       or has_table_privilege('anon', 'public.' || t, 'SELECT')
       or has_table_privilege('authenticated', 'public.' || t, 'INSERT')
       or has_table_privilege('authenticated', 'public.' || t, 'UPDATE')
       or has_table_privilege('authenticated', 'public.' || t, 'DELETE')
       or not exists (select 1 from pg_class c where c.oid = ('public.' || t)::regclass
                      and 'security_barrier=true' = any (coalesce(c.reloptions, '{}')))
       or pg_get_viewdef(('public.' || t)::regclass) not like '%current_profile_role() = ''viewer''%'
    then
      raise exception 'staff security check failed: view % privileges or options are wrong', t;
    end if;
  end loop;

  -- Viewer cannot read the personal-data tables; document/note tables are still closed to them.
  select string_agg(x.name, ', ') into v_bad
  from (
    select p.tablename || '.' || p.policyname as name, p.qual
    from pg_policies p
    where p.schemaname = 'public'
      and p.policyname in ('candidates_select', 'applications_select', 'enquiries_select', 'employer_contacts_select',
                           'jobs_select', 'staff_requests_select', 'employers_select')
  ) x
  where x.qual not like '%is_admin_tier()%' or x.qual not like '%recruiter%' or x.qual like '%is_active_profile%';
  if v_bad is not null then
    raise exception 'staff security check failed: Viewer could still read an operational table: %', v_bad;
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles'
                 and policyname = 'profiles_select_active' and qual like '%viewer%' and qual like '%auth.uid()%')
     or (select count(*) from pg_policies where schemaname = 'public' and tablename = 'profiles' and cmd = 'SELECT') <> 1
  then
    raise exception 'staff security check failed: a Viewer could read other profiles';
  end if;
  -- notes: every note table's read, insert and update policies use the Recruiter eligibility rule
  select string_agg(p.tablename || '.' || p.policyname, ', ') into v_bad
  from pg_policies p
  where p.schemaname = 'public'
    and p.tablename in ('candidate_notes', 'application_notes', 'job_notes', 'enquiry_notes', 'staff_request_notes')
    and p.cmd in ('SELECT', 'INSERT', 'UPDATE')
    and coalesce(p.qual, '') || coalesce(p.with_check, '') not like '%recruiter_may_manage_record%';
  if v_bad is not null
     or (select count(*) from pg_policies p where p.schemaname = 'public'
         and p.tablename in ('candidate_notes', 'application_notes', 'job_notes', 'enquiry_notes', 'staff_request_notes')
         and p.cmd in ('SELECT', 'INSERT', 'UPDATE')) <> 15
     or exists (select 1 from pg_policies p where p.schemaname = 'public'
         and p.tablename in ('candidate_notes', 'application_notes', 'job_notes', 'enquiry_notes', 'staff_request_notes')
         and p.cmd in ('DELETE', 'ALL'))
  then
    raise exception 'staff security check failed: note policies are wrong: %', coalesce(v_bad, 'count');
  end if;

  -- audit is Super Admin only; personal rows need an Active profile; activity follows its record.
  if not exists (select 1 from pg_policies where tablename = 'audit_events' and cmd = 'SELECT'
                 and qual like '%super_admin%' and qual not like '%is_admin_tier%')
     or exists (
       select 1 from pg_policies
       where schemaname = 'public' and tablename in ('notifications', 'notification_preferences')
         and (coalesce(qual, '') not like '%is_active_profile%' and coalesce(with_check, '') not like '%is_active_profile%')
     )
     or not exists (select 1 from pg_policies where tablename = 'activity_events'
                    and qual like '%entity_type%' and qual like '%candidates%' and qual like '%recruiter%'
                    and qual not like '%is_active_profile%')
  then
    raise exception 'staff security check failed: audit, notification or activity policies are wrong';
  end if;

  -- employers: edit/archive and contact create/edit are administrator-only.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename in ('employers', 'employer_contacts') and cmd in ('UPDATE')
      and (qual not like '%is_admin_tier()%' or qual like '%recruiter%')
  ) or exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'employer_contacts' and cmd = 'INSERT' and with_check like '%recruiter%'
  ) then
    raise exception 'staff security check failed: employer policies are wrong';
  end if;

  -- insert policies constrain the owner on the three newly covered tables
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename in ('jobs', 'staff_requests', 'enquiries') and cmd = 'INSERT'
      and with_check not like '%current_profile_id()%'
  ) then
    raise exception 'staff security check failed: insert policies do not constrain owner_id';
  end if;

  -- Phase 5A/5B protections still in place
  if exists (select 1 from storage.buckets where id = 'candidate-documents' and public)
     or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'candidate_documents'
                and qual not like '%staff_can_read_candidate_document%')
     or has_table_privilege('authenticated', 'public.candidate_documents', 'UPDATE')
     or has_table_privilege('authenticated', 'public.audit_events', 'INSERT')
     or has_table_privilege('authenticated', 'public.activity_events', 'INSERT')
     or has_table_privilege('anon', 'public.profiles', 'SELECT')
     or not has_table_privilege('anon', 'public.public_jobs', 'SELECT')
  then
    raise exception 'staff security check failed: an earlier-phase protection regressed';
  end if;
end;
$verify$;
