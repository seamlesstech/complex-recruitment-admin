-- Phase 5B: candidate document access control (and the minimum ownership integrity it depends on).
--
-- Until now every Recruiter could read the metadata and the private file of EVERY candidate
-- document (candidate_documents_select, application_documents_select and the Storage read policy all
-- said "admin tier or any recruiter"). From this migration:
--
--   Super Admin / Admin Manager   read every document that has a valid candidate_documents record.
--   Recruiter                     reads a document only through a legitimate relationship:
--                                   (a) the document's candidate is assigned to them (and the document
--                                       is not archived on the candidate profile), or
--                                   (b) the document is the exact version linked, through
--                                       application_documents, to an application assigned to them
--                                       (and that application belongs to the document's candidate).
--                                 Unassigned records grant nothing until the recruiter claims them
--                                 (owner_id = themselves), the existing workflow.
--   Viewer / Invited / Disabled / anonymous   nothing.
--
-- One reusable authorization function drives all three enforcement points, so metadata access and
-- file access cannot drift apart:
--   * candidate_documents SELECT policy
--   * application_documents SELECT policy
--   * storage.objects SELECT policy for the private candidate-documents bucket
-- A Storage object with no valid candidate_documents record is readable by NO staff session (the
-- service role, used for orphan recovery and failed-upload cleanup, bypasses RLS and is unaffected).
--
-- Because document access now follows assignment, the assignment itself must be trustworthy. Four
-- small integrity rules are added (all invisible to the Admin UI as it stands today):
--   1. a Recruiter may create a candidate/application unassigned or assigned to themselves only;
--   2. a record can only be assigned to an ACTIVE Super Admin, Admin/Manager or Recruiter (any caller,
--      the service role included): not a Viewer, and not an Invited or Disabled account;
--   3. only administrators change a candidate's email (it decides which Website submissions attach to
--      the record) or an application's candidate;
--   4. a Recruiter may claim an application only when its candidate is unassigned or already theirs;
--   5. an application can never be moved to another candidate while it has a linked document of its
--      current candidate (any caller), so a CV link can never end up attached to an unrelated person.
--
-- Forward-only, purely RESTRICTIVE, changes no data. Phase 5A protections (no staff writes to
-- documents/links/Storage, immutable history, cross-candidate link guard) are untouched. Previously
-- applied migrations are not modified.

-- ---------------------------------------------------------------------------
-- 1. The authorization functions
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER so they read candidates / applications / application_documents /
-- candidate_documents WITHOUT those tables' own RLS (which would otherwise recurse into the very
-- policies that call this function). That makes the function the single place the rule lives, so it
-- is deliberately small:
--   * search_path is EMPTY and every reference is schema-qualified, so nothing can be shadowed;
--   * identity comes ONLY from auth.uid(); there is no caller-supplied identity;
--   * the caller must be an ACTIVE profile (an Invited or Disabled account, or no session, gets false);
--   * it returns a bare boolean, never a row, so it exposes no metadata: an unknown id and a
--     forbidden id are indistinguishable;
--   * EXECUTE is granted to `authenticated` only (RLS evaluates policy functions as the caller).
create or replace function public.staff_can_read_candidate_document(p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.candidate_documents d on d.id = p_document_id
    where p.id = auth.uid()
      and p.status = 'active'
      and (
        p.role in ('super_admin', 'admin_manager')
        or (
          p.role = 'recruiter'
          and (
            -- (a) the candidate is assigned to this recruiter (a claimed, previously unassigned
            --     candidate included: the claim IS the assignment). A document archived on the
            --     candidate profile is hidden from it (the Admin UI does the same), so this
            --     route does not reach it; the exact-version route (b) still does, because an
            --     application keeps the CV it was submitted with.
            (
              d.archived_at is null
              and exists (
                select 1 from public.candidates c
                where c.id = d.candidate_id
                  and c.owner_id = p.id
                  and c.archived_at is null
              )
            )
            -- (b) the exact document version linked to an application assigned to this recruiter.
            --     The candidate check keeps a re-pointed application from becoming a route to
            --     another candidate's documents.
            or exists (
              select 1
              from public.application_documents ad
              join public.applications a on a.id = ad.application_id
              where ad.candidate_document_id = d.id
                and a.candidate_id = d.candidate_id
                and a.owner_id = p.id
                and a.archived_at is null
            )
          )
        )
      )
  );
