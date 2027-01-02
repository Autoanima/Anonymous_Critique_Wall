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

Configure a Cloudflare Workers Issues/Monitor notification for this Worker and
test delivery separately. Logging an error alone does not deliver a notice.
Also monitor for absent scheduled executions; a failed/disabled Cron may not
produce an exception. Notification setup and live Cron execution must be
verified before calling deployment complete.

Free-plan pausing remains Supabase's decision. Activity reduces the risk but
does not guarantee the project will stay active or resume a paused project.

Tests: `node tests/monitor.test.mjs`

After authenticating an official Wrangler installation:
`wrangler deploy --config cloudflare/monitor/wrangler.jsonc`
