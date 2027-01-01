import {works,visibility} from './social.mjs';
import {directory} from './administration.ts';
export async function purgeOverflow(snapshot:any,services:any){
 const {db,rpc,drive,photos}=services;let processed=0,failed=0,more=false;
 const classes=directory(snapshot,services.deleted||[]);
 if(!classes.some(c=>[...visibility(snapshot,c.id).values()].some((x:any)=>!x.visible&&x.deleteAfter&&Date.parse(x.deleteAfter)<=Date.now())))return {processed,failed};
 const lease=await rpc('classroom_claim_overflow_cleanup');if(!lease)return {processed,failed,busy:true};
 try{for(const c of classes){
  const v=visibility(snapshot,c.id),all=works(snapshot,c.id),due=all.filter((w:any)=>{const x=v.get(w.id);return x?.visible===false&&x.deleteAfter&&Date.parse(x.deleteAfter)<=Date.now();});
  for(const w of due.slice(0,20)){
   try{
    const cap=await drive('capabilities',c.id,{},snapshot);if(!cap.ok||cap.overflowPurgeVersion!==1)throw Error('legacy_bridge_update_required');
    const uploads=await db('classroom_uploads?class_id=eq.'+encodeURIComponent(c.id)+'&or='+encodeURIComponent('(submission_id.eq.'+w.id+',parent_work_id.eq.'+w.id+')'));
    if(uploads.length&&!photos)throw Error('photo_storage_not_configured');
    for(const u of uploads)await photos.remove(u.object_key);
    let fileId='';try{const u=new URL(w.driveLink);if(['drive.google.com','docs.google.com'].includes(u.hostname))fileId=u.searchParams.get('id')||u.pathname.match(/\/d\/([^/]+)/)?.[1]||'';}catch{}
    const shared=directory(snapshot).some(other=>works(snapshot,other.id).some((x:any)=>(other.id!==c.id||x.id!==w.id)&&x.driveLink===w.driveLink));
    const result=await drive('purgeWorks',c.id,{purgeAfter:v.get(w.id).deleteAfter,workIds:[w.id],workCodes:[w.workCode],driveIds:fileId&&!shared?[fileId]:[]},snapshot);
    if(!result.ok)throw Error('legacy_cleanup_failed');
    if(await rpc('classroom_finish_hidden_work',{target_class:c.id,work_id:w.id}))processed++;
   }catch{failed++;}
  }
  if(due.length>20)more=true;
 }
 }finally{await rpc('classroom_release_overflow_cleanup',{lease_token:lease});}
 if(more&&!failed)await rpc('classroom_enqueue_cleanup');
 return {processed,failed};
}
