// The gateway is intentionally public for login and the public gallery. Every
// private action is authorized by the migrated classroom credentials below.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createWorkbook } from './workbook.mjs';
import { createDomain } from './domain.mjs';
import { photoStore } from './photos.ts';

const URL_BASE=Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const DRIVE_URL='https://script.google.com/macros/s/AKfycbyKaWNbSayOL1Xx0xe01coF6I5bR--Ex1Fy6FNm_JaNGKtfVxcAvazwBAPPkGYfb0FpGw/exec';
const cors={'Access-Control-Allow-Origin':'https://autoanima.github.io',
  'Access-Control-Allow-Headers':'content-type,authorization,apikey,x-migration-key',
  'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Cache-Control':'no-store'};
async function response(value:unknown,status=200){
  const json=JSON.stringify(value);
  try{
    if(!await rpc('classroom_photo_meter',{a:0,b:0,egress:new TextEncoder().encode(json).length}))return Response.json({ok:false,error:'photo_quota_reached'},{status:429,headers:cors});
  }catch{return Response.json({ok:false,error:'budget_check_unavailable'},{status:503,headers:cors});}
  return new Response(json,{status,headers:{...cors,'Content-Type':'application/json'}});
}
async function db(path:string,body?:unknown,method?:string){
  const r=await fetch(URL_BASE+'/rest/v1/'+path,{method:method||(body?'POST':'GET'),
    headers:{apikey:SERVICE_KEY,Authorization:'Bearer '+SERVICE_KEY,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined});
  if(!r.ok)throw Error('database_'+r.status);
  const text=await r.text();return text?JSON.parse(text):null;
}
async function rpc(name:string,body={}){return db('rpc/'+name,body);}
function normalizeSeat(s:unknown){return String(s||'').normalize('NFKC').replace(/\s/g,'').replace(/^0+(?=\d)/,'');}
function norm(value:unknown){const [seat,...name]=String(value||'').split('::');return normalizeSeat(seat)+'::'+name.join('::').trim().toLowerCase().replace(/\s+/g,' ');}
const ownerActions=new Set(['getMySubmissions','addSubmission','deleteSubmission','downloadBundle','getNextWork','getMyReviewProgress','addReview','myLearningGrades','equipmentGroupChange','equipmentReportReturned','equipmentWaive','preparePhotoUpload','uploadPhotoBytes']);
const bridgeActions=new Set(['downloadBundle','renameUploads','rosterFromFile']);
function authorizeOwner(domain:any,snapshot:any,action:string,p:any,cls:string){
  if(!ownerActions.has(action))return true;
  const identity=norm(p.studentNorm||p.reviewerNorm);
  if(identity.endsWith('::')||identity.startsWith('::'))return false;
  const seat=identity.split('::')[0],prefix=cls?cls+'_':'';
  let eq:any;try{eq=JSON.parse(snapshot.sheets[prefix+'Equipment']?.[1]?.[0]||'{}');}catch{return false;}
  const members=(eq.groups||[]).flatMap((g:any)=>g.members||[]);
  if(domain.teacher({passcode:p.teacherPass},cls))return true;
  if(!members.some((m:any)=>norm(m.seat+'::'+m.name)===identity))return false;
  const accounts=snapshot.sheets[prefix+'Accounts']||[];
  if(!accounts.slice(1).some((r:any)=>normalizeSeat(r[0])===seat&&r[1]))return false;
  const mapped=['equipmentReportReturned','equipmentWaive','preparePhotoUpload','uploadPhotoBytes'].includes(action)?'getMySubmissions':action;
  if(!domain.authorize(mapped,{...p,studentNorm:identity,reviewerNorm:identity},cls))return false;
  p.studentNorm=p.studentNorm?identity:undefined;p.reviewerNorm=p.reviewerNorm?identity:undefined;
  if(action==='equipmentReportReturned'&&normalizeSeat(p.reporterSeat)!==seat)return false;
  if(action==='equipmentWaive'&&normalizeSeat(p.seat)!==seat)return false;
  if(['equipmentReportReturned','equipmentWaive'].includes(action)&&!(eq.groups||[]).some((g:any)=>g.name===p.groupName&&(g.members||[]).some((m:any)=>normalizeSeat(m.seat)===seat)))return false;
  return true;
}
async function drive(operation:string,cls:string,payload:any,snapshot:any){
  const secret=snapshot.properties.ACW_BRIDGE_KEY;
  if(!secret)throw Error('drive_bridge_not_configured');
  const r=await fetch(DRIVE_URL,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'acwDriveBridge',bridgeKey:secret,operation,cls,payload}),signal:AbortSignal.timeout(90000)});
  if(!r.ok)throw Error('drive_bridge_'+r.status);const result=await r.json();
  if(!result.ok)throw Error(result.error||'drive_bridge_failed');return result;
}
async function importSnapshot(req:Request,body:any){
  const gate=(await db('classroom_migration?id=eq.1'))?.[0];
  const token=req.headers.get('x-migration-key')||'';
  const hash=createHash('sha256').update(token).digest('hex');
  if(!gate?.enabled||Date.parse(gate.expires_at)<Date.now()||hash.length!==gate.token_hash.length||!timingSafeEqual(new TextEncoder().encode(hash),new TextEncoder().encode(gate.token_hash)))return response({ok:false,error:'unauthorized'},403);
  if(!body.snapshot?.sheets||!body.snapshot?.properties)return response({ok:false,error:'invalid_snapshot'},400);
  const old=await rpc('classroom_snapshot');
  const ok=await rpc('classroom_commit',{expected_revision:old.revision,changed_sheets:body.snapshot.sheets,new_properties:body.snapshot.properties,backup_label:'Before migration import'});
  return response({ok,sheets:Object.keys(body.snapshot.sheets).length});
}
Deno.serve(async(req)=>{
  if(req.method==='OPTIONS')return new Response(null,{headers:cors});
  const url=new URL(req.url);
  try{
    let body:any={};
    if(req.method==='POST'){
      if(Number(req.headers.get('content-length')||0)>24_000_000)return response({ok:false,error:'request_too_large'},413);
      if(req.headers.get('content-type')?.includes('application/json'))body=await req.json();
      else {const form=await req.formData();body={action:form.get('action'),cls:form.get('cls'),payload:JSON.parse(String(form.get('payload')||'{}'))};}
    }
    const action=String(body.action||url.searchParams.get('action')||'home');
    if(action==='__import')return importSnapshot(req,body);
    const cls=String(body.cls||url.searchParams.get('cls')||'');
    if(cls&&!/^[A-Za-z0-9一-鿿]{1,12}$/.test(cls))return response({ok:false,error:'no_such_class'});
    const p=body.payload||JSON.parse(url.searchParams.get('payload')||'{}');
    if(!p||Array.isArray(p)||typeof p!=='object')return response({ok:false,error:'bad_request'},400);
    if(['login','register','verifyTeacher'].includes(action)){
      const identity=cls+'|'+action+'|'+normalizeSeat(p.seat)+'|'+(req.headers.get('x-forwarded-for')||'');
      const allowed=await rpc('classroom_rate_limit',{rate_key:createHash('sha256').update(identity).digest('hex'),max_count:action==='login'?8:20,window_seconds:600});
      if(!allowed)return response({ok:false,error:'locked'});
    }
    const requestId=String(body.requestId||p.operationId||crypto.randomUUID());
    if(!/^[A-Za-z0-9_-]{8,120}$/.test(requestId))return response({ok:false,error:'bad_request_id'},400);
    const fingerprint=createHash('sha256').update(JSON.stringify([action,cls,p])).digest('hex');
    let external:any=null,photoDone=false;
    for(let attempt=0;attempt<10;attempt++){
      const snapshot=await rpc('classroom_snapshot');
      if(!Object.keys(snapshot.sheets).length)return response({ok:false,error:'migration_pending'},503);
      const wb=createWorkbook(snapshot),domain=createDomain(wb.services,{backup:(s:string)=>wb.backup(s)});
      const credential=p.passcode||p.teacherPass;
      if(credential&&!domain.teacher({passcode:credential},cls)){
        const key=createHash('sha256').update('teacher-fail|'+cls+'|'+(req.headers.get('x-forwarded-for')||'')).digest('hex');
        if(!await rpc('classroom_rate_limit',{rate_key:key,max_count:20,window_seconds:600}))return response({ok:false,error:'locked'});
      }
      if(!authorizeOwner(domain,snapshot,action,p,cls))return response({ok:false,error:'auth'});
      const photos=photoStore(snapshot.properties,(a,b,egress=0)=>rpc('classroom_photo_meter',{a,b,egress}));
      if(action==='photo'){
        const id=url.searchParams.get('id')||'';
        if(!/^[0-9a-f-]{36}$/.test(id))return response({ok:false,error:'no_photo'},404);
        const upload=(await db('classroom_uploads?id=eq.'+id))?.[0];
        if(!photos||!upload?.committed_at||!domain.all(upload.class_id).some((s:any)=>s.driveLink?.includes('id='+id)))return response({ok:false,error:'no_photo'},404);
        const image=await photos.read(upload.object_key,upload.bytes);
        const headers:any={...cors,'Content-Type':'image/jpeg','Cache-Control':'private,max-age=3600'};
        const name=url.searchParams.get('download');if(name)headers['Content-Disposition']='attachment; filename="'+name.replace(/[^A-Za-z0-9._-]/g,'_')+'"';
        return new Response(image.body,{headers});
      }
      const replay=(await db('classroom_requests?id=eq.'+encodeURIComponent(requestId)))?.[0];
      if(replay){if(replay.fingerprint!==fingerprint)return response({ok:false,error:'request_id_conflict'},409);return response(replay.response);}
      if(action==='preparePhotoUpload'){
        if(!photos)return response({ok:false,error:'photo_storage_not_configured'},503);
        if(p.mime!=='image/jpeg'||!Number.isInteger(p.bytes)||p.bytes<1||p.bytes>5_000_000)return response({ok:false,error:'invalid_photo_size'},400);
        if(typeof p.assignment!=='string'||!p.assignment.trim()||typeof p.submissionId!=='string'||!/^s_[A-Za-z0-9_-]+$/.test(p.submissionId))return response({ok:false,error:'invalid_upload'},400);
        const assignment=canonicalAssignment(p.assignment);
        if(!domain.config(cls).assignments.some((a:any)=>canonicalAssignment(a)===assignment))return response({ok:false,error:'invalid_assignment'},400);
        const existingCount=domain.mine(p.studentNorm,cls).filter((s:any)=>canonicalAssignment(s.assignment)===assignment).length;
        const reserved=await rpc('classroom_reserve_upload',{expected_revision:snapshot.revision,upload_id:crypto.randomUUID(),target_class:cls,owner:norm(p.studentNorm),target_assignment:assignment,submission:p.submissionId,photo_bytes:p.bytes,existing_count:existingCount});
        if(reserved.error==='busy')continue;
        return response(reserved);
      }
      if(action==='uploadPhotoBytes'){
        if(!photos||!/^[0-9a-f-]{36}$/.test(String(p.uploadId||'')))return response({ok:false,error:'invalid_upload'},400);
        const upload=(await db('classroom_uploads?id=eq.'+p.uploadId))?.[0];
        if(!upload||upload.class_id!==cls||upload.owner_norm!==norm(p.studentNorm)||Date.parse(upload.expires_at)<Date.now())return response({ok:false,error:'invalid_upload'},400);
        if(upload.received_at)return response({ok:true});
        if(typeof p.imageBase64!=='string'||p.imageBase64.length>6666700)return response({ok:false,error:'invalid_photo_size'},400);
        const bytes=Uint8Array.from(atob(p.imageBase64),c=>c.charCodeAt(0));
        if(bytes.length!==upload.bytes||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return response({ok:false,error:'invalid_photo'},400);
        await photos.upload(upload.object_key,bytes);
        await db('classroom_uploads?id=eq.'+p.uploadId,{received_at:new Date().toISOString()},'PATCH');
        return response({ok:true});
      }
      if(bridgeActions.has(action)){
        if(action==='downloadBundle'){
          const mine=domain.mine(p.studentNorm,cls);
          return response(await drive('download',cls,{studentName:p.studentName,submissions:mine},snapshot));
        }
        if(!domain.teacher(p,cls))return response({ok:false,error:'unauthorized'});
        if(action==='renameUploads')return response(await drive('rename',cls,{submissions:domain.all(cls)},snapshot));
        return response(await drive('roster',cls,{file:p.file||p.ref},snapshot));
      }
      if(action==='createClass'&&p.rosterFile){
        if(!domain.teacher(p,cls))return response({ok:false,error:'unauthorized'});
        external=external||await drive('roster',cls,{file:p.rosterFile},snapshot);
      }
      // New uploads will use signed R2 URLs. Base64 photo requests from old tabs
      // are explicitly rejected until a photo has been stored, never saved to DB.
      if(action==='addSubmission'&&p.imageBase64)return response({ok:false,error:'refresh_required'});
      if(action==='addSubmission'){
        const existing=domain.mine(p.studentNorm,cls).find((w:any)=>w.id===p.id);
        if(!existing){
          if(!/^[0-9a-f-]{36}$/.test(String(p.uploadId||'')))return response({ok:false,error:'photo_required'},400);
          const upload=(await db('classroom_uploads?id=eq.'+p.uploadId))?.[0];
          if(!photos||!upload||upload.class_id!==cls||upload.owner_norm!==norm(p.studentNorm)||upload.submission_id!==p.id||upload.assignment!==canonicalAssignment(p.assignment)||upload.committed_at||Date.parse(upload.expires_at)<Date.now())return response({ok:false,error:'invalid_upload'},400);
          if(!upload.received_at)return response({ok:false,error:'photo_upload_incomplete'},400);
          if(domain.mine(p.studentNorm,cls).filter((s:any)=>canonicalAssignment(s.assignment)===canonicalAssignment(p.assignment)).length>=3)return response({ok:false,error:'assignment_photo_limit'});
          photoDone=true;
          p.savedLink=URL_BASE+'/functions/v1/classroom-api?action=photo&id='+p.uploadId;
        }else p.savedLink=existing.driveLink;
        delete p.driveLink;delete p.skipImage;
        const [seat,name]=norm(p.studentNorm).split('::');p.studentSeat=seat;p.studentName=name;
      }
      const runtime=external?createDomain(wb.services,{backup:(s:string)=>wb.backup(s),roster:external}):domain;
      const rawResult=runtime.run(action,p,cls);
      const result=action==='addSubmission'&&rawResult.workCode?{ok:true,...rawResult}:rawResult;
      if(action==='exportReportsToSheet'&&result.ok){const reportSheets=Object.fromEntries(Object.entries(wb.changes()).filter(([name])=>['評分未達標名單','作業繳交狀況','評分總表','加分彙整','評分進度','器材輪借報表','器材放棄紀錄'].some(r=>name===(cls?cls+'_':'')+r)));await drive('reports',cls,{sheets:reportSheets},snapshot);}
      if(!wb.dirty())return response(result);
      const ok=await rpc('classroom_commit_request',{expected_revision:snapshot.revision,changed_sheets:wb.changes(),new_properties:wb.properties(),backup_label:wb.backupLabel(),request_id:requestId,fingerprint,result,finalize_upload:photoDone?p.uploadId:null});
      if(ok){
        return response(result);
      }
      await new Promise(r=>setTimeout(r,20+Math.random()*100));
    }
    return response({ok:false,error:'busy'},503);
  }catch(error){
    if(error instanceof Error&&error.message==='photo_quota_reached')return response({ok:false,error:'photo_quota_reached'},429);
    console.error('classroom_api_error',error instanceof Error?error.message:'unknown');
    return response({ok:false,error:'server_error'},500);
  }
});
function canonicalAssignment(a:unknown){const s=String(a??'').trim();return s!==''&&!isNaN(Number(s))?String(Number(s)):s;}
