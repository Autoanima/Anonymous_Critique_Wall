const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const listeners={},window={},document={addEventListener(type,fn){listeners[type]=fn;}},calls=[];
let teacher=true,fail=false,invalidated=0;
const rows=['w1','w2'].map(id=>({id,studentSeat:'1',studentName:'學生',assignment:'作業',likes:0,revisionVersion:null,discussion:{grade:{score:90,note:'原評語'}}}));
const ctx=vm.createContext({window,document,localStorage:{getItem:()=> '0'},queueMicrotask,FormData:class{constructor(f){this.fields=f.fields;}get(k){return this.fields[k];}}});
vm.runInContext(fs.readFileSync('teacher-score-picker.js','utf8'),ctx);
vm.runInContext(fs.readFileSync('social-ui.js','utf8'),ctx);
const ui=window.SocialUI.create({classId:()=>'',identity:()=>'',teacher:()=>teacher,teacherPass:()=> 'fixture',className:()=> '測試',image:()=>'<img>',render(){},notify(){},onGradeSaved(){invalidated++;},async request(action,p){calls.push({action,p});if(action==='academicScoreWork')return fail?{ok:false,error:'work_changed'}:{ok:true};if(action==='publicClasses')return {classes:[{id:'',name:'測試'}]};return {rows:structuredClone(rows),assignments:['作業']};}});
function form(id,score,note){const button={disabled:false,isConnected:true},status={textContent:''};const f={dataset:{socialTeacherScore:id,version:'original'},fields:{score,note},matches:()=>true,hasAttribute:k=>k==='data-social-teacher-score',querySelector:k=>k==='[type=submit]'?button:k==='[role=status]'?status:{value:k==='[name=score]'?score:note}};return f;}
(async()=>{
 await ui.load();let html=ui.galleryHtml();assert(html.includes('data-social-teacher-score="w1"'));assert(html.includes('value="90"'));assert(!html.includes('wall-peer-list'));
 const draft=form('w2','83','另一張尚未儲存');listeners.input({target:{closest:()=>draft}});
 await listeners.submit({target:form('w1','87','照片層次清楚'),preventDefault(){}});
 const saved=calls.find(c=>c.action==='academicScoreWork');assert.equal(saved.p.score,87);assert.equal(saved.p.note,'照片層次清楚');assert.equal(saved.p.version,'original');assert.equal(invalidated,1);
 html=ui.galleryHtml();assert(html.includes('已儲存'));assert(html.includes('value="83"'));assert(html.includes('另一張尚未儲存'));
 fail=true;await listeners.submit({target:draft,preventDefault(){}});assert(ui.galleryHtml().includes('另一張尚未儲存'));
 teacher=false;ui.syncContext();await ui.load();assert(!ui.galleryHtml().includes('data-social-teacher-score="'));
 console.log('PASS: inline teacher grading works with feedback hidden, saves correct version, preserves other-card drafts and failed saves, and hides editor for students.');
})().catch(e=>{console.error(e);process.exitCode=1;});
