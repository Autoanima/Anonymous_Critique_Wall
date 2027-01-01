import assert from 'node:assert/strict';
import {createWorkbook} from '../supabase/functions/classroom-api/workbook.mjs';
import {createDomain} from '../supabase/functions/classroom-api/domain.mjs';
import {academicAction,assignmentGrade,gradebook,recordEquipment,personalDeadline} from '../supabase/functions/classroom-api/academic.mjs';
import {gallery} from '../supabase/functions/classroom-api/social.mjs';
const start=Date.parse('2027-01-01T08:50:00+08:00'),now=Date.parse('2027-01-02T10:00:00+08:00'),assignment='攝影作業';
const members=[1,2,3].map(n=>({seat:String(n),name:'學生'+n,present:true}));
let snapshot={properties:{AUTH_PEPPER:'fixture'},sheets:{Config:[['json'],[JSON.stringify({className:'測試',assignments:[assignment],academicPolicy:{assignments:{[assignment]:{open:true,openAt:'2027-01-01T08:00:00+08:00'}}},attendanceBonus:{'1':{points:100}}})]],Equipment:[['json'],[JSON.stringify({groups:[{name:'A',members,order:members}],clockVersion:2,totalMinutes:30,startedAt:start,resumedAt:start,elapsedMs:0,autoPauseEnabled:true,classSchedule:[{start:'08:05',end:'08:55'},{start:'09:10',end:'10:00'},{start:'10:10',end:'11:00'},{start:'11:10',end:'12:00'},{start:'13:00',end:'13:50'},{start:'14:00',end:'14:50'},{start:'15:05',end:'15:55'}],academicAssignment:assignment})]],Submissions:[['id','name','seat','norm','code','title','link','at','assignment'],...['w1a','w1b','w2','w3'].map((id,i)=>[id,'學生'+(i<2?1:i),String(i<2?1:i),(i<2?'1':String(i))+'::學生'+(i<2?1:i),id,id,'https://example.com/'+id,start+1000,assignment])]}};
function call(action,p={},student='1',teacher=false){const wb=createWorkbook(snapshot),r=academicAction(action,{studentNorm:student+'::學生'+student,...p},'',snapshot,wb,teacher?'teacher|school':'student||'+student,teacher);snapshot={...snapshot,sheets:{...snapshot.sheets,...wb.changes()}};return r;}
function grade(id,n){assert(call('academicScoreWork',{workId:id,version:'original',score:n,note:'具體回饋'},'1',true).ok);}
function feedback(student,id){assert(call('academicFeedback',{workId:id,strength:'構圖能夠引導視線',suggestion:'下次嘗試調整曝光補償以保留亮部'},student).ok);}
function reflect(student,ids){assert(call('academicReflection',{assignment,workIds:ids,changes:'調整曝光與構圖',reason:'依同學回饋保留亮部',nextStep:'再比較不同測光方式'},student).ok);}
function assess(student){const it=assignmentGrade(snapshot,'',student,assignment,now);assert(call('academicAssess',{seat:student,assignment,feedbackScore:80,reflectionScore:90,peerSignature:it.peerSignature,reflectionSignature:it.reflection.signature,feedbackNote:'建議具體',reflectionNote:'能連結改變與結果'},'1',true).ok);}
assert.equal(assignmentGrade(snapshot,'','4',assignment,now).status,'等待器材');assert.equal(assignmentGrade(snapshot,'','4',assignment,now).components.completion,null);
grade('w1a',80);grade('w1b',100);grade('w2',90);grade('w3',85);
feedback('1','w2');feedback('1','w3');feedback('2','w1a');feedback('2','w3');reflect('1',['w1a','w1b']);reflect('2',['w2']);assess('1');assess('2');
assert.equal(gradebook(snapshot,'','1',false,now).rows[0].total,91);assert.equal(gradebook(snapshot,'','2',false,now).rows[0].total,91);
assert.equal(gradebook(snapshot,'','1',false,now).rows.length,1);assert.equal(gradebook(snapshot,'','1',false,now).rows[0].components.work,90);
snapshot.sheets.Likes=[['workId','actor'],...Array.from({length:100},(_,i)=>['w1a','student|X|'+i])];assert.equal(gradebook(snapshot,'','1',false,now).rows[0].total,91);
assert.equal(academicAction('academicWork',{workId:'w1a'},'',snapshot,createWorkbook(snapshot),'',false).teacherGrade,null);
assert.equal(call('academicScoreWork',{workId:'w2',version:'original',score:100,note:''},'1').error,'unauthorized');
assert.equal(call('academicScoreWork',{workId:'w1a',version:'original',score:101,note:''},'1',true).error,'invalid_score');
assert.equal(call('academicFeedback',{workId:'w1a',strength:'自評',suggestion:'自評'},'1').error,'invalid_feedback_target');
feedback('1','w2');assert.equal(assignmentGrade(snapshot,'','1',assignment,now).components.feedback,null);assert.equal(gradebook(snapshot,'','1',false,now).rows[0].total,null);assess('1');
assert(call('academicRevision',{workId:'w1a',savedLink:'https://example.com/revised',uploadId:'revision-v1',changes:'調暗亮部',reason:'避免過曝',nextStep:'使用直方圖'},'1').ok);
let it=assignmentGrade(snapshot,'','1',assignment,now);assert.equal(it.works.length,2);assert.equal(it.components.work,null);assert.equal(it.works.find(w=>w.id==='w1a').previousScore,80);assert.equal(it.components.reflection,null);
assert.equal(call('academicScoreWork',{workId:'w1a',version:'original',score:90,note:''},'1',true).error,'work_changed');
assert.equal(gallery(snapshot,'','student||2').rows.find(w=>w.id==='w1a').revisionSeen,false);assert(call('academicSeen',{workId:'w1a',version:'revision-v1'},'2').ok);assert.equal(gallery(snapshot,'','student||2').rows.find(w=>w.id==='w1a').revisionSeen,true);
assert.equal(call('academicScoreWork',{workId:'w1a',version:'revision-v1',score:90,note:'修改後亮部保留更好'},'1',true).ok,true);
const wb=createWorkbook(snapshot),domain=createDomain(wb.services,{backup(){}}),state=domain.equipmentState('',now);assert.equal(new Date(state.completedAt(10*60000)).toISOString(),'2027-01-01T01:15:00.000Z');recordEquipment(snapshot,wb,'',state,now);snapshot={...snapshot,sheets:{...snapshot.sheets,...wb.changes()}};
assert.equal(personalDeadline(snapshot,'','1',assignment).dueAt,'2027-01-01T15:59:59.999Z');
const missing=structuredClone(snapshot);missing.sheets.Submissions=[snapshot.sheets.Submissions[0],...snapshot.sheets.Submissions.slice(1).filter(r=>r[2]!=='3')];assert.equal(assignmentGrade(missing,'','3',assignment,Date.parse('2027-01-01T23:59:59+08:00')).status,'輪用完成，今日內繳交');assert.equal(assignmentGrade(missing,'','3',assignment,Date.parse('2027-01-02T00:00:00+08:00')).status,'缺交');
const late=structuredClone(snapshot);late.sheets.SubmissionHistory=[['seat','assignment','firstAt'],['1',assignment,'2027-01-02T00:00:00+08:00']];assert.equal(assignmentGrade(late,'','1',assignment,now).components.completion,70);
const seekSnap=structuredClone(snapshot);seekSnap.sheets.EquipmentTurns=[['seat','assignment','at','source','roundId']];const seekWb=createWorkbook(seekSnap);recordEquipment(seekSnap,seekWb,'',state,now,20*60000);const advanced={...seekSnap,sheets:{...seekSnap.sheets,...seekWb.changes()}},finalWb=createWorkbook(advanced);recordEquipment(advanced,finalWb,'',{...state,segments:[{seat:'1',duration:10,end:10,waived:true},{seat:'2',duration:1,end:30*60000,waived:false}]},now);assert(!finalWb.changes().EquipmentTurns?.slice(1).some(r=>r[0]==='1'));
console.log('PASS: 60/20/10/10, multi-work mean, zero like/attendance grade impact, private grades, score bounds, peer quality/revision invalidation, per-viewer seen state, timetable-aware completion, personal midnight, late 70, no equipment penalty, and seek/waiver protection.');
