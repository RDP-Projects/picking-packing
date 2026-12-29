-- Every night, clears customer addresses from labels older than 30 days.
-- The order ID, date, person and courier stay. Run after file 1.
create extension if not exists pg_cron;
select cron.schedule('clear-old-label-addresses', '30 20 * * *', $$
  update public.printed_orders p set address = null
  from public.print_batches b
  where b.id = p.batch_id and p.address is not null and b.created_at < now() - interval '30 days'
$$);
