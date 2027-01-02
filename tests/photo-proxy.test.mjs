import assert from 'node:assert/strict';
import worker from '../cloudflare/photos/worker.mjs';
import {detectCamera} from '../supabase/functions/classroom-api/camera.mjs';
const original=globalThis.fetch;let reads=0;
const env={PHOTOS:{get:async key=>{reads++;assert.equal(key,'photos/valid.jpg');return {body:new Uint8Array([255,216,255])};}}};
try{
 for(const code of [403,429,503]){globalThis.fetch=async()=>new Response('',{status:code});const r=await worker.fetch(new Request('https://test/?ticket=t'),env);assert.equal(r.status,code===429?429:403);}
 assert.equal(reads,0);
 globalThis.fetch=async()=>Response.json({ok:true,key:'photos/../secret'});assert.equal((await worker.fetch(new Request('https://test/?ticket=t'),env)).status,403);
 globalThis.fetch=async()=>Response.json({ok:true,key:'photos/valid.jpg'});let r=await worker.fetch(new Request('https://test/?ticket=t'),env);assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'private,no-store');assert.equal(reads,1);
 assert.deepEqual(detectCamera(new Uint8Array([1,2]),'phone'),{device:'phone',iso:null,aperture:null,exposure:null});
}finally{globalThis.fetch=original;}
console.log('PASS: authenticated proxy fail-closed, quota denial before R2 read, key restriction, private response, missing EXIF.');
