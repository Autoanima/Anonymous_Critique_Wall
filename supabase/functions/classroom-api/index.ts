import {detectCamera} from './camera.mjs';
import {detectFingerprint} from './photo-decode.ts';
import {indexedPhotos,duplicateReport,recordPhotoCheck,legacyPhotoUrl} from './photo-checks.mjs';
import {Buffer} from 'node:buffer';
// The gateway is intentionally public for login and the public gallery. Every
// private action is authorized by the migrated classroom credentials below.
import {SIMULATION_SEATS,isSimulation,validSimulationToken,setupSimulation,simulationPhotoLink,simulationView} from './simulation.mjs';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createWorkbook } from './workbook.mjs';
import { createDomain } from './domain.mjs';
import { photoStore } from './photos.ts';
import {same,schoolPassword,managementDigest,adminToken,isAdmin,directory,deletionManifest,purgeDue} from './administration.ts';
import {socialAction,gallery as socialGallery,honors as socialHonors,writeSheet,readConfig as socialConfig,works as socialWorks,visibility as socialVisibility} from './social.mjs';
import {purgeOverflow} from './overflow.ts';
import {academicAction,policy as academicPolicy,publicWorks,revisions,recordSubmission,recordEquipment,recordAttendance} from './academic.mjs';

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
    if(['login','register','verifyTeacher','verifySchoolAdmin','simulationOpen'].includes(action)){
      const identity=(action==='verifySchoolAdmin'?'school':cls)+'|'+action+'|'+normalizeSeat(p.seat)+'|'+(req.headers.get('x-forwarded-for')||'');
      const allowed=await rpc('classroom_rate_limit',{rate_key:createHash('sha256').update(identity).digest('hex'),max_count:action==='login'?8:20,window_seconds:600});
      if(!allowed)return response({ok:false,error:'locked'});
    }
    const requestId=String(body.requestId||p.operationId||crypto.randomUUID());
    if(!/^[A-Za-z0-9_-]{8,120}$/.test(requestId))return response({ok:false,error:'bad_request_id'},400);
    const fingerprint=createHash('sha256').update(JSON.stringify([action,cls,p])).digest('hex');
    let external:any=null,photoDone=false;
    for(let attempt=0;attempt<10;attempt++){
      let snapshot=await rpc('classroom_snapshot');
      if(isSimulation(snapshot,cls)&&validSimulationToken(snapshot,cls,p.simulationToken))snapshot=simulationView(snapshot,cls);
      const deleted=await db('classroom_deleted_classes?select=class_id,class_name,deleted_at,purge_after,status,last_error');
      if(action==='photoAccess'){
        try{
          const [raw,sig]=String(p.ticket||'').split('.'),expected=createHmac('sha256',snapshot.properties.AUTH_PEPPER).update(raw).digest('hex');
          if(!same(sig,expected))return response({ok:false},403);
          const claim=JSON.parse(Buffer.from(raw,'base64url').toString());
          if(claim.exp<Date.now()||claim.epoch!==(snapshot.properties.PHOTO_EPOCH||'')||deleted.some((c:any)=>c.class_id===claim.cls))return response({ok:false},403);
          if(isSimulation(snapshot,claim.cls)&&deleted.some((c:any)=>c.class_id===socialConfig(snapshot,claim.cls).simulationSource))return response({ok:false},403);
          const u=(await db('classroom_uploads?id=eq.'+encodeURIComponent(claim.id)))?.[0];
          const works=socialWorks(snapshot,claim.cls),referenced=u&&(u.purpose==='revision'?[...revisions(snapshot,claim.cls).values()].some(r=>r.version===u.id):works.some(w=>w.driveLink.includes('id='+u.id)));
          if(!u?.committed_at||u.class_id!==claim.cls||!referenced||(!claim.hidden&&socialVisibility(snapshot,claim.cls).get(u.parent_work_id||u.submission_id)?.visible===false))return response({ok:false},403);
          const store=photoStore(snapshot.properties,(a,b,egress=0)=>rpc('classroom_photo_meter',{a,b,egress}));
          if(!store||!await rpc('classroom_photo_meter',{a:0,b:1,egress:u.bytes}))return response({ok:false},429);return response({ok:true,key:'photos/'+u.object_key});
        }catch(error){if(error instanceof Error&&error.message==='photo_quota_reached')return response({ok:false},429);return response({ok:false},403);}
      }
      const admin=isAdmin(p.adminToken,snapshot);
      const wb=createWorkbook(snapshot),domain=createDomain(wb.services,{backup:(s:string)=>wb.backup(s),admin});
      const administrative=(value:unknown,status=200)=>Response.json(value,{status,headers:cors});
      if(action==='__purgeDue'){
        if(!same(req.headers.get('x-purge-key')||'',snapshot.properties.PURGE_JOB_KEY||''))return administrative({ok:false,error:'unauthorized'},403);
        const services={db,rpc,drive,deleted,photos:photoStore(snapshot.properties,()=>Promise.resolve(true))};
        if(snapshot.properties.ACADEMIC_ENABLED==='1'){
          for(const c of directory(snapshot,deleted))recordEquipment(snapshot,wb,c.id,domain.equipmentState(c.id));
          if(wb.dirty()&&!await rpc('classroom_commit',{expected_revision:snapshot.revision,changed_sheets:wb.changes(),new_properties:wb.properties(),backup_label:null}))continue;
        }
        const overflow=snapshot.properties.SOCIAL_ONLY==='1'?await purgeOverflow(snapshot,services):null;
        const result={...await purgeDue(snapshot,services),overflow};
        const garbage=await rpc('classroom_revision_garbage');let removed=0;
        for(const u of garbage||[]){try{if(!services.photos)break;await services.photos.remove(u.object_key);if(await rpc('classroom_release_revision',{upload_id:u.id}))removed++;}catch{}}
        return administrative({...result,replacedPhotosRemoved:removed});
      }
      if(action==='simulationOpen'){
        if(deleted.some((c:any)=>c.class_id===cls)||!snapshot.sheets[(cls?cls+'_':'')+'Config']||isSimulation(snapshot,cls)||!p.passcode||!(schoolPassword(p.passcode,snapshot)||createDomain(wb.services).teacher({passcode:p.passcode},cls)))return response({ok:false,error:'unauthorized'},403);
        const value=setupSimulation(snapshot,wb,cls,p.passcode);if(!wb.dirty())return response(value);
        if(await rpc('classroom_commit',{expected_revision:snapshot.revision,changed_sheets:wb.changes(),new_properties:wb.properties(),backup_label:null}))return response(value);continue;
      }
      const simulation=isSimulation(snapshot,cls);
      const requestedSeat=normalizeSeat(String(p.studentNorm||p.reviewerNorm||'').split('::')[0]);
      if(!simulation&&SIMULATION_SEATS.includes(requestedSeat)&&(ownerActions.has(action)||p.viewAsStudent===true&&!['socialGallery','socialHonors','socialAnnouncements','academicWork','academicPolicy'].includes(action)))return response({ok:false,error:'simulation_required',message:'測試帳號請先進入私人模擬模式。'},403);
      if(simulation&&deleted.some((c:any)=>c.class_id===socialConfig(snapshot,cls).simulationSource))return response({ok:false,error:'class_deleted'},410);
      if(simulation&&action!=='photo'&&!validSimulationToken(snapshot,cls,p.simulationToken))return response({ok:false,error:'simulation_private'},403);
      if(simulation&&['createClass','requestClassDeletion','restoreClass','renameUploads','rosterFromFile','verifySchoolAdmin'].includes(action))return response({ok:false,error:'simulation_action_unavailable'},403);
      if(action==='publicClasses')return response({ok:true,classes:directory(snapshot,deleted)});
      if(action==='verifySchoolAdmin')return administrative(schoolPassword(p.passcode,snapshot)?{ok:true,adminToken:adminToken(snapshot)}:{ok:false,error:'unauthorized'});
      const checkedClass=['teacherStorageUsage','deletedClasses','restoreClass','requestClassDeletion'].includes(action)?String(p.classId??cls):cls;
      const attemptedCredential=p.passcode||p.teacherPass;
      if(action!=='verifySchoolAdmin'&&attemptedCredential&&!admin&&(!snapshot.sheets[(checkedClass?checkedClass+'_':'')+'Config']||!domain.teacher({passcode:attemptedCredential},checkedClass))){
        const failedKey=createHash('sha256').update('teacher-fail|'+checkedClass+'|'+(req.headers.get('x-forwarded-for')||'')).digest('hex');
        if(!await rpc('classroom_rate_limit',{rate_key:failedKey,max_count:20,window_seconds:600}))return administrative({ok:false,error:'locked'},429);
      }
      if(['teacherStorageUsage','deletedClasses','restoreClass','requestClassDeletion'].includes(action)){
        const target=String(p.classId??cls);
        if(target&&!/^[A-Za-z0-9一-鿿]{1,12}$/.test(target))return administrative({ok:false,error:'no_such_class'},400);
        if(!admin&&(!snapshot.sheets[(target?target+'_':'')+'Config']||!domain.teacher({passcode:p.passcode},target)))return administrative({ok:false,error:'unauthorized'},403);
        if(action==='teacherStorageUsage'){
          let usage=await rpc('classroom_admin_usage'),inspectionError=false;
          if(p.refreshPhysical||!usage.observedAt||Date.now()-Date.parse(usage.observedAt)>3600000){
            try{
              const store=photoStore(snapshot.properties,(a,b,egress=0)=>rpc('classroom_photo_meter',{a,b,egress}));
              if(!store)throw Error('photo_storage_not_configured');
              const measured=await store.inspect();
              await db('classroom_photo_budget?period=eq.storage',{observed_bytes:measured.bytes,observed_at:measured.checkedAt},'PATCH');
              usage=await rpc('classroom_admin_usage');
            }catch{inspectionError=true;}
          }
          return administrative({ok:true,...usage,inspectionError,deletedClasses:admin?deleted:deleted.filter((r:any)=>r.class_id===target)});
        }
        if(action==='deletedClasses')return administrative({ok:true,classes:admin?deleted:deleted.filter((r:any)=>r.class_id===target)});
        if(action==='restoreClass')return administrative(await rpc('classroom_restore_class',{target_class:target}));
        const cfgRows=snapshot.sheets[(target?target+'_':'')+'Config'];
        if(!cfgRows)return administrative({ok:false,error:'no_such_class'},404);
        const name=JSON.parse(cfgRows[1][0]).className||target||'原始班級';
        if(p.confirmName!==name||!(schoolPassword(p.confirmPasscode,snapshot)||domain.teacher({passcode:p.confirmPasscode},target)))return administrative({ok:false,error:'confirmation_mismatch'},400);
        const r=await rpc('classroom_schedule_delete',{expected_revision:snapshot.revision,target_class:target,target_name:name,files:deletionManifest(snapshot,target)});
        if(r.error==='busy')continue;
        return administrative(r);
      }
      if(action==='createClass'&&deleted.some((r:any)=>r.class_id===p.classId))return response({ok:false,error:'class_pending_deletion'});
      if(deleted.some((r:any)=>r.class_id===cls)&&action!=='photo'&&!(admin&&action==='createClass'))return response({ok:false,error:'class_deleted'},410);
      if(!Object.keys(snapshot.sheets).length&&!(admin&&action==='createClass'))return response({ok:false,error:'no_active_class'},404);
      if(action==='createClass')p.managementBootstrap=admin&&(!snapshot.sheets[(cls?cls+'_':'')+'Config']||deleted.some((r:any)=>r.class_id===cls));
      if(action==='listClasses'){
        if(!admin&&!domain.teacher(p,cls))return response({ok:false,error:'unauthorized'});
        return response({ok:true,current:cls,classes:directory(snapshot,deleted)});
      }
      const credential=p.passcode||p.teacherPass;
      if(credential&&!domain.teacher({passcode:credential},cls)){
        const key=createHash('sha256').update('teacher-fail|'+cls+'|'+(req.headers.get('x-forwarded-for')||'')).digest('hex');
        if(!await rpc('classroom_rate_limit',{rate_key:key,max_count:20,window_seconds:600}))return response({ok:false,error:'locked'});
      }
      if(action==='teacherLogout'){
        if(!admin&&!domain.teacher({passcode:credential},cls))return response({ok:false,error:'auth'},403);
        snapshot.properties.ADMIN_SESSION_EPOCH=crypto.randomUUID();snapshot.properties.PHOTO_EPOCH=crypto.randomUUID();
        if(await rpc('classroom_commit',{expected_revision:snapshot.revision,changed_sheets:{},new_properties:snapshot.properties,backup_label:null}))return response({ok:true});continue;
      }
      if(['teacherPhotoDuplicates','teacherPhotoScan'].includes(action)){
        if(p.viewAsStudent===true||!admin&&!domain.teacher({passcode:credential},cls))return response({ok:false,error:'auth'},403);
        if(p.galleryClass!==undefined&&p.galleryClass!==cls)return response({ok:false,error:'own_class_required'},403);
        const source=simulation?socialConfig(snapshot,cls).simulationSource:null,uploads=await db('classroom_uploads?class_id=eq.'+encodeURIComponent(cls)+'&select=id,class_id,object_key,bytes,fingerprint,committed_at');
        if(source!==null)uploads.push(...await db('classroom_uploads?class_id=eq.'+encodeURIComponent(source)+'&select=id,class_id,object_key,bytes,fingerprint,committed_at'));
        let indexed=indexedPhotos(snapshot,cls,uploads),report=()=>({...duplicateReport(indexed,p.limit),nextKey:indexed.find((x:any)=>!x.fingerprint)?.key||null,retryKey:indexed.find((x:any)=>x.fingerprint&&x.fingerprint.status!=='ok')?.key||null});
        if(action==='teacherPhotoDuplicates')return response(report());
        if(!await rpc('classroom_rate_limit',{rate_key:'photo-scan|'+cls,max_count:90,window_seconds:60}))return response({ok:false,error:'scan_rate_limit'},429);
        const usage=await rpc('classroom_admin_usage');if(usage.databaseBytes>=390000000)return response({ok:false,error:'photo_quota_reached'},429);
        const next=indexed.find((x:any)=>p.photoKey?x.key===p.photoKey:!x.fingerprint);
        if(!next||next.fingerprint&&!p.retry)return response(report());
        let fingerprintValue:any;
        if(external?.photoKey===next.key)fingerprintValue=external.fingerprint;
        else{
          try{
            let bytes:Uint8Array;
            if(next.upload){const store=photoStore(snapshot.properties,(a,b,egress=0)=>rpc('classroom_photo_meter',{a,b,egress}));if(!store)throw Error('storage_unavailable');const fetched=await store.read(next.upload.object_key,next.upload.bytes);bytes=await limitedPhotoBytes(fetched,5000000);}
            else{const legacy=legacyPhotoUrl(next.driveLink);if(!legacy)throw Error('legacy_photo_unavailable');if(!await rpc('classroom_photo_meter',{a:0,b:1,egress:2000000}))throw Error('photo_quota_reached');bytes=await fetchLegacyPhoto(legacy);}
            fingerprintValue={...detectFingerprint(bytes),source:next.upload?'original':'preview'};
          }catch(error){if(error instanceof Error&&error.message==='photo_quota_reached')throw error;fingerprintValue={v:1,status:'unavailable',reason:'photo_unavailable'};}
          external={photoKey:next.key,fingerprint:fingerprintValue};
        }
        if(next.upload?.class_id===cls){await db('classroom_uploads?id=eq.'+next.upload.id,{fingerprint:fingerprintValue},'PATCH');next.fingerprint=fingerprintValue;return response(report());}
        recordPhotoCheck(snapshot,wb,cls,next,fingerprintValue);
        if(await rpc('classroom_commit',{expected_revision:snapshot.revision,changed_sheets:wb.changes(),new_properties:wb.properties(),backup_label:null})){next.fingerprint=fingerprintValue;return response(report());}
        continue;
      }
      if(['gallery','honors','socialGallery','socialHonors','academicWork','photo'].includes(action)&&!admin&&!domain.teacher({passcode:credential},cls)&&!(p.studentNorm&&authorizeOwner(domain,snapshot,'getMySubmissions',p,cls)))return response({ok:false,error:'auth'},403);
      const socialMode=snapshot.properties.SOCIAL_ONLY==='1';
      const academicMode=snapshot.properties.ACADEMIC_ENABLED==='1';
      if(academicMode&&(action==='equipmentGet'||action.startsWith('equipment')||action.startsWith('academic'))){recordEquipment(snapshot,wb,cls,domain.equipmentState(cls));}
      if(academicMode&&action.startsWith('academic')){
        const teacher=p.viewAsStudent!==true&&(admin||!!credential&&domain.teacher({passcode:credential},cls)),student=!!p.studentNorm&&authorizeOwner(domain,snapshot,'getMySubmissions',p,cls);
        const target=String(p.galleryClass??cls),isPublic=['academicWork','academicPolicy'].includes(action);
        if(simulation&&target!==cls)return response({ok:false,error:'simulation_isolated'},403);
        if(!isPublic&&!teacher&&!student)return response({ok:false,error:'auth'},403);
        if(!(simulation&&target===cls)&&!directory(snapshot,deleted).some(c=>c.id===target))return response({ok:false,error:'no_such_class'},404);
        if(target!==cls&&!['academicWork','academicSeen','academicPolicy'].includes(action))return response({ok:false,error:'own_class_required'},403);
        const actor=teacher?(admin||schoolPassword(credential,snapshot)?'teacher|school':'teacher|'+cls):student?'student|'+cls+'|'+normalizeSeat(p.studentNorm.split('::')[0]):'';
        const current={...snapshot,sheets:{...snapshot.sheets,...wb.changes()}},photos=photoStore(snapshot.properties,(a,b,egress=0)=>rpc('classroom_photo_meter',{a,b,egress}));
        const replay=(await db('classroom_requests?id=eq.'+encodeURIComponent(requestId)))?.[0];
        if(replay){if(replay.fingerprint!==fingerprint)return response({ok:false,error:'request_id_conflict'},409);const value={...replay.response};delete value._requestClass;return response(value);}
        if(action==='academicPrepareRevision'){
          const w=publicWorks(current,cls).find(w=>w.id===p.workId&&norm(w.studentNorm)===norm(p.studentNorm));
          if(!student||teacher||!w)return response({ok:false,error:'no_work'},403);
          if(!academicPolicy(current,cls).assignments[w.assignment]?.open)return response({ok:false,error:'assignment_not_open'},400);
          if(!photos||p.mime!=='image/jpeg'||!Number.isInteger(p.bytes)||p.bytes<1||p.bytes>5000000)return response({ok:false,error:'invalid_photo_size'},400);
          const previous=await rpc('classroom_revision_garbage',{target_class:cls,work_id:w.id});
          for(const old of previous){try{await photos.remove(old.object_key);if(!await rpc('classroom_release_revision',{upload_id:old.id}))return response({ok:false,error:'photo_cleanup_pending'},503);}catch{return response({ok:false,error:'photo_cleanup_pending'},503);}}
          const reserved=await rpc('classroom_reserve_revision',{expected_revision:snapshot.revision,upload_id:crypto.randomUUID(),target_class:cls,owner:norm(p.studentNorm),work_id:w.id,request_key:String(p.revisionRequestId||''),photo_bytes:p.bytes});
          if(reserved.error==='busy')continue;return response(reserved);
        }
        let finalize=null;
        if(action==='academicRevision'){
          if(!/^[0-9a-f-]{36}$/.test(String(p.uploadId||'')))return response({ok:false,error:'invalid_upload'},400);
          const u=(await db('classroom_uploads?id=eq.'+p.uploadId))?.[0];
          if(!student||teacher||!u||u.purpose!=='revision'||u.parent_work_id!==p.workId||u.class_id!==cls||u.owner_norm!==norm(p.studentNorm)||!u.received_at||u.committed_at||Date.parse(u.expires_at)<Date.now())return response({ok:false,error:'invalid_upload'},400);
          p.savedLink=URL_BASE+'/functions/v1/classroom-api?action=photo&id='+u.id;finalize=u.id;
        }
        const value=academicAction(action,{...p,studentNorm:target===cls&&student?p.studentNorm:undefined},target,current,wb,actor,teacher&&target===cls);
        if(!value)return response({ok:false,error:'unknown_action'},400);
        if(value.ok===false)return response(value,400);
        if(!wb.dirty())return response(value);
        if(await rpc('classroom_commit_request',{expected_revision:snapshot.revision,changed_sheets:wb.changes(),new_properties:wb.properties(),backup_label:null,request_id:requestId,fingerprint,result:{...value,_requestClass:cls},finalize_upload:finalize})){
          if(action==='academicRevision'&&photos){const old=revisions(current,cls).get(p.workId);if(old?.version){try{const u=(await db('classroom_uploads?id=eq.'+old.version))?.[0];if(u?.purpose==='revision'){await photos.remove(u.object_key);await rpc('classroom_release_revision',{upload_id:u.id});}}catch{}}}
          return response(value);
        }
        continue;
      }
      if(socialMode&&action==='deleteSubmission'&&[...socialVisibility(snapshot,cls).values()].some((x:any)=>!x.visible&&x.deleteAfter&&Date.parse(x.deleteAfter)<=Date.now()))return response({ok:false,error:'cleanup_in_progress',message:'超額作品正在清理，請稍後再刪除作品。'},409);
      if(socialMode&&['addReview','getNextWork','teacherSetRubricScore','teacherSetBonus','teacherRegisterAwards','teacherFlagReviews','teacherAllReviews','teacherWorkReviews','teacherResetPeerReviews','teacherUpdateConfig'].includes(action))return response({ok:false,error:'ratings_retired',message:'已改為公開作者與按讚；舊評分已取消。'});
      if(socialMode&&action==='getMyReviewProgress')return response({ok:true,mode:'likes',progress:{},required:0});
      if(socialMode&&action==='teacherStudentProgress'){
        if(!admin&&!domain.teacher({passcode:credential},cls))return response({ok:false,error:'unauthorized'},403);
        const seat=normalizeSeat(p.seat),mine=socialWorks(snapshot,cls).filter(w=>normalizeSeat(w.studentSeat)===seat),actor='student|'+cls+'|'+seat;
        const allLikes=Object.entries(snapshot.sheets).filter(([k])=>k==='Likes'||k.endsWith('_Likes')).flatMap(([k,rows]:any)=>rows.slice(1).map((r:any)=>({id:r[0],actor:r[1],cls:k==='Likes'?'':k.slice(0,-6)})));
        const assignments=(socialConfig(snapshot,cls).assignments||[]).map((name:string)=>{const list=mine.filter(w=>w.assignment===name);return {name,submitted:list.length,reviewed:allLikes.filter(x=>x.actor===actor&&socialWorks(snapshot,x.cls).some(w=>w.id===x.id&&w.assignment===name)).length,received:allLikes.filter(x=>x.cls===cls&&list.some(w=>w.id===x.id)).length,returned:0};});
        return response({ok:true,submitted:mine.length,reviewed:allLikes.filter(x=>x.actor===actor).length,received:allLikes.filter(x=>x.cls===cls&&mine.some(w=>w.id===x.id)).length,assignments});
      }
      if(socialMode&&['gallery','honors'].includes(action))return response(action==='gallery'?socialGallery(snapshot,cls):socialHonors(snapshot,cls));
      if(socialMode&&action.startsWith('social')){
        const teacher=p.viewAsStudent!==true&&(admin||!!credential&&domain.teacher({passcode:credential},cls));
        const student=!!p.studentNorm&&authorizeOwner(domain,snapshot,'getMySubmissions',p,cls);
        const publicAction=['socialGallery','socialHonors','socialAnnouncements'].includes(action);
        if(!publicAction&&!teacher&&!student)return response({ok:false,error:'auth'},403);
        const target=String(p.galleryClass??cls);
        if(simulation&&target!==cls)return response({ok:false,error:'simulation_isolated'},403);
        if(!(simulation&&target===cls)&&!directory(snapshot,deleted).some(c=>c.id===target))return response({ok:false,error:'no_such_class'},404);
        const actor=teacher?(admin||schoolPassword(credential,snapshot)?'teacher|school':'teacher|'+cls):student?'student|'+cls+'|'+normalizeSeat(p.studentNorm.split('::')[0]):'';
        let value:any;
        if(action==='socialSettings'){
          if(!teacher)return response({ok:false,error:'unauthorized'},403);
          if(typeof p.className!=='string'||!p.className.trim()||p.className.trim().length>40||!Array.isArray(p.assignments)||!p.assignments.length||p.assignments.length>100||p.assignments.some((a:any)=>typeof a!=='string'||!a.trim()||a.length>100)||new Set(p.assignments).size!==p.assignments.length)return response({ok:false,error:'invalid_assignments'},400);
          const previous=socialConfig(snapshot,cls);
          if(academicMode&&(previous.assignments||[]).some((a:string)=>!p.assignments.includes(a)&&socialWorks(snapshot,cls).some(w=>w.assignment===a)))return response({ok:false,error:'assignment_has_work',message:'已有作品的作業名稱請保留，避免成績對應遺失。'},400);
          const saved=domain.run('teacherUpdateConfig',{...previous,...p,passcode:credential,criteria:[{key:'overall',label:'internal compatibility'}],assignmentCriteria:{}},cls);
          if(!saved.ok)return response(saved,400);
          const cfg=JSON.parse(wb.services.SpreadsheetApp.getActiveSpreadsheet().getSheetByName((cls?cls+'_':'')+'Config').getRange(2,1).getValue());cfg.criteria=[];cfg.assignmentCriteria={};cfg.criteriaArchive={};cfg.socialOnly=true;
          cfg.academicPolicy=previous.academicPolicy||{};
          cfg.academicV2MigratedAt=previous.academicV2MigratedAt;
          cfg.recommendedByAssignment=previous.recommendedByAssignment||{};
          cfg.simulation=previous.simulation;cfg.simulationSource=previous.simulationSource;cfg.simulationOwnerDigest=previous.simulationOwnerDigest;
          cfg.features=p.features===undefined?(previous.features||{}):{groupEquipment:p.features?.groupEquipment!==false,equipmentReturn:p.features?.equipmentReturn!==false};
          cfg.academicPolicy.assignments=Object.fromEntries(p.assignments.map((a:string)=>[a,previous.academicPolicy?.assignments?.[a]||{open:true,openAt:new Date().toISOString()}]));
          writeSheet(wb,(cls?cls+'_':'')+'Config',[['json'],[JSON.stringify(cfg)]]);value={ok:true};
        }else value=socialAction(action,p,cls,snapshot,wb,actor,teacher);
        if(value?.rows&&action==='socialGallery'){
          const uploads=await db('classroom_uploads?class_id=eq.'+encodeURIComponent(target)+'&select=id,submission_id,parent_work_id,camera');
          if(simulation&&target===cls)uploads.push(...await db('classroom_uploads?class_id=eq.'+encodeURIComponent(socialConfig(snapshot,cls).simulationSource)+'&select=id,submission_id,parent_work_id,camera'));
          value.rows.forEach((w:any)=>{w.camera=uploads.find((u:any)=>w.revisionVersion?u.id===w.revisionVersion:u.submission_id===w.id)?.camera||null;});
        }

        if(!value)return response({ok:false,error:'unknown_action'},400);
        if(!wb.dirty())return response(value);
        if(await rpc('classroom_commit_request',{expected_revision:snapshot.revision,changed_sheets:wb.changes(),new_properties:wb.properties(),backup_label:null,request_id:requestId,fingerprint,result:{...value,_requestClass:cls},finalize_upload:null}))return response(value);
        continue;
      }
      if(!authorizeOwner(domain,snapshot,action,p,cls))return response({ok:false,error:'auth'});
      if(action==='deleteSubmission')p.authenticatedOwner=true;
      const featureFlags=domain.config(cls).features||{};
      if(!domain.teacher({passcode:p.passcode||p.teacherPass},cls)&&((featureFlags.groupEquipment===false&&['equipmentGroupChange','equipmentWaive'].includes(action))||(featureFlags.equipmentReturn===false&&action==='equipmentReportReturned')))return response({ok:false,error:'feature_disabled'},403);
      const photos=photoStore(snapshot.properties,(a,b,egress=0)=>rpc('classroom_photo_meter',{a,b,egress}));
      if(action==='photo'){
        const id=url.searchParams.get('id')||p.id||'';
        if(!/^[0-9a-f-]{36}$/.test(id))return response({ok:false,error:'no_photo'},404);
        const upload=(await db('classroom_uploads?id=eq.'+id))?.[0];
        if(upload&&isSimulation(snapshot,upload.class_id)&&deleted.some((c:any)=>c.class_id===socialConfig(snapshot,upload.class_id).simulationSource))return response({ok:false,error:'no_photo'},404);
        if(upload&&isSimulation(snapshot,upload.class_id)&&(cls!==upload.class_id||!validSimulationToken(snapshot,upload.class_id,p.simulationToken)))return response({ok:false,error:'no_photo'},404);
        const referenced=upload&&(upload.purpose==='revision'?domain.all(upload.class_id).some((s:any)=>s.id===upload.parent_work_id)&&[...revisions(snapshot,upload.class_id).values()].some(r=>r.version===id):domain.all(upload.class_id).some((s:any)=>s.driveLink?.includes('id='+id)));
        if(!photos||!upload?.committed_at||deleted.some((r:any)=>r.class_id===upload.class_id)||!referenced)return response({ok:false,error:'no_photo'},404);
        const hidden=socialMode&&socialVisibility(snapshot,upload.class_id).get(upload.purpose==='revision'?upload.parent_work_id:upload.submission_id)?.visible===false;
        if(hidden&&!admin&&!(cls===upload.class_id&&authorizeOwner(domain,snapshot,'getMySubmissions',p,cls)&&norm(p.studentNorm)===upload.owner_norm)&&!domain.teacher({passcode:credential},upload.class_id))return response({ok:false,error:'no_photo'},404);
        const raw=Buffer.from(JSON.stringify({id,cls:upload.class_id,hidden:!!hidden,epoch:snapshot.properties.PHOTO_EPOCH||'',exp:Date.now()+300000})).toString('base64url');
        const ticket=raw+'.'+createHmac('sha256',snapshot.properties.AUTH_PEPPER).update(raw).digest('hex');
        return response({ok:true,url:'https://acw-photos.autoanima.workers.dev/?ticket='+ticket});
      }
      const replay=(await db('classroom_requests?id=eq.'+encodeURIComponent(requestId)))?.[0];
      if(replay){if(replay.fingerprint!==fingerprint)return response({ok:false,error:'request_id_conflict'},409);const clean={...replay.response};delete clean._requestClass;return response(clean);}
      if(action==='preparePhotoUpload'){
        if(!photos)return response({ok:false,error:'photo_storage_not_configured'},503);
        if(p.mime!=='image/jpeg'||!Number.isInteger(p.bytes)||p.bytes<1||p.bytes>5_000_000)return response({ok:false,error:'invalid_photo_size'},400);
        if(typeof p.assignment!=='string'||!p.assignment.trim()||typeof p.submissionId!=='string'||!/^s_[A-Za-z0-9_-]+$/.test(p.submissionId))return response({ok:false,error:'invalid_upload'},400);
        const assignment=canonicalAssignment(p.assignment);
        if(academicMode&&!academicPolicy(snapshot,cls).assignments[assignment]?.open)return response({ok:false,error:'assignment_not_open'},400);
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
        await db('classroom_uploads?id=eq.'+p.uploadId,{received_at:new Date().toISOString(),camera:detectCamera(bytes,p.captureDevice),fingerprint:detectFingerprint(bytes)},'PATCH');
        return response({ok:true});
      }
      if(bridgeActions.has(action)){
        if(action==='downloadBundle'){
          const mine=domain.mine(p.studentNorm,cls),rev=revisions(snapshot,cls);
          mine.slice().forEach((w:any)=>{const r=rev.get(w.id);if(r)mine.push({...w,id:w.id+'_revision',title:(w.title||'作品')+' 修改版',driveLink:r.driveLink});});
          const downloads=mine.map((w:any)=>{const id=String(w.driveLink||'').match(/[?&]id=([0-9a-f-]{36})/)?.[1];if(!id)return w;const raw=Buffer.from(JSON.stringify({id,cls,hidden:true,epoch:snapshot.properties.PHOTO_EPOCH||'',exp:Date.now()+300000})).toString('base64url');return {...w,driveLink:'https://acw-photos.autoanima.workers.dev/?ticket='+raw+'.'+createHmac('sha256',snapshot.properties.AUTH_PEPPER).update(raw).digest('hex')};});
          return response(await drive('download',cls,{studentName:p.studentName,submissions:downloads},snapshot));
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
          if(!photos||!upload||upload.purpose!=='submission'||upload.class_id!==cls||upload.owner_norm!==norm(p.studentNorm)||upload.submission_id!==p.id||upload.assignment!==canonicalAssignment(p.assignment)||upload.committed_at||Date.parse(upload.expires_at)<Date.now())return response({ok:false,error:'invalid_upload'},400);
          if(academicMode&&!academicPolicy(snapshot,cls).assignments[canonicalAssignment(p.assignment)]?.open)return response({ok:false,error:'assignment_not_open'},400);
          if(!upload.received_at)return response({ok:false,error:'photo_upload_incomplete'},400);
          if(domain.mine(p.studentNorm,cls).filter((s:any)=>canonicalAssignment(s.assignment)===canonicalAssignment(p.assignment)).length>=3)return response({ok:false,error:'assignment_photo_limit'});
          photoDone=true;
          p.createdAt=Date.now();
          p.savedLink=URL_BASE+'/functions/v1/classroom-api?action=photo&id='+p.uploadId;
        }else p.savedLink=existing.driveLink;
        delete p.driveLink;delete p.skipImage;
        const [seat,name]=norm(p.studentNorm).split('::');p.studentSeat=seat;p.studentName=name;
      }
      const runtime=external?createDomain(wb.services,{backup:(s:string)=>wb.backup(s),roster:external,admin}):domain;
      const rawResult=runtime.run(action,p,cls);
      if(action==='teacherUpdateConfig'&&cls===''&&rawResult.ok&&typeof p.teacherPasscode==='string')wb.properties().SCHOOL_ADMIN_DIGEST=managementDigest(p.teacherPasscode,snapshot);
      const result=action==='addSubmission'&&rawResult.workCode?{ok:true,...rawResult}:rawResult;
      if(action==='home')result.features=domain.config(cls).features||{};
      if(academicMode&&result.ok!==false){
        const effective={...snapshot,sheets:{...snapshot.sheets,...wb.changes()}};
        if(action==='addSubmission'){const w=runtime.all(cls).find((w:any)=>w.id===p.id);if(w)recordSubmission(effective,wb,cls,w);}
        if(action==='deleteSubmission'&&result.ok){
          for(const name of ['WorkRevisions','WorkGrades','RevisionViews','TeacherFeedback','PhotoChecks','WorkRotations']){const key=(cls?cls+'_':'')+name,rows=effective.sheets[key];if(rows)writeSheet(wb,key,rows.filter((r:any,i:number)=>!i||r[0]!==p.id));}
        }
        if(action==='equipmentSetAttendance')recordAttendance(effective,wb,cls,result.equipment);
        if(action.startsWith('equipment'))recordEquipment(effective,wb,cls,runtime.equipmentState(cls),Date.now(),action==='equipmentSeek'?Number(p.minutes)*60000:null);
      }
      if(socialMode&&action==='createClass'&&result.ok){
        const key=String(p.classId)+'_Config',book=wb.services.SpreadsheetApp.getActiveSpreadsheet(),sh=book.getSheetByName(key);
        if(sh){const cfg=JSON.parse(sh.getRange(2,1).getValue());cfg.criteria=[];cfg.assignmentCriteria={};cfg.criteriaArchive={};cfg.socialOnly=true;cfg.reviewsPerStudent=0;cfg.gradeSource='unconfigured';if(academicMode)cfg.academicPolicy={assignments:Object.fromEntries((cfg.assignments||[]).map((a:string)=>[a,{open:true,openAt:new Date().toISOString()}]))};sh.getRange(2,1).setValue(JSON.stringify(cfg));}
      }
      if(action==='exportReportsToSheet'&&result.ok){const reportSheets=Object.fromEntries(Object.entries(wb.changes()).filter(([name])=>['評分未達標名單','作業繳交狀況','評分總表','加分彙整','評分進度','器材輪借報表','器材放棄紀錄'].some(r=>name===(cls?cls+'_':'')+r)));await drive('reports',cls,{sheets:reportSheets},snapshot);}
      if(!wb.dirty())return response(result);
      const ok=await rpc('classroom_commit_request',{expected_revision:snapshot.revision,changed_sheets:wb.changes(),new_properties:wb.properties(),backup_label:wb.backupLabel(),request_id:requestId,fingerprint,result:{...result,_requestClass:cls},finalize_upload:photoDone?p.uploadId:null});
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
async function limitedPhotoBytes(r:Response,limit:number){if(!r.ok||!r.headers.get('content-type')?.startsWith('image/')||Number(r.headers.get('content-length')||0)>limit)throw Error('photo_unavailable');const reader=r.body?.getReader();if(!reader)throw Error('photo_unavailable');const chunks:Uint8Array[]=[];let size=0;try{while(true){const item=await reader.read();if(item.done)break;size+=item.value.length;if(size>limit)throw Error('photo_too_large');chunks.push(item.value);}}finally{await reader.cancel();}const bytes=new Uint8Array(size);let offset=0;chunks.forEach(c=>{bytes.set(c,offset);offset+=c.length;});return bytes;}
async function fetchLegacyPhoto(initial:string){let target=initial;for(let hop=0;hop<5;hop++){const u=new URL(target);if(u.protocol!=='https:'||!['drive.google.com','docs.google.com','lh3.google.com'].includes(u.hostname)&&!u.hostname.endsWith('.googleusercontent.com'))throw Error('photo_unavailable');const r=await fetch(target,{redirect:'manual',headers:{Accept:'image/jpeg'},signal:AbortSignal.timeout(12000)});if([301,302,303,307,308].includes(r.status)){const location=r.headers.get('location');await r.body?.cancel();if(!location)throw Error('photo_unavailable');target=new URL(location,target).toString();continue;}return limitedPhotoBytes(r,2000000);}throw Error('photo_unavailable');}
