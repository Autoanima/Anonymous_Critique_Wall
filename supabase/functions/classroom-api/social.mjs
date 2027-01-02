// Public authors, authenticated one-person-one-like, and owner-curated portfolios.
export const OVERFLOW_DEADLINE='2027-01-15T00:00:00+08:00';
const prefix=c=>c?c+'_':'';
const canonical=a=>String(a??'').trim();
export function readConfig(snapshot,cls){try{return JSON.parse(snapshot.sheets[prefix(cls)+'Config'][1][0]);}catch{return {};}}
export function workRotation(snapshot,cls,id,version='original'){const row=(snapshot.sheets[prefix(cls)+'WorkRotations']||[]).slice(1).find(r=>r[0]===id&&r[2]===version);return row&&[0,90,180,270].includes(Number(row[1]))?Number(row[1]):0;}
export function works(snapshot,cls){return (snapshot.sheets[prefix(cls)+'Submissions']||[]).slice(1).filter(r=>r[0]).map(r=>({id:r[0],studentName:r[1],studentSeat:r[2],studentNorm:r[3],workCode:r[4],title:r[5],driveLink:r[6],createdAt:r[7],assignment:r[8]||'',rotation:workRotation(snapshot,cls,r[0])}));}
export function classStudentCount(snapshot,cls){const seats=new Set(),simulation=readConfig(snapshot,cls).simulation,add=v=>{const s=String(v??'').normalize('NFKC').trim().replace(/^0+(?=\d)/,'');if(s&&(simulation||!['99','100','101','102','103'].includes(s)))seats.add(s);};try{JSON.parse(snapshot.sheets[prefix(cls)+'Equipment']?.[1]?.[0]||'{}').groups?.forEach(g=>g.members?.forEach(m=>add(m.seat)));}catch{}works(snapshot,cls).forEach(w=>add(w.studentSeat));(snapshot.sheets[prefix(cls)+'Accounts']||[]).slice(1).forEach(r=>add(r[0]));return seats.size;}
export function honorRanking(rows,assignment,studentCount){
 const stamp=w=>{const v=String(w.createdAt??''),n=v.trim()?Number(v):NaN,d=Number.isFinite(n)?n:Date.parse(v);return Number.isFinite(d)?d:Number.MAX_SAFE_INTEGER;},byVotes=(a,b)=>b.likes-a.likes||stamp(a)-stamp(b)||String(a.id).localeCompare(String(b.id));
 const works=rows.filter(w=>w.assignment===assignment&&!w.returned),totalLikes=works.reduce((n,w)=>n+w.likes,0),representatives=new Map();
 works.filter(w=>w.recommended||totalLikes>=3&&w.likes>0).sort((a,b)=>Number(!!b.recommended)-Number(!!a.recommended)||byVotes(a,b)).forEach(w=>{const key=String(w.studentSeat??w.studentName).normalize('NFKC').trim().replace(/^0+(?=\d)/,'');if(!representatives.has(key))representatives.set(key,w);});
 const ranked=[...representatives.values()].sort((a,b)=>Number(!!b.recommended)-Number(!!a.recommended)||byVotes(a,b)),limit=Math.max(3,Math.ceil(studentCount/2));
 return {assignment,totalLikes,studentCount,limit,eligibleCount:ranked.length,top:ranked.slice(0,limit).map((w,i)=>({...w,rank:i+1}))};
}
export function visibility(snapshot,cls){const list=works(snapshot,cls),count=new Map();list.forEach(w=>{const k=w.studentNorm+'|'+w.assignment;count.set(k,(count.get(k)||0)+1);});return new Map((snapshot.sheets[prefix(cls)+'Visibility']||[]).slice(1).map(r=>{const w=list.find(w=>w.id===r[0]),withinLimit=w&&(count.get(w.studentNorm+'|'+w.assignment)||0)<=3;return [r[0],{visible:withinLimit||r[1]===true,deleteAfter:withinLimit?null:r[2]||null}];}));}
export function discussion(snapshot,cls,w,privateView=false){
 const pre=prefix(cls),revision=(snapshot.sheets[pre+'WorkRevisions']||[]).slice(1).find(r=>r[0]===w.id),version=revision?.[2]||'original',grade=(snapshot.sheets[pre+'WorkGrades']||[]).slice(1).find(r=>r[0]===w.id),teacher=(snapshot.sheets[pre+'TeacherFeedback']||[]).slice(1).find(r=>r[0]===w.id);
 return {teacher:teacher?{text:teacher[1],at:teacher[2],version:teacher[4],current:teacher[4]===version}:null,peers:(snapshot.sheets[pre+'PeerFeedback']||[]).slice(1).filter(r=>r[0]===w.id).map(r=>({seat:r[1],name:r[2],strength:r[3],suggestion:r[4],at:r[6],targetVersion:r[9]||'original'})),grade:privateView&&grade?{score:grade[5]===version?Number(grade[1]):null,note:grade[2],current:grade[5]===version}:null};
}
export function gallery(snapshot,cls,actor='',includeReturned=false){
 const v=visibility(snapshot,cls),likes=(snapshot.sheets[prefix(cls)+'Likes']||[]).slice(1),cfg=readConfig(snapshot,cls),revisions=(snapshot.sheets[prefix(cls)+'WorkRevisions']||[]).slice(1),seen=(snapshot.sheets[prefix(cls)+'RevisionViews']||[]).slice(1);
 return {ok:true,mode:'likes',classId:cls,className:cfg.className||cls,studentCount:classStudentCount(snapshot,cls),assignments:cfg.assignments||[],rows:works(snapshot,cls).filter(w=>(cfg.simulation||String(w.studentSeat)!=='99')&&v.get(w.id)?.visible!==false&&(includeReturned||!cfg.returnedByWork?.[w.workCode])).map(w=>{const list=likes.filter(r=>r[0]===w.id),r=revisions.find(r=>r[0]===w.id);return {...w,rotation:workRotation(snapshot,cls,w.id,r?.[2]||'original'),originalLink:w.driveLink,driveLink:r?r[1]:w.driveLink,revised:!!r,revisionVersion:r?.[2]||null,revisedAt:r?.[3]||null,revisionSeen:!!actor&&!!r&&seen.some(s=>s[0]===w.id&&s[1]===actor&&s[2]===r[2]),studentNorm:undefined,discussion:discussion(snapshot,cls,w,includeReturned||actor==='student|'+cls+'|'+String(w.studentSeat).replace(/^0+/,'')),returned:cfg.returnedByWork?.[w.workCode]||null,recommended:cfg.recommendedByAssignment?.[w.assignment]?.workId===w.id,likes:list.length,dismissed:!!actor&&(snapshot.sheets[prefix(cls)+'Dismissed']||[]).slice(1).some(r=>r[0]===w.id&&r[1]===actor),liked:!!actor&&list.some(r=>r[1]===actor)};}).sort((a,b)=>b.likes-a.likes||String(a.createdAt).localeCompare(String(b.createdAt))||String(a.id).localeCompare(String(b.id)))};
}
export function honors(snapshot,cls){const g=gallery(snapshot,cls);return {ok:true,mode:'likes',items:g.assignments.map(a=>honorRanking(g.rows,a,g.studentCount))};}
export function writeSheet(wb,name,rows){const book=wb.services.SpreadsheetApp.getActiveSpreadsheet(),sh=book.getSheetByName(name)||book.insertSheet(name);sh.clear();if(rows.length){const n=Math.max(...rows.map(r=>r.length));sh.getRange(1,1,rows.length,n).setValues(rows.map(r=>Array.from({length:n},(_,i)=>r[i]??'')));}}
export function socialAction(action,p,cls,snapshot,wb,actor,teacher){
 const target=String(p.galleryClass??cls),g=()=>gallery(snapshot,target,actor,teacher&&target===cls);
 if(action==='socialGallery')return g();
 if(action==='socialHonors')return honors(snapshot,target);
 if(action==='socialRotate'){
  const w=works(snapshot,cls).find(w=>w.id===p.workId);
  if(target!==cls||!w||teacher||actor!=='student|'+cls+'|'+String(w.studentSeat).replace(/^0+/,'')||w.studentNorm!==p.studentNorm)return {ok:false,error:'auth'};
  const version=(snapshot.sheets[prefix(cls)+'WorkRevisions']||[]).slice(1).find(r=>r[0]===w.id)?.[2]||'original';
  if(p.version!==version)return {ok:false,error:'version_changed'};
  if(!Number.isInteger(p.degrees)||![0,90,180,270].includes(p.degrees))return {ok:false,error:'invalid_rotation'};
  const name=prefix(cls)+'WorkRotations',rows=(snapshot.sheets[name]||[['workId','degrees','version','at']]).filter((r,i)=>!i||r[0]!==w.id||r[2]!==version);rows.push([w.id,p.degrees,version,new Date().toISOString()]);writeSheet(wb,name,rows);return {ok:true,degrees:p.degrees};
 }
 if(action==='socialDismiss'){
  if(!actor)return {ok:false,error:'auth'};const w=g().rows.find(w=>w.id===p.workId);if(!w)return {ok:false,error:'no_work'};
  if(p.dismissed!==undefined&&typeof p.dismissed!=='boolean')return {ok:false,error:'invalid_dismiss'};
  const name=prefix(target)+'Dismissed',rows=(snapshot.sheets[name]||[['workId','actor','at']]).filter((r,i)=>!i||r[0]!==w.id||r[1]!==actor);if(p.dismissed!==false)rows.push([w.id,actor,new Date().toISOString()]);writeSheet(wb,name,rows);return {ok:true,dismissed:p.dismissed!==false};
 }
 if(action==='socialLike'){
  if(!actor)return {ok:false,error:'auth'};
  const w=g().rows.find(w=>w.id===p.workId);if(!w)return {ok:false,error:'no_work'};
  if(actor==='student|'+target+'|'+String(w.studentSeat).replace(/^0+/,''))return {ok:false,error:'own_work'};
  if(typeof p.liked!=='boolean')return {ok:false,error:'invalid_like'};
  const name=prefix(target)+'Likes',old=snapshot.sheets[name]||[['workId','actor','createdAt']],rows=old.filter((r,i)=>!i||r[0]!==w.id||r[1]!==actor);
  if(p.liked)rows.push([w.id,actor,new Date().toISOString()]);
  writeSheet(wb,name,rows);return {ok:true,liked:p.liked,likes:rows.slice(1).filter(r=>r[0]===w.id).length};
 }
 if(action==='socialModerate'){
  if(!teacher||target!==cls)return {ok:false,error:'unauthorized'};
  const w=works(snapshot,cls).find(w=>w.id===p.workId);if(!w)return {ok:false,error:'no_work'};
  const cfg=readConfig(snapshot,cls),at=new Date().toISOString();
  if(p.mode==='recommend'){if(cfg.returnedByWork?.[w.workCode])return {ok:false,error:'returned_work'};cfg.recommendedByAssignment=cfg.recommendedByAssignment||{};if(p.enabled===false)delete cfg.recommendedByAssignment[w.assignment];else cfg.recommendedByAssignment[w.assignment]={workId:w.id,at,actor};}
  else if(p.mode==='return'||p.mode==='restore'){if(typeof p.reason!=='string'||!p.reason.trim()||p.reason.length>1000)return {ok:false,error:'reason_required'};cfg.returnedByWork=cfg.returnedByWork||{};if(p.mode==='restore')delete cfg.returnedByWork[w.workCode];else{cfg.returnedByWork[w.workCode]={reason:p.reason.trim(),at};if(cfg.recommendedByAssignment?.[w.assignment]?.workId===w.id)delete cfg.recommendedByAssignment[w.assignment];}}
  else return {ok:false,error:'invalid_action'};
  writeSheet(wb,prefix(cls)+'Config',[['json'],[JSON.stringify(cfg)]]);const k=prefix(cls)+'ModerationLog',rows=snapshot.sheets[k]||[['workId','action','at','actor','reason']];writeSheet(wb,k,[...rows,[w.id,p.mode,at,actor,p.reason||'']]);return {ok:true};
 }
 if(action==='socialPortfolio'){
  const v=visibility(snapshot,cls);return {ok:true,deadline:OVERFLOW_DEADLINE,submissions:works(snapshot,cls).filter(w=>w.studentNorm===p.studentNorm).map(w=>({...w,returned:readConfig(snapshot,cls).returnedByWork?.[w.workCode]||null,discussion:discussion(snapshot,cls,w,true),...(v.get(w.id)||{visible:true,deleteAfter:null})}))};
 }
 if(action==='socialSelect'){
  const mine=works(snapshot,cls).filter(w=>w.studentNorm===p.studentNorm&&canonical(w.assignment)===canonical(p.assignment)),ids=p.ids;
  if(!Array.isArray(ids)||!ids.length||ids.length>3||new Set(ids).size!==ids.length||ids.some(id=>!mine.some(w=>w.id===id)))return {ok:false,error:'invalid_selection'};
  if(Date.now()>=Date.parse(OVERFLOW_DEADLINE))return {ok:false,error:'selection_closed'};
  const name=prefix(cls)+'Visibility',rows=(snapshot.sheets[name]||[['workId','visible','deleteAfter']]).filter((r,i)=>!i||!mine.some(w=>w.id===r[0]));
  mine.forEach(w=>rows.push([w.id,ids.includes(w.id),ids.includes(w.id)?'':OVERFLOW_DEADLINE]));writeSheet(wb,name,rows);return {ok:true};
 }
 if(action==='socialAnnouncements')return {ok:true,announcements:[...((snapshot.sheets.GlobalAnnouncements||[]).slice(1)),...((snapshot.sheets[prefix(cls)+'Announcements']||[]).slice(1))].map(r=>({id:r[0],text:r[1],at:r[2]})).sort((a,b)=>String(b.at).localeCompare(String(a.at)))};
 if(action==='socialAnnounce'){
  if(!teacher)return {ok:false,error:'unauthorized'};
  const text=String(p.text||'').trim();if(!text||text.length>3000)return {ok:false,error:'invalid_announcement'};
  const name=prefix(cls)+'Announcements',rows=snapshot.sheets[name]||[['id','text','createdAt']];writeSheet(wb,name,[rows[0],...rows.slice(1),[crypto.randomUUID(),text,new Date().toISOString()]]);return {ok:true};
 }
 if(action==='socialLearning'){
  const cfg=readConfig(snapshot,cls),g=gallery(snapshot,cls),all=works(snapshot,cls),eq=(()=>{try{return JSON.parse(snapshot.sheets[prefix(cls)+'Equipment'][1][0]);}catch{return {};}})(),students=new Map();
  (eq.groups||[]).flatMap(g=>g.members||[]).forEach(m=>students.set(String(Number(m.seat)),{seat:m.seat,name:m.name}));
  all.forEach(w=>students.set(String(Number(w.studentSeat)),{seat:w.studentSeat,name:w.studentName}));
  const rows=[...students.values()].filter(st=>(cfg.simulation||String(st.seat)!=='99')&&(teacher||String(Number(st.seat))===String(Number(p.studentNorm.split('::')[0])))).map(st=>({seat:st.seat,name:st.name,items:(cfg.assignments||[]).map(a=>{const list=g.rows.filter(w=>Number(w.studentSeat)===Number(st.seat)&&w.assignment===a);return {assignment:a,submitted:list.length,averageLikes:list.length?Math.round(list.reduce((s,w)=>s+w.likes,0)/list.length*100)/100:0,status:list.length?'已繳交':'缺交',score:null};}),attendance:Math.round(Number(cfg.attendanceBonus?.[String(Number(st.seat))]?.points||0)*.5*100)/100,total:null}));
  return {ok:true,mode:'likes',rows,note:'學期配分尚未設定。讚數不直接換算成學期成績；同一作業多件作品取平均，不累加。'};
 }
 return null;
}
