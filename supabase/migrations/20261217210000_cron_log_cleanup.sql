-- pg_cron keeps a row per run forever (~290 a day from the 5-minute sweep,
-- ~50 MB a year). Keep one week; that is enough to look into a failed run.
select cron.schedule(
  'ok-cron-log-cleanup',
  '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);
