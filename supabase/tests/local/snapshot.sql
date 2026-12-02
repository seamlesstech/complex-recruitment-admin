-- Content fingerprint of every public table plus storage.objects and auth.users:
-- row count and an order-independent md5 of the full row text.
\pset format unaligned
\pset tuples_only on
select format('select %L, count(*), md5(coalesce(string_agg(t::text, ''|'' order by t::text), '''')) from %s t', c.relname, c.oid::regclass)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
union all select 'select ''storage.objects'', count(*), md5(coalesce(string_agg(t::text, ''|'' order by t::text), '''')) from storage.objects t'
union all select 'select ''storage.buckets'', count(*), md5(coalesce(string_agg(t::text, ''|'' order by t::text), '''')) from storage.buckets t'
union all select 'select ''auth.users'', count(*), md5(coalesce(string_agg(t::text, ''|'' order by t::text), '''')) from auth.users t'
order by 1
\gexec
