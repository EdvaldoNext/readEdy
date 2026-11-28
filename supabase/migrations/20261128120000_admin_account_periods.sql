-- Datas do plano na lista do admin: válido até, início e cancelamento.
create or replace view public.admin_user_storage
with (security_invoker = true)
as
select
  p.id as user_id,
  p.email,
  p.display_name,
  coalesce(pl.name, 'Sem plano') as plan_name,
  coalesce(pl.slug, '') as plan_slug,
  coalesce(sub.status, 'none') as subscription_status,
  coalesce(pl.storage_mb, 0) as storage_mb_limit,
  coalesce(pl.max_pdfs, 0) as max_pdfs_limit,
  coalesce(doc_stats.pdf_count, 0) as pdf_count,
  coalesce(doc_stats.bytes_used, 0) as bytes_used,
  p.created_at as joined_at,
  sub.current_period_end as period_end,
  sub.trial_ends_at,
  sub.created_at as subscription_started,
  sub.canceled_at
from public.profiles p
left join lateral (
  select s.status, s.plan_id, s.current_period_end, s.trial_ends_at, s.created_at, s.canceled_at
  from public.subscriptions s
  where s.user_id = p.id
  order by s.created_at desc
  limit 1
) sub on true
left join public.plans pl on pl.id = sub.plan_id
left join lateral (
  select count(*)::bigint as pdf_count, coalesce(sum(d.bytes), 0)::bigint as bytes_used
  from public.documents d
  where d.user_id = p.id
) doc_stats on true
order by bytes_used desc;
