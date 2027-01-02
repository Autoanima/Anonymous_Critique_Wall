import {readConfig,works,visibility,writeSheet,discussion,workRotation} from './social.mjs';
export const WEIGHTS=Object.freeze({work:0.45,completion:0.2,feedback:0.1,reflection:0.2,attendanceRate:0.05});
const pre=cls=>cls?cls+'_':'';
const seat=s=>String(s??'').normalize('NFKC').replace(/\s/g,'').replace(/^0+(?=\d)/,'');
const sheet=(s,c,n)=>(s.sheets[pre(c)+n]||[]).slice(1);
const json=(v,f)=>{try{return JSON.parse(v);}catch{return f;}};
export const stamp=v=>typeof v==='number'?v:/^\d{12,14}$/.test(String(v))?Number(v):Date.parse(v);
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
const mean=a=>a.length?round(a.reduce((s,n)=>s+n,0)/a.length):null;
const score=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=100;
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max;
const time=()=>new Date().toISOString();
const normName=s=>String(s).trim().toLowerCase().replace(/\s+/g,' ');
export function policy(snapshot,cls){const cfg=readConfig(snapshot,cls),p=cfg.academicPolicy||{};return {weights:WEIGHTS,lateScore:70,lateWeeklyFactor:0.7,feedbackRequired:2,assignments:Object.fromEntries((cfg.assignments||[]).map(a=>[a,{open:p.assignments?.[a]?.open!==false,openAt:p.assignments?.[a]?.openAt||null,legacyLateAt:p.assignments?.[a]?.legacyLateAt||null,legacyLateSeats:p.assignments?.[a]?.legacyLateSeats||[]}]))};}
export function revisions(snapshot,cls){return new Map(sheet(snapshot,cls,'WorkRevisions').map(r=>[r[0],{workId:r[0],driveLink:r[1],version:r[2],at:r[3],changes:r[4],reason:r[5],nextStep:r[6]}]));}
export function publicWorks(snapshot,cls){const v=visibility(snapshot,cls),rev=revisions(snapshot,cls);return works(snapshot,cls).filter(w=>(readConfig(snapshot,cls).simulation||seat(w.studentSeat)!=='99')&&v.get(w.id)?.visible!==false&&!readConfig(snapshot,cls).returnedByWork?.[w.workCode]).map(w=>({...w,originalRotation:w.rotation,rotation:workRotation(snapshot,cls,w.id,rev.get(w.id)?.version||'original'),originalLink:w.driveLink,driveLink:rev.get(w.id)?.driveLink||w.driveLink,revision:rev.get(w.id)||null,version:rev.get(w.id)?.version||'original'}));}
export function roster(snapshot,cls){const eq=json(snapshot.sheets[pre(cls)+'Equipment']?.[1]?.[0],{}),m=new Map();(eq.groups||[]).flatMap(g=>g.members||[]).forEach(s=>m.set(seat(s.seat),{seat:seat(s.seat),name:s.name}));works(snapshot,cls).forEach(w=>{if(!m.has(seat(w.studentSeat)))m.set(seat(w.studentSeat),{seat:seat(w.studentSeat),name:w.studentName});});if(!readConfig(snapshot,cls).simulation)m.delete('99');return [...m.values()].sort((a,b)=>Number(a.seat)-Number(b.seat));}
export function personalDeadline(snapshot,cls,student,a){const r=sheet(snapshot,cls,'EquipmentTurns').find(r=>seat(r[0])===seat(student)&&r[1]===a),p=policy(snapshot,cls).assignments[a];if(p?.legacyLateAt&&p.legacyLateSeats?.includes(seat(student)))return {usedAt:null,dueAt:new Date(stamp(p.legacyLateAt)-1).toISOString(),source:'legacy_late'};if(!r?.[2])return {usedAt:null,dueAt:null,source:r?.[3]||null};const used=Math.max(stamp(r[2]),p?.openAt?stamp(p.openAt):0);if(!Number.isFinite(used))return {usedAt:null,dueAt:null};const due=(Math.floor((used+8*3600000)/86400000)+1)*86400000-8*3600000-1;return {usedAt:new Date(stamp(r[2])).toISOString(),dueAt:new Date(due).toISOString(),source:r[3]};}
function peerRows(snapshot,cls,student,a){return sheet(snapshot,cls,'PeerFeedback').filter(r=>seat(r[1])===seat(student)&&r[5]===a&&r[7]&&seat(r[7])!==seat(student)).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));}
function peerState(snapshot,cls,student,a){const rows=peerRows(snapshot,cls,student,a);return {rows,count:new Set(rows.map(r=>seat(r[7]))).size,signature:JSON.stringify(rows.map(r=>[r[0],r[8]]))};}
function reflectionState(snapshot,cls,student,a){const r=sheet(snapshot,cls,'Reflections').find(r=>seat(r[0])===seat(student)&&r[1]===a);if(!r)return null;const ids=json(r[5],[]),list=publicWorks(snapshot,cls),valid=ids.length>0&&ids.every(id=>list.some(w=>w.id===id&&seat(w.studentSeat)===seat(student)&&w.assignment===a));const versions=ids.map(id=>[id,list.find(w=>w.id===id)?.version||'missing']);return {changes:r[2],reason:r[3],nextStep:r[4],workIds:ids,at:r[6],version:r[7],valid,signature:JSON.stringify([r[7],versions])};}
function quality(snapshot,cls,student,a){const r=sheet(snapshot,cls,'QualityGrades').find(r=>seat(r[0])===seat(student)&&r[1]===a);return r?{feedback:r[2]===''?null:Number(r[2]),reflection:r[3]===''?null:Number(r[3]),feedbackNote:r[4],reflectionNote:r[5],peerSignature:r[6],reflectionSignature:r[7],at:r[8]}:null;}
export function assignmentGrade(snapshot,cls,student,a,now=Date.now()){
 const list=publicWorks(snapshot,cls).filter(w=>seat(w.studentSeat)===seat(student)&&w.assignment===a),grades=sheet(snapshot,cls,'WorkGrades'),p=policy(snapshot,cls),deadline=personalDeadline(snapshot,cls,student,a),isOpen=p.assignments[a]?.open!==false;
 const waiting=isOpen&&!list.length&&!deadline.dueAt,inTime=isOpen&&!list.length&&deadline.dueAt&&now<=stamp(deadline.dueAt),missing=isOpen&&!list.length&&deadline.dueAt&&now>stamp(deadline.dueAt),ownGrades=list.map(w=>{const r=grades.find(r=>r[0]===w.id),valid=!!r&&r[5]===w.version;return {...w,studentNorm:undefined,score:valid?Number(r[1]):null,note:valid?r[2]:'',previousScore:r?Number(r[1]):null,gradedAt:valid?r[3]:null};});
 const history=sheet(snapshot,cls,'SubmissionHistory').find(r=>seat(r[0])===seat(student)&&r[1]===a),first=history?stamp(history[2]):Math.min(...list.map(w=>stamp(w.createdAt)).filter(Number.isFinite));
 const lateReference=list.length?first:now,lateWeeks=deadline.dueAt&&lateReference>stamp(deadline.dueAt)?1+Math.floor((lateReference-stamp(deadline.dueAt)-1)/604800000):0,lateMultiplier=Math.pow(.7,lateWeeks);
 const completion=!isOpen||waiting||inTime?null:!list.length?0:!deadline.dueAt||first<=stamp(deadline.dueAt)?100:round(100*lateMultiplier);
 const peer=peerState(snapshot,cls,student,a),reflection=reflectionState(snapshot,cls,student,a),q=quality(snapshot,cls,student,a);
 const work=!isOpen||waiting||inTime?null:missing?0:ownGrades.every(w=>w.score!==null)?mean(ownGrades.map(w=>w.score)):null;
 const feedbackReady=peer.count>=p.feedbackRequired,feedback=feedbackReady?(q?.peerSignature===peer.signature?q.feedback:null):0;
 const reflectionReady=!!reflection?.valid,reflectionScore=reflectionReady?(q?.reflectionSignature===reflection.signature?q.reflection:null):0;
 const excluded=!isOpen||waiting||inTime;
 const feedbackValue=!isOpen?null:excluded&&!peer.rows.length?null:feedback,reflectionValue=!isOpen?null:excluded&&!reflection?null:reflectionScore;
 const pending=(!excluded&&work===null)||(feedbackReady&&feedbackValue===null)||(reflectionReady&&reflectionValue===null);
 return {assignment:a,open:isOpen,submitted:list.length,works:ownGrades,firstSubmittedAt:Number.isFinite(first)?new Date(first).toISOString():null,...deadline,waitingEquipment:waiting,status:!isOpen?'尚未開放':waiting?'等待器材':inTime?'輪用完成，今日內繳交':missing?'未繳交（遲交）':lateWeeks?'遲交':pending?'待評分':'已繳交',lateWeeks,lateMultiplier:round(lateMultiplier),components:{work,completion,feedback:feedbackValue,reflection:reflectionValue},feedbackCount:peer.count,feedbackRequired:p.feedbackRequired,feedbackReady,peerSignature:peer.signature,feedbackStatus:!feedbackReady?'互評 '+peer.count+'／'+p.feedbackRequired+' 位':feedbackValue===null?'待老師評定互評品質':'已評定',reflection,reflectionReady,reflectionStatus:!reflection?'尚未提交':!reflection.valid?'需更新反思作品連結':reflectionValue===null?'待老師評定反思':'已評定',quality:q?{feedbackNote:q.feedbackNote,reflectionNote:q.reflectionNote}:null,feedbackGiven:peer.rows.map(r=>({workId:r[0],authorSeat:r[7],strength:r[3],suggestion:r[4],at:r[6]})),pending,excluded};
}
export function gradebook(snapshot,cls,student,teacher,now=Date.now()){
 const cfg=readConfig(snapshot,cls),p=policy(snapshot,cls);return {ok:true,mode:'academic',policy:p,rows:roster(snapshot,cls).filter(s=>teacher||s.seat===seat(student)).map(st=>{
  const items=(cfg.assignments||[]).map(a=>assignmentGrade(snapshot,cls,st.seat,a,now)),open=items.filter(i=>i.open),confirmed={},components={};
  for(const key of ['work','completion','feedback','reflection']){const considered=open.filter(i=>!i.excluded||i.components[key]!==null),values=considered.map(i=>i.components[key]);confirmed[key]=mean(values.filter(v=>v!==null));components[key]=values.length&&values.every(v=>v!==null)?mean(values):null;}
  const attendanceRows=sheet(snapshot,cls,'AttendanceRecords').filter(r=>seat(r[1])===st.seat),attendanceRate=attendanceRows.length?round(100*attendanceRows.filter(r=>r[2]===true||r[2]==='true').length/attendanceRows.length):null;components.attendanceRate=attendanceRate;confirmed.attendanceRate=attendanceRate;
  const extra=round(sheet(snapshot,cls,'加扣分紀錄').filter(r=>seat(r[2])===st.seat&&!String(r[1]).includes('榮譽')).reduce((n,r)=>n+(Number(r[6])||0),0));
  const unresolved=open.some(i=>i.excluded||i.pending),total=open.length&&!unresolved&&Object.values(components).every(v=>v!==null)?round(Object.keys(WEIGHTS).reduce((sum,k)=>sum+components[k]*WEIGHTS[k],0)+extra):null;
  const provisional=Object.values(confirmed).some(v=>v!==null)?round(Object.keys(WEIGHTS).reduce((sum,k)=>sum+(confirmed[k]??0)*WEIGHTS[k],0)+extra):null;
  return {...st,items,components,confirmedComponents:confirmed,total,provisionalTotal:provisional,pendingAssignments:open.filter(i=>i.pending).length,waitingEquipment:open.filter(i=>i.waitingEquipment).length,attendance:attendanceRate,attendancePresent:attendanceRows.filter(r=>r[2]===true||r[2]==='true').length,attendanceSessions:attendanceRows.length,extra,note:'額外加扣分由加扣分總帳加總（不含舊榮譽加分）；讚數不列入成績。'};
 })};
}
function upsert(snapshot,wb,cls,name,header,row,match){const old=snapshot.sheets[pre(cls)+name]||[header];writeSheet(wb,pre(cls)+name,[old[0],...old.slice(1).filter(r=>!match(r)),row]);}
function audit(snapshot,wb,cls,kind,student,a,workId,value,actor){const name=pre(cls)+'AcademicAudit',rows=snapshot.sheets[name]||[['id','kind','seat','assignment','workId','score','at','actor']];writeSheet(wb,name,[...rows,[crypto.randomUUID(),kind,student,a,workId,value,time(),actor]]);}
function ownWork(w,student){return w&&seat(w.studentSeat)===seat(student);}
export function academicAction(action,p,cls,snapshot,wb,actor,teacher){
 const student=seat(p.studentNorm?.split('::')[0]),list=publicWorks(snapshot,cls),cfg=readConfig(snapshot,cls),pol=policy(snapshot,cls),at=time();
 if(action==='academicPolicy')return {ok:true,policy:pol};
 if(action==='academicGrades')return gradebook(snapshot,cls,student,teacher);
 if(action==='academicWork'){
  const w=list.find(w=>w.id===p.workId);if(!w)return {ok:false,error:'no_work'};
  const r=reflectionState(snapshot,cls,w.studentSeat,w.assignment),comments=sheet(snapshot,cls,'PeerFeedback').filter(r=>r[0]===w.id).map(r=>({seat:r[1],name:r[2],strength:r[3],suggestion:r[4],at:r[6],version:r[8],targetVersion:r[9]||'original'}));
  const mine=comments.find(r=>r.seat===student),privateView=teacher||ownWork(w,student),g=privateView?assignmentGrade(snapshot,cls,w.studentSeat,w.assignment):null;
  return {ok:true,discussion:discussion(snapshot,cls,w,privateView),work:{...w,studentNorm:undefined},likes:sheet(snapshot,cls,'Likes').filter(r=>r[0]===w.id).length,comments,mine:mine||null,reflection:w.revision?{changes:w.revision.changes,reason:w.revision.reason,nextStep:w.revision.nextStep}:r?.workIds.includes(w.id)?{changes:r.changes,reason:r.reason,nextStep:r.nextStep}:null,teacherGrade:privateView?g.works.find(x=>x.id===w.id):null,canReview:!!student&&!ownWork(w,student)&&!teacher};
 }
 if(action==='academicSeen'){
  const w=list.find(w=>w.id===p.workId);if(!actor||!w?.revision||w.version!==p.version)return {ok:false,error:'no_revision'};
  upsert(snapshot,wb,cls,'RevisionViews',['workId','actor','version','at'],[w.id,actor,w.version,at],r=>r[0]===w.id&&r[1]===actor);return {ok:true};
 }
 if(action==='academicFeedback'){
  const w=list.find(w=>w.id===p.workId),who=roster(snapshot,cls).find(s=>s.seat===student);if(teacher||!who||!w||ownWork(w,student))return {ok:false,error:'invalid_feedback_target'};
  if(!text(p.strength,1000)||!text(p.suggestion,1000))return {ok:false,error:'feedback_required'};
  if(p.workVersion!==undefined&&p.workVersion!==w.version)return {ok:false,error:'work_changed'};
  upsert(snapshot,wb,cls,'PeerFeedback',['workId','reviewerSeat','reviewerName','strength','suggestion','assignment','at','authorSeat','version','targetVersion'],[w.id,student,who.name,p.strength.trim(),p.suggestion.trim(),w.assignment,at,seat(w.studentSeat),crypto.randomUUID(),w.version],r=>r[0]===w.id&&r[1]===student);return {ok:true};
 }
 if(action==='academicReflection'){
  if(teacher||!student||!cfg.assignments?.includes(p.assignment)||!Array.isArray(p.workIds)||!p.workIds.length||p.workIds.length>3||new Set(p.workIds).size!==p.workIds.length||p.workIds.some(id=>!list.some(w=>w.id===id&&ownWork(w,student)&&w.assignment===p.assignment)))return {ok:false,error:'invalid_reflection'};
  if(!['changes','reason','nextStep'].every(k=>text(p[k],2000)))return {ok:false,error:'reflection_required'};
  upsert(snapshot,wb,cls,'Reflections',['seat','assignment','changes','reason','nextStep','workIds','at','version'],[student,p.assignment,p.changes.trim(),p.reason.trim(),p.nextStep.trim(),JSON.stringify(p.workIds),at,crypto.randomUUID()],r=>r[0]===student&&r[1]===p.assignment);return {ok:true};
 }
 if(action==='academicTeacherFeedback'){
  if(!teacher)return {ok:false,error:'unauthorized'};const w=list.find(w=>w.id===p.workId);if(!w||typeof p.text!=='string'||p.text.length>2000)return {ok:false,error:'invalid_feedback'};if(p.version!==w.version)return {ok:false,error:'work_changed'};
  upsert(snapshot,wb,cls,'TeacherFeedback',['workId','text','at','actor','targetVersion'],[w.id,p.text.trim(),at,actor,w.version],r=>r[0]===w.id);return {ok:true};
 }
 if(action==='academicScoreWork'){
  if(!teacher)return {ok:false,error:'unauthorized'};const w=list.find(w=>w.id===p.workId);if(!w||!score(p.score)||typeof p.note!=='string'||p.note.length>2000)return {ok:false,error:'invalid_score'};
  if(p.version!==w.version)return {ok:false,error:'work_changed'};
  upsert(snapshot,wb,cls,'WorkGrades',['workId','score','note','at','actor','version'],[w.id,p.score,p.note.trim(),at,actor,w.version],r=>r[0]===w.id);audit(snapshot,wb,cls,'作品評分',seat(w.studentSeat),w.assignment,w.id,p.score,actor);return {ok:true};
 }
 if(action==='academicAssess'){
  if(!teacher)return {ok:false,error:'unauthorized'};const target=seat(p.seat),item=assignmentGrade(snapshot,cls,target,p.assignment);if(!cfg.assignments?.includes(p.assignment)||!roster(snapshot,cls).some(s=>s.seat===target))return {ok:false,error:'no_student'};
  const old=sheet(snapshot,cls,'QualityGrades').find(r=>r[0]===target&&r[1]===p.assignment)||[target,p.assignment,'','','','','','','',''];let row=old.slice();
  for(const [key,col,noteCol,signCol,ready,signature] of [['feedbackScore',2,4,6,item.feedbackReady,peerState(snapshot,cls,target,p.assignment).signature],['reflectionScore',3,5,7,item.reflectionReady,item.reflection?.signature]]){
   if(!Object.hasOwn(p,key))continue;if(!score(p[key])||!ready)return {ok:false,error:key==='feedbackScore'?'feedback_incomplete':'reflection_incomplete'};
   if(p[key==='feedbackScore'?'peerSignature':'reflectionSignature']!==signature)return {ok:false,error:'learning_changed'};
   const note=String(p[key==='feedbackScore'?'feedbackNote':'reflectionNote']||'');if(note.length>2000)return {ok:false,error:'invalid_note'};row[col]=p[key];row[noteCol]=note.trim();row[signCol]=signature;
  }
  row[8]=at;row[9]=actor;upsert(snapshot,wb,cls,'QualityGrades',['seat','assignment','feedback','reflection','feedbackNote','reflectionNote','peerSignature','reflectionSignature','at','actor'],row,r=>r[0]===target&&r[1]===p.assignment);audit(snapshot,wb,cls,'互評／反思評定',target,p.assignment,'',JSON.stringify({feedback:row[2],reflection:row[3]}),actor);return {ok:true};
 }
 if(action==='academicSettings'){
  if(!teacher)return {ok:false,error:'unauthorized'};if(!p.assignments||typeof p.assignments!=='object'||Array.isArray(p.assignments)||Object.keys(p.assignments).some(a=>!cfg.assignments.includes(a)))return {ok:false,error:'invalid_assignment_rules'};
  const rules={};for(const a of cfg.assignments){const r=p.assignments[a];if(!r||typeof r.open!=='boolean')return {ok:false,error:'invalid_assignment_rules'};rules[a]={...pol.assignments[a],open:r.open,openAt:r.open?(pol.assignments[a]?.open===false?at:pol.assignments[a]?.openAt||at):pol.assignments[a]?.openAt||null};}
  cfg.academicPolicy={assignments:rules};writeSheet(wb,pre(cls)+'Config',[['json'],[JSON.stringify(cfg)]]);return {ok:true};
 }
 if(action==='academicTurn'){
  if(!teacher)return {ok:false,error:'unauthorized'};const target=seat(p.seat),done=p.completedAt;
  if(!cfg.assignments?.includes(p.assignment)||!roster(snapshot,cls).some(s=>s.seat===target)||!text(p.note,300)||done!==null&&(!Number.isFinite(stamp(done))||stamp(done)>Date.now()+60000))return {ok:false,error:'invalid_turn'};
  const roundId=json(snapshot.sheets[pre(cls)+'Equipment']?.[1]?.[0],{}).startedAt||'';
  upsert(snapshot,wb,cls,'EquipmentTurns',['seat','assignment','completedAt','source','roundId','updatedAt','actor','note'],[target,p.assignment,done?new Date(stamp(done)).toISOString():'',done?'manual':'manual_wait',roundId,at,actor,p.note.trim()],r=>seat(r[0])===target&&r[1]===p.assignment);audit(snapshot,wb,cls,'器材輪用修正',target,p.assignment,'',done||'等待器材',actor);return {ok:true};
 }
 if(action==='academicBindRound'){
  if(!teacher||p.assignment!==''&&!pol.assignments[p.assignment]?.open)return {ok:false,error:'assignment_not_open'};const name=pre(cls)+'Equipment',eq=json(snapshot.sheets[name]?.[1]?.[0],{});
  if(eq.startedAt&&!eq.endedAt)return {ok:false,error:'round_running'};eq.academicAssignment=p.assignment;writeSheet(wb,name,[['json'],[JSON.stringify(eq)]]);return {ok:true};
 }
 if(action==='academicRevision'){
  const w=list.find(w=>w.id===p.workId);if(teacher||!ownWork(w,student)||!text(p.savedLink,2000)||!text(p.uploadId,80)||!['changes','reason','nextStep'].every(k=>text(p[k],2000)))return {ok:false,error:'invalid_revision'};
  upsert(snapshot,wb,cls,'WorkRevisions',['workId','link','version','at','changes','reason','nextStep'],[w.id,p.savedLink,p.uploadId,at,p.changes.trim(),p.reason.trim(),p.nextStep.trim()],r=>r[0]===w.id);
  upsert(snapshot,wb,cls,'Reflections',['seat','assignment','changes','reason','nextStep','workIds','at','version'],[student,w.assignment,p.changes.trim(),p.reason.trim(),p.nextStep.trim(),JSON.stringify([w.id]),at,crypto.randomUUID()],r=>r[0]===student&&r[1]===w.assignment);
  return {ok:true,version:p.uploadId};
 }
 return null;
}
export function recordSubmission(snapshot,wb,cls,w){const s=seat(w.studentSeat),name=pre(cls)+'SubmissionHistory',old=snapshot.sheets[name]||[['seat','assignment','firstAt']];if(old.slice(1).some(r=>r[0]===s&&r[1]===w.assignment))return;writeSheet(wb,name,[...old,[s,w.assignment,new Date(stamp(w.createdAt)||Date.now()).toISOString()]]);}
export function recordEquipment(snapshot,wb,cls,state,now=Date.now(),skipTo=null){
 if(!state?.roundId||!state.assignment||!policy(snapshot,cls).assignments[state.assignment]?.open)return;
 const name=pre(cls)+'AcademicRound',old=json(snapshot.sheets[name]?.[1]?.[0],{}),same=old.roundId===state.roundId, floor=skipTo!==null?skipTo:same?Number(old.floor||0):0;
 if(!same||skipTo!==null)writeSheet(wb,name,[['json'],[JSON.stringify({roundId:state.roundId,assignment:state.assignment,floor})]]);
 if(skipTo!==null)return;
 const key=pre(cls)+'EquipmentTurns',rows=snapshot.sheets[key]||[['seat','assignment','completedAt','source','roundId','updatedAt','actor','note']];let changed=false;
 for(const x of state.segments){if(x.duration<=0||x.end<=floor||x.end>state.elapsed)continue;const current=rows.slice(1).find(r=>seat(r[0])===seat(x.seat)&&r[1]===state.assignment);if(current?.[2]||current?.[3]==='manual_wait'&&current[4]===state.roundId)continue;const at=state.completedAt(x.end);if(!Number.isFinite(at))continue;if(current)rows.splice(rows.indexOf(current),1);rows.push([seat(x.seat),state.assignment,new Date(at).toISOString(),'auto',state.roundId,new Date(now).toISOString(),'system',x.waived?'實際使用後轉讓剩餘時段':'輪值計時完成']);changed=true;}
 if(changed)writeSheet(wb,key,rows);
}

export function recordAttendance(snapshot,wb,cls,eq,now=Date.now()){
 const day=new Date(now+8*3600000).toISOString().slice(0,10),key=pre(cls)+'AttendanceRecords',old=snapshot.sheets[key]||[['day','seat','present','at']],members=(eq.groups||[]).flatMap(g=>g.members||[]),seats=new Set(members.map(m=>seat(m.seat)));
 writeSheet(wb,key,[old[0],...old.slice(1).filter(r=>r[0]!==day||!seats.has(seat(r[1]))),...members.map(m=>[day,seat(m.seat),!!m.present,new Date(now).toISOString()])]);
}
