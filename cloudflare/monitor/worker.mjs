// Free-plan health probe: no database credentials, student data, or photo access.
const ENDPOINT = 'https://crmprxlncvxrpqcqnzhv.supabase.co/functions/v1/classroom-api?action=publicClasses';

export async function probe(fetcher = fetch) {
  const response = await fetcher(ENDPOINT, {
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('database_health_http_' + response.status);
  const body = await response.json();
  if (body.ok !== true || !Array.isArray(body.classes)) throw new Error('database_health_invalid_response');
  // publicClasses reads classroom_snapshot in Postgres on every request.
  return { ok: true, checkedAt: new Date().toISOString() };
}

export default {
  async scheduled() {
    try {
      await probe();
      console.info('database_health_ok');
    } catch {
      // Fixed message only: do not log response bodies, credentials or class names.
      throw new Error('Supabase database health check failed');
    }
  },
  async fetch() {
    // Public traffic must not amplify database calls; only Cron probes Postgres.
    return new Response('Scheduled database monitor', {
      status: 200, headers: { 'Cache-Control': 'no-store' },
    });
  },
};
