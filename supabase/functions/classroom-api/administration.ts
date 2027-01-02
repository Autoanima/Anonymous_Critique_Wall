import {createHmac,timingSafeEqual} from 'node:crypto';
export function same(a:string,b:string){return !!a&&a.length===b.length&&timingSafeEqual(new TextEncoder().encode(a),new TextEncoder().encode(b));}
const mac=(key:string,value:string)=>createHmac('sha256',key).update(value).digest('hex');
export function managementDigest(pass:string,snapshot:any){return mac(snapshot.properties.AUTH_PEPPER||'','school-admin|'+String(pass||''));}
export function schoolPassword(pass:string,snapshot:any){return same(mac(snapshot.properties.AUTH_PEPPER||'','school-admin|'+String(pass||'')),snapshot.properties.SCHOOL_ADMIN_DIGEST||'');}
export function adminToken(snapshot:any){const exp=String(Date.now()+12*3600000);return exp+'.'+mac(snapshot.properties.AUTH_PEPPER,'admin|'+exp+'|'+snapshot.properties.SCHOOL_ADMIN_DIGEST+'|'+(snapshot.properties.ADMIN_SESSION_EPOCH||''));}
export function isAdmin(token:string,snapshot:any){const [exp,sig]=String(token||'').split('.');return Number(exp)>Date.now()&&Number(exp)<Date.now()+12*3600000+60000&&same(sig||'',mac(snapshot.properties.AUTH_PEPPER||'','admin|'+exp+'|'+snapshot.properties.SCHOOL_ADMIN_DIGEST+'|'+(snapshot.properties.ADMIN_SESSION_EPOCH||'')));}
export function directory(snapshot:any,deleted:any[]=[]){return Object.entries(snapshot.sheets).flatMap(([key,rows]:any)=>{const id=key==='Config'?'':key.endsWith('_Config')?key.slice(0,-7):null;if(id===null||id&&!/^[A-Za-z0-9一-鿿]{1,12}$/.test(id)||deleted.some(c=>c.class_id===id))return [];try{const cfg=JSON.parse(rows[1][0]);return cfg.simulation?[]:[{id,name:cfg.className||id||'原始班級'}];}catch{return [];}});}
export function belongs(key:string,cls:string,snapshot:any){return cls?key.startsWith(cls+'_'):!Object.keys(snapshot.sheets).some(k=>k.endsWith('_Config')&&key.startsWith(k.slice(0,-7)+'_'));}
export function simulationChildren(snapshot:any,cls:string){return Object.entries(snapshot.sheets).flatMap(([key,rows]:any)=>{if(!key.endsWith('_Config'))return [];try{const cfg=JSON.parse(rows[1][0]);return cfg.simulation&&cfg.simulationSource===cls?[key.slice(0,-7)]:[];}catch{return [];}});}
function driveId(link:string){try{const u=new URL(link);if(!['drive.google.com','docs.google.com'].includes(u.hostname))return null;return u.searchParams.get('id')||u.pathname.match(/\/d\/([^/]+)/)?.[1]||null;}catch{return null;}}
export function deletionManifest(snapshot:any,cls:string){const mine=(snapshot.sheets[(cls?cls+'_':'')+'Submissions']||[]).slice(1),others=new Set(Object.entries(snapshot.sheets).filter(([k])=>k.endsWith('Submissions')&&!belongs(k,cls,snapshot)).flatMap(([,r]:any)=>r.slice(1).map((v:any)=>driveId(v[6])).filter(Boolean)));return {simulationClasses:simulationChildren(snapshot,cls),sharedDriveIds:[...new Set(mine.map((r:any)=>driveId(r[6])).filter((id:string)=>id&&others.has(id)))],driveIds:[...new Set(mine.map((r:any)=>driveId(r[6])).filter((id:string)=>id&&!others.has(id)))],legacyCleaned:false};}
export async function purgeDue(snapshot:any,services:any){
 const {db,rpc,drive,photos}=services;const due=await db('classroom_deleted_classes?purge_after=lte.'+encodeURIComponent(new Date().toISOString())+'&order=purge_after&limit=2');let processed=0,more=false;
 for(const rec of due){if(!await rpc('classroom_claim_purge',{target_class:rec.class_id}))continue;
  try{
   let capabilities;try{capabilities=await drive('capabilities',rec.class_id,{},snapshot);}catch{throw Error('legacy_bridge_update_required');}
   if(!capabilities.ok||Number(capabilities.classPurgeVersion)<2||!Number.isFinite(Number(capabilities.classPurgeVersion)))throw Error('legacy_bridge_update_required');
   const children=simulationChildren(snapshot,rec.class_id),classFilter=children.length?'in.('+[rec.class_id,...children].map(id=>encodeURIComponent(JSON.stringify(id))).join(',')+')':'eq.'+encodeURIComponent(rec.class_id);
   const rows=await db('classroom_uploads?class_id='+classFilter+'&limit=40');
   if(rows.length&&!photos)throw Error('photo_storage_not_configured');
   for(let offset=0;offset<rows.length;offset+=5)await Promise.all(rows.slice(offset,offset+5).map(async(u:any)=>{await photos.remove(u.object_key);await rpc('classroom_remove_upload',{upload_id:u.id,target_class:rec.class_id});}));
   const remaining=await db('classroom_uploads?class_id='+classFilter+'&select=id&limit=1');
   if(remaining.length){more=true;await db('classroom_deleted_classes?class_id=eq.'+encodeURIComponent(rec.class_id),{lease_until:null},'PATCH');continue;}
   if(rec.manifest.legacyCleaned){if(snapshot.properties?.SOCIAL_ONLY==='1')await rpc('classroom_scrub_class_likes',{target_class:rec.class_id});if(await rpc('classroom_finish_purge',{target_class:rec.class_id}))processed++;continue;}
   const ids=rec.manifest.driveIds||[],batch=ids.slice(0,40);
   const legacy=await drive('purgeClass',rec.class_id,{purgeAfter:rec.purge_after,className:rec.class_name,protectedClassIds:Object.keys(snapshot.sheets).filter(k=>k.endsWith('_Config')).map(k=>k.slice(0,-7)).filter(id=>id!==rec.class_id),driveIds:batch,preserveFolder:(rec.manifest.sharedDriveIds||[]).length>0,finish:ids.length<=40},snapshot);
   if(!legacy.ok)throw Error('legacy_cleanup_failed');
   const manifest={...rec.manifest,driveIds:ids.slice(batch.length),legacyCleaned:ids.length<=40};
   await db('classroom_deleted_classes?class_id=eq.'+encodeURIComponent(rec.class_id),{manifest,...(!manifest.legacyCleaned?{lease_until:null}:{})},'PATCH');
   if(!manifest.legacyCleaned)more=true;
   if(manifest.legacyCleaned){if(snapshot.properties?.SOCIAL_ONLY==='1')await rpc('classroom_scrub_class_likes',{target_class:rec.class_id});if(await rpc('classroom_finish_purge',{target_class:rec.class_id}))processed++;}
  }catch(error){await db('classroom_deleted_classes?class_id=eq.'+encodeURIComponent(rec.class_id),{status:'failed',last_error:error instanceof Error&&error.message==='legacy_bridge_update_required'?'legacy_bridge_update_required':'cleanup_failed',lease_until:null},'PATCH');}
 }
 if(more||(await db('classroom_deleted_classes?status=eq.pending&purge_after=lte.'+encodeURIComponent(new Date().toISOString())+'&select=class_id&limit=1')).length)await rpc('classroom_enqueue_cleanup');
 return {ok:true,processed};
}
