-- Call the sweep function every 5 minutes. Each call does the hourly listing
-- sweep when it is due and spends the rest of its time on the work queue.
-- The shared secret lives in Vault (name 'ok_cron_secret'), never in this file.
select cron.schedule(
  'ok-sweep',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://ytylhevlsxbpcdmviuvm.supabase.co/functions/v1/sweep',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ok_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);
