const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const window={},document={addEventListener(){},querySelectorAll(){return [];}},context=vm.createContext({window,document,setInterval(){},queueMicrotask});
vm.runInContext(fs.readFileSync('academic-ui.js','utf8'),context);
let teacher=false,pendingResolve=null;
const student={seat:'1',name:'SELF',components:{},total:91,waitingEquipment:0,pendingAssignments:0},other={...student,seat:'2',name:'OTHER_PRIVATE'};
const ui=window.AcademicUI.create({classId:()=>'',identity:()=> '1::self',teacher:()=>teacher,teacherPass:()=> 'fixture',render(){},request:()=>pendingResolve?new Promise(r=>{pendingResolve=r;}):Promise.resolve({ok:true,policy:{},rows:teacher?[student,other]:[student]})});
(async()=>{
 await ui.loadGrades();assert(!ui.learningHtml().includes('OTHER_PRIVATE'));
 teacher=true;ui.syncContext();await ui.loadGrades();assert(ui.learningHtml().includes('OTHER_PRIVATE'));
 teacher=false;ui.syncContext();assert(!ui.learningHtml().includes('OTHER_PRIVATE'));await ui.loadGrades();
 teacher=true;ui.syncContext();pendingResolve=()=>{};const oldRequest=ui.loadGrades();const resolveOld=pendingResolve;
 teacher=false;ui.syncContext();resolveOld({ok:true,policy:{},rows:[student,other]});await oldRequest;
 assert(!ui.learningHtml().includes('OTHER_PRIVATE'));
 console.log('PASS: grade cache changes with teacher/student identity and ignores late privileged responses.');
})().catch(e=>{console.error(e);process.exitCode=1;});
