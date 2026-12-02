-- Privilege matrix, one tab-separated line per fact, sorted, for before/after diffing.
\pset format unaligned
\pset tuples_only on
\pset fieldsep '\t'
with roles(r) as (values ('anon'), ('authenticated'), ('service_role')),
privs(p) as (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'))
select 'RELATION', c.relkind::text, c.relname, r.r,
       coalesce(string_agg(p.p, ',' order by p.p) filter (where has_table_privilege(r.r, c.oid, p.p)), '-')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
cross join roles r cross join privs p
where n.nspname = 'public' and c.relkind in ('r','v','m','p')
group by c.relkind, c.relname, r.r
union all
select 'COLUMN_UPDATE', 'notifications', a.attname, r.r,
       case when has_column_privilege(r.r, 'public.notifications', a.attname, 'UPDATE') then 'UPDATE' else '-' end
from pg_attribute a cross join roles r
where a.attrelid = 'public.notifications'::regclass and a.attnum > 0 and not a.attisdropped
union all
select 'SEQUENCE', 'S', c.relname, r.r,
       coalesce(string_agg(p.p, ',' order by p.p) filter (where has_sequence_privilege(r.r, c.oid, p.p)), '-')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
cross join roles r cross join (values ('USAGE'),('SELECT'),('UPDATE')) p(p)
where n.nspname = 'public' and c.relkind = 'S'
group by c.relname, r.r
union all
select 'FUNCTION', p.prokind::text, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', r.r,
       case when has_function_privilege(r.r, p.oid, 'EXECUTE') then 'EXECUTE' else '-' end
from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join roles r
where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
union all
select 'DEFAULT_ACL', coalesce(n.nspname, '(global)'), pg_get_userbyid(d.defaclrole), d.defaclobjtype::text, d.defaclacl::text
from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace
where pg_get_userbyid(d.defaclrole) = 'postgres'
union all
select 'POLICY', tablename, policyname, cmd, regexp_replace(coalesce(qual,'') || ' || ' || coalesce(with_check,''), '\s+', ' ', 'g')
from pg_policies where schemaname in ('public','storage')
union all
select 'VIEW_OPTION', c.relname, 'reloptions', '', coalesce(c.reloptions::text, '-')
from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'v'
union all
select 'TRIGGER', event_object_table, trigger_name, action_timing || ' ' || event_manipulation, ''
from information_schema.triggers where trigger_schema = 'public'
union all
-- Schemas this migration must not touch: auth / storage relation ACLs.
select 'PROVIDER_ACL', n.nspname, c.relname, '', coalesce(c.relacl::text, '-')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('auth','storage') and c.relkind in ('r','v')
order by 1, 2, 3, 4