$$;

comment on function public.staff_can_read_candidate_document(uuid) is
  'Phase 5B. True only for an active Super Admin/Manager, or an active Recruiter who owns the document''s candidate or the application it is linked to. Boolean only; SECURITY DEFINER with an empty search_path; authenticated only.';

-- Storage objects are addressed by path, candidates/{candidate_id}/{document_id}. Resolve the path
-- through the metadata row by exact match (no uuid casting, so a malformed name just returns false
-- instead of raising), require that the row's path really is the canonical one for ITS candidate
-- and id, then apply the same rule. No metadata row, no access: for anyone.
create or replace function public.staff_can_read_candidate_document_object(p_object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_object_name is not null
    and exists (
      select 1 from public.candidate_documents d
      where d.object_path = p_object_name
        and d.object_path = 'candidates/' || d.candidate_id::text || '/' || d.id::text
        and public.staff_can_read_candidate_document(d.id)
    );
$$;

comment on function public.staff_can_read_candidate_document_object(text) is
  'Phase 5B. Storage-path form of staff_can_read_candidate_document: same rule, resolved through a candidate_documents row whose object_path is the canonical candidates/{candidate_id}/{id}. An object with no such row is readable by no staff session. Boolean only; authenticated only.';

revoke all on function public.staff_can_read_candidate_document(uuid) from public, anon, authenticated;
revoke all on function public.staff_can_read_candidate_document_object(text) from public, anon, authenticated;
grant execute on function public.staff_can_read_candidate_document(uuid) to authenticated;
grant execute on function public.staff_can_read_candidate_document_object(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Metadata policies
-- ---------------------------------------------------------------------------
-- ALTER POLICY swaps the predicate atomically (no moment with the policy missing). The new
-- predicates are strictly narrower for Recruiters and identical for the admin tier; Viewer was and
-- remains denied (the function is false for a Viewer).
alter policy candidate_documents_select on public.candidate_documents
  using (public.staff_can_read_candidate_document(id));

alter policy application_documents_select on public.application_documents
  using (public.staff_can_read_candidate_document(candidate_document_id));

-- ---------------------------------------------------------------------------
-- 3. Storage policy for the private bucket
-- ---------------------------------------------------------------------------
-- Same rule as the metadata, for everyone: there is no administrator exception for an object that
-- has no candidate_documents record. Upload/overwrite policies were removed in Phase 5A and stay
-- removed. The bucket test keeps every other bucket out of this policy's reach.
alter policy "candidate documents readable by internal staff" on storage.objects
  using (
    bucket_id = 'candidate-documents'
    and (storage.foldername(name))[1] = 'candidates'
    and public.staff_can_read_candidate_document_object(name)
  );

-- ---------------------------------------------------------------------------
-- 4. Ownership integrity that document access now depends on
-- ---------------------------------------------------------------------------
-- 4a. Creating a record: a Recruiter may leave it unassigned or take it themselves, never hand it to
--     someone else. This is the INSERT counterpart of the UPDATE policies, which already refuse a
--     Recruiter assigning an existing record to anyone but themselves.
alter policy candidates_insert on public.candidates
  with check (
    public.is_admin_tier()
    or (
      public.current_profile_role() = 'recruiter'
      and (owner_id is null or owner_id = public.current_profile_id())
    )
  );

alter policy applications_insert on public.applications
  with check (
    public.is_admin_tier()
    or (
      public.current_profile_role() = 'recruiter'
      and (owner_id is null or owner_id = public.current_profile_id())
    )
  );

-- 4b. Triggers (BEFORE, row level). They run for every caller, so they also bind the service role
--     where a rule is about data integrity (an inactive assignee), and they only restrict
--     authenticated, non-administrator sessions where a rule is about staff permissions
--     (auth.uid() is null for the service role and for the SQL editor, which stay trusted).
--     They only fire when owner_id / email / candidate_id is written, and the assignee check only
--     when the owner actually changes, so existing rows owned by an inactive account stay editable.
create or replace function public.guard_candidate_ownership_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- An assignee must be an ACTIVE Super Admin, Admin/Manager or Recruiter. An unknown id is left to
  -- the foreign key (23503).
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

  -- The email decides which public submissions attach to this record (matched by email), so only
  -- an administrator (or the trusted service role) may change it on an existing candidate.
  if tg_op = 'UPDATE'
     and new.email is distinct from old.email
     and auth.uid() is not null
     and not public.is_admin_tier()
  then
    raise exception 'candidate_identity_protected' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function public.guard_application_ownership_identity()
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

  -- Whoever asks (administrators and the service role included), an application cannot be moved to
  -- another candidate while a CV linked to it belongs to its current candidate: the link would end
  -- up pointing at an unrelated person. The change is refused; links are never deleted or replaced.
  if tg_op = 'UPDATE'
     and new.candidate_id is distinct from old.candidate_id
     and exists (
       select 1
       from public.application_documents ad
       join public.candidate_documents d on d.id = ad.candidate_document_id
       where ad.application_id = new.id
         and d.candidate_id is distinct from new.candidate_id
     )
  then
    raise exception 'application_has_linked_documents' using errcode = '23514';
  end if;

  if auth.uid() is not null and not public.is_admin_tier() then
    -- The candidate of an application is set when it is submitted; staff do not re-point it.
    if tg_op = 'UPDATE' and new.candidate_id is distinct from old.candidate_id then
      raise exception 'application_identity_protected' using errcode = '42501';
    end if;

    -- Claiming: a Recruiter may take an application only while its candidate is unassigned or
    -- already theirs. An application of a candidate assigned to someone else is for that person
    -- (or an administrator) to take, otherwise the claim would open that candidate's newest CV.
    if new.owner_id is not null
       and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id)
       and exists (
         select 1 from public.candidates c
         where c.id = new.candidate_id
           and c.owner_id is not null
           and c.owner_id is distinct from auth.uid()
       )
    then
      raise exception 'application_claim_ineligible' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.guard_candidate_ownership_identity() is
  'Phase 5B trigger: assignee must be an active Super Admin, Manager or Recruiter; only administrators change a candidate''s email.';
comment on function public.guard_application_ownership_identity() is
  'Phase 5B trigger: assignee must be an active Super Admin, Manager or Recruiter; an application with linked documents is never moved to another candidate; staff do not re-point an application; a Recruiter claims an application only when its candidate is unassigned or theirs.';

revoke all on function public.guard_candidate_ownership_identity() from public, anon, authenticated;
revoke all on function public.guard_application_ownership_identity() from public, anon, authenticated;

create trigger guard_candidates_ownership_identity
  before insert or update of owner_id, email on public.candidates
  for each row execute function public.guard_candidate_ownership_identity();

create trigger guard_applications_ownership_identity
  before insert or update of owner_id, candidate_id on public.applications
  for each row execute function public.guard_application_ownership_identity();

-- ---------------------------------------------------------------------------
-- 5. Self-check: abort (rolling back everything above) unless the end state is exactly intended.
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_bad text;
begin
  -- all four functions: SECURITY DEFINER, EMPTY search_path, expected result type.
  select string_agg(p.proname, ', ') into v_bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('staff_can_read_candidate_document', 'staff_can_read_candidate_document_object',
                      'guard_candidate_ownership_identity', 'guard_application_ownership_identity')
    and not (
      p.prosecdef
      and p.prorettype = (case when p.proname like 'guard_%' then 'trigger'::regtype else 'boolean'::regtype end)
      and exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')
    );
  if v_bad is not null then
    raise exception 'document access check failed: function definition is wrong for %', v_bad;
  end if;
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('staff_can_read_candidate_document', 'staff_can_read_candidate_document_object',
                          'guard_candidate_ownership_identity', 'guard_application_ownership_identity')) <> 4 then
    raise exception 'document access check failed: expected exactly the four functions';
  end if;

  -- privileges: the two read functions are executable by authenticated and by neither anon nor PUBLIC;
  -- the two trigger functions by no client role at all.
  if not has_function_privilege('authenticated', 'public.staff_can_read_candidate_document(uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.staff_can_read_candidate_document_object(text)', 'EXECUTE')
  then
    raise exception 'document access check failed: authenticated cannot execute the authorization functions';
  end if;
  if has_function_privilege('anon', 'public.staff_can_read_candidate_document(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.staff_can_read_candidate_document_object(text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.guard_candidate_ownership_identity()', 'EXECUTE')
     or has_function_privilege('anon', 'public.guard_application_ownership_identity()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.guard_candidate_ownership_identity()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.guard_application_ownership_identity()', 'EXECUTE')
  then
    raise exception 'document access check failed: a client role can execute a function it must not';
  end if;
  if exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('staff_can_read_candidate_document', 'staff_can_read_candidate_document_object',
                        'guard_candidate_ownership_identity', 'guard_application_ownership_identity')
      and a.grantee = 0
  ) then
    raise exception 'document access check failed: PUBLIC can execute one of the functions';
  end if;

  -- all three read policies go through the shared function; none still says "any recruiter", and
  -- the Storage policy has no administrator exception for objects without a metadata row.
  select string_agg(x.name, ', ') into v_bad
  from (
    select 'candidate_documents_select' as name, qual from pg_policies
      where schemaname = 'public' and tablename = 'candidate_documents' and policyname = 'candidate_documents_select'
    union all
    select 'application_documents_select', qual from pg_policies
      where schemaname = 'public' and tablename = 'application_documents' and policyname = 'application_documents_select'
    union all
    select 'storage readable', qual from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname = 'candidate documents readable by internal staff'
  ) x
  where x.qual is null
     or x.qual not like '%staff_can_read_candidate_document%'
     or x.qual like '%current_profile_role()%recruiter%'
     or (x.name = 'storage readable' and (x.qual like '%is_admin_tier%' or x.qual not like '%candidate-documents%'));
  if v_bad is not null then
    raise exception 'document access check failed: policy not using the shared authorization: %', v_bad;
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'candidate_documents') <> 1
     or (select count(*) from pg_policies where schemaname = 'public' and tablename = 'application_documents') <> 1
  then
    raise exception 'document access check failed: unexpected extra policy on the document tables';
  end if;

  -- insert policies: a Recruiter may only create unassigned or self-assigned records.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename in ('candidates', 'applications')
      and policyname in ('candidates_insert', 'applications_insert')
      and (with_check is null or with_check not like '%current_profile_id()%')
  ) or (select count(*) from pg_policies where schemaname = 'public' and tablename in ('candidates', 'applications') and cmd = 'INSERT') <> 2 then
    raise exception 'document access check failed: insert policies do not constrain owner_id';
  end if;

  -- ownership triggers present, enabled and attached to the right tables.
  if (select count(*) from pg_trigger
      where not tgisinternal and tgenabled = 'O'
        and ((tgname = 'guard_candidates_ownership_identity' and tgrelid = 'public.candidates'::regclass)
          or (tgname = 'guard_applications_ownership_identity' and tgrelid = 'public.applications'::regclass))) <> 2
  then
    raise exception 'document access check failed: ownership triggers are missing or disabled';
  end if;

  -- Phase 5A protections still in place: no staff Storage write policy, bucket private, no client writes.
  if exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname in ('candidate documents uploadable by internal staff', 'candidate documents updatable by internal staff')
  ) then
    raise exception 'document access check failed: a staff Storage write policy has reappeared';
  end if;
  if exists (select 1 from storage.buckets where id = 'candidate-documents' and public) then
    raise exception 'document access check failed: candidate-documents bucket is public';
  end if;
  if has_table_privilege('authenticated', 'public.candidate_documents', 'INSERT')
     or has_table_privilege('authenticated', 'public.candidate_documents', 'UPDATE')
     or has_table_privilege('authenticated', 'public.application_documents', 'INSERT')
     or has_table_privilege('authenticated', 'public.application_documents', 'UPDATE')
     or has_table_privilege('anon', 'public.candidate_documents', 'SELECT')
  then
    raise exception 'document access check failed: document table privileges regressed';
  end if;
  if (select count(*) from pg_trigger where not tgisinternal and tgname in
        ('guard_candidate_documents_history', 'guard_application_documents_link')) <> 2
  then
    raise exception 'document access check failed: Phase 5A guard triggers are missing';
  end if;
end;
$verify$;
