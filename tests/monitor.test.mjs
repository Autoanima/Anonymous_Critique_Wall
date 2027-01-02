import assert from 'node:assert/strict';
import worker, { probe } from '../cloudflare/monitor/worker.mjs';
let count = 0;
assert.equal((await probe(async (url, options) => {
  count++;
  assert.match(url, /action=publicClasses$/);
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, undefined);
  return Response.json({ok:true,classes:[]});
})).ok, true);
for (const response of [new Response('',{status:503}), Response.json({ok:false}), Response.json({ok:true}), new Response('not json')]) {
  await assert.rejects(probe(async () => response));
}
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => { throw Error('must not query database from public HTTP'); };
  assert.equal((await worker.fetch(new Request('https://example.test/'))).status,200);
  await assert.rejects(worker.scheduled(), /Supabase database health check failed/);
} finally { globalThis.fetch = originalFetch; }
assert.equal(count,1);
console.log('monitor tests passed');
