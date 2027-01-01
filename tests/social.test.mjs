import assert from 'node:assert/strict';
import {createWorkbook} from '../supabase/functions/classroom-api/workbook.mjs';
import {socialAction,gallery,honors,works} from '../supabase/functions/classroom-api/social.mjs';
import {purgeOverflow} from '../supabase/functions/classroom-api/overflow.ts';
const config=[['json'],[JSON.stringify({className:'甲',assignments:['作業'],attendanceBonus:{}})]],rows=[['id','name','seat','norm','code','title','link','at','assignment'],['w1','甲','1','1::甲','c1','第一件','https://example.com/a','1','作業'],['w2','甲','1','1::甲','c2','第二件','https://example.com/b','2','作業'],['w3','甲','1','1::甲','c3','第三件','https://example.com/c','3','作業'],['w4','甲','1','1::甲','c4','隱藏','https://example.com/d','4','作業']];
let snapshot={properties:{},sheets:{Config:config,Submissions:rows,Visibility:[['workId','visible','deleteAfter'],['w1',true,''],['w2',true,''],['w3',true,''],['w4',false,'2027-01-15T00:00:00+08:00']],B_Config:config,B_Submissions:[rows[0],['wb','乙','2','2::乙','b','跨班作品','https://example.com/e','1','作業']]}};
function call(action,p={},cls='',actor='student||1',teacher=false){const wb=createWorkbook(snapshot),r=socialAction(action,p,cls,snapshot,wb,actor,teacher);snapshot={...snapshot,sheets:{...snapshot.sheets,...wb.changes()}};return r;}
assert.equal(gallery(snapshot,'').rows.length,3);assert.equal(gallery(snapshot,'').rows[0].studentName,'甲');assert(!JSON.stringify(gallery(snapshot,'')).includes('1::甲'));
assert.equal(call('socialLike',{workId:'w1',liked:true}).error,'own_work');
assert.equal(call('socialLike',{workId:'w4',liked:true},'','student|B|2').error,'no_work');
for(const actor of ['student|B|2','student||2','teacher|']){assert(call('socialLike',{workId:'w1',liked:true},'',actor).ok);call('socialLike',{workId:'w1',liked:true},'',actor);}
assert.equal(gallery(snapshot,'').rows[0].likes,3);assert.equal(honors(snapshot,'').items[0].top.length,1);
const l=call('socialLearning',{studentNorm:'1::甲'});assert.equal(l.rows[0].items[0].averageLikes,1);assert.equal(l.rows[0].total,null);
call('socialLike',{galleryClass:'B',workId:'wb',liked:true});assert.equal(gallery(snapshot,'B').rows[0].likes,1);
assert.equal(call('socialSelect',{studentNorm:'1::甲',assignment:'作業',ids:['w1','w2','w3','w4']}).error,'invalid_selection');
assert(call('socialSelect',{studentNorm:'1::甲',assignment:'作業',ids:['w2','w3','w4']}).ok);assert(!gallery(snapshot,'').rows.some(w=>w.id==='w1'));assert.equal(works(snapshot,'').length,4);
call('socialAnnounce',{text:'<script>alert(1)</script>'},'','teacher|',true);assert.equal(call('socialAnnouncements').announcements.length,1);
let removed=0;await purgeOverflow(snapshot,{deleted:[],db:async()=>[],rpc:async()=>{throw Error('early cleanup');},drive:async()=>{throw Error('early drive');},photos:{remove:async()=>removed++}});assert.equal(removed,0);
console.log('PASS: public authors, hidden exclusion, one-like idempotency, cross-class likes, own-like refusal, three-like honors, average including zero-like works, max-three owner selection and no early purge.');
