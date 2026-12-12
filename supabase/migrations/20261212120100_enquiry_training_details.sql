-- Structured answers for Training enquiries (CPC Training and General Training).
--
-- The Website stores a training enquiry as ONE row of the existing `enquiries` table (no new table). Until now
-- every Website enquiry carried its answers only as formatted text in `message`. For training enquiries the
-- answers are now also stored as a small, versioned JSON object in `details`, so Admin can present them
-- without parsing text and so they stay queryable and maintainable. `message` keeps its human-readable summary
-- (the deployed Admin only shows `message`, and a person reading the record in any tool still sees everything).
--
-- Shape (written only by the Website's trusted intake route, validated there; constrained here):
--   { "schema": "training_enquiry", "version": 1,
--     "trainingType": "cpc" | "general",
--     "applicantType": "individual" | "employer",
--     "participants": int?, "courseFormat": text?, "preferredTiming": text?, "trainingRequirements": text?,
--     "qualifications": { "licenceCategories": [..], "otherCategory": text?, "dqc": bool,
--                         "digitalTachographCard": bool, "hgvLicenceDuration": text }   -- CPC, individual only
--   }
-- A row without `details` (every row that exists today, and every non-training enquiry) is a valid historical
-- record: Admin shows "Not provided", never an invented "No".
--
-- Security: no new grant. `authenticated` already cannot UPDATE this column (column-level UPDATE is limited to
-- owner_id, status, read_at, archived_at); the column is not in viewer_enquiries (explicit column list); the
-- activity and notification writers read only id, reference, status and owner. The Website writes it with its
-- server-side key after validating every field.
--
-- Independence: depends only on the `enquiries` table and the enum values added by 20261212120000. Applies to
-- the production database as it is today and after M1 to M4, in either order.

alter table public.enquiries add column if not exists details jsonb;

comment on column public.enquiries.details is
  'Structured answers of a training enquiry (CPC Training or General Training), written only by the Website intake route. NULL for every other enquiry and for historical rows.';

-- The category is derived from the training type: the two can never disagree, whatever wrote the row.
-- Shape and size are bounded so a malformed or oversized object cannot be stored.
-- SQL treats NULL as "not false", so every comparison is wrapped in coalesce(..., false): a payload with a MISSING
-- key must fail the check, not slip through it.
alter table public.enquiries
  add constraint enquiries_details_shape check (
    details is null
    or coalesce(
      jsonb_typeof(details) = 'object'
      and details ->> 'schema' = 'training_enquiry'
      and details ->> 'version' = '1'
      and octet_length(details::text) <= 8192
      and (
        (type = 'cpc_training' and details ->> 'trainingType' = 'cpc')
        or (type = 'general_training' and details ->> 'trainingType' = 'general')
      )
      and details ->> 'applicantType' in ('individual', 'employer'),
      false
    )
  );

-- Self-check: abort (rolling back) unless the end state is exactly intended.
do $verify$
begin
  if not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
                 where t.typname = 'enquiry_type' and e.enumlabel = 'general_training') then
    raise exception 'training details check failed: enquiry_type has no general_training value';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'enquiries' and column_name = 'details' and data_type = 'jsonb') then
    raise exception 'training details check failed: enquiries.details is missing';
  end if;
  if has_column_privilege('authenticated', 'public.enquiries', 'details', 'UPDATE')
     or has_column_privilege('anon', 'public.enquiries', 'details', 'SELECT')
     or has_column_privilege('anon', 'public.enquiries', 'details', 'INSERT') then
    raise exception 'training details check failed: unexpected privilege on enquiries.details';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'viewer_enquiries' and column_name = 'details') then
    raise exception 'training details check failed: viewer_enquiries exposes details';
  end if;
end
$verify$;
