# Free-plan Supabase activity monitor

The Worker runs `17 0,6,12,18 * * *` (UTC): 08:17, 14:17, 20:17,
02:17 Asia/Taipei. The existing publicClasses action reads the Postgres
classroom snapshot; no student records or credentials are logged by this Worker.

Only scheduled invocations query the database. Public HTTP requests return a
static response, preventing visitors from amplifying database traffic through
this Worker. One probe has a 20-second timeout, validates HTTP and application
success, and raises an exception on failure. It never retries indefinitely.

Deployment must remain on Workers Free and Supabase Free. No paid bindings,
photo access, storage, or database permissions are needed. Four probes per day
are approximately 120–124 probes per month, plus manual test runs.

Deployment verified on 2027-01-02:
- Active Worker version `489bc98c`; manual scheduled-event test logged
  `database_health_ok`.
- Cron saved in Production; next scheduled event shown as 2027-01-02 12:17 UTC.
  Its first automatic execution has not yet occurred at verification time.
- Cloudflare Monitor `Supabase database check failed`, ID
  `1635529a0324427cb1ee3e50ae9b3a8a`, enabled; checks Workers Logs every minute,
  filters scriptName `acw-supabase-monitor` and level `error`, count >= 1,
  one-minute averaging window, repeat interval one hour.
- Email destination is the Cloudflare account owner's address. A built-in test
  notification was submitted; inbox delivery has not been independently verified.
- Workers and Observability both show Free / Current plan. No upgrade made.

Logging alone does not deliver a notice. The monitor above supplies delivery.
A disabled/missing Cron or exhausted telemetry allowance may not generate an
error log and is not covered by this error-only monitor. Supabase's own pause
warning email should remain enabled.

Free-plan pausing remains Supabase's decision. Activity reduces the risk but
does not guarantee the project will stay active or resume a paused project.

Tests: `node tests/monitor.test.mjs`

After authenticating an official Wrangler installation:
`wrangler deploy --config cloudflare/monitor/wrangler.jsonc`
