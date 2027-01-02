import assert from 'node:assert/strict';
import {createWorkbook} from '../supabase/functions/classroom-api/workbook.mjs';
import {socialAction,gallery} from '../supabase/functions/classroom-api/social.mjs';
let snapshot={properties:{},sheets:{Config:[['json'],['{}']],Submissions:[['id','name','seat','norm','code','title','link','at','assignment'],['w','作者','1','1::作者','code','','https://example.test/photo',1,'作業']]}};
function call(p,actor='student||2'){const wb=createWorkbook(snapshot),r=socialAction('socialDismiss',{workId:'w',...p},'',snapshot,wb,actor,false);snapshot={...snapshot,sheets:{...snapshot.sheets,...wb.changes()}};return r;}
assert.equal(call({dismissed:false},'').error,'auth');assert.equal(call({dismissed:'false'}).error,'invalid_dismiss');
assert(call({}).dismissed);assert(call({},'student||3').dismissed);assert(gallery(snapshot,'','student||2').rows[0].dismissed);
assert.equal(call({dismissed:false}).dismissed,false);assert(!gallery(snapshot,'','student||2').rows[0].dismissed);assert(gallery(snapshot,'','student||3').rows[0].dismissed,'undo cannot change another student\'s dismissal');
assert.equal(call({dismissed:false}).dismissed,false,'undo is idempotent');
console.log('PASS: authenticated, per-person dismissal undo; other students unaffected and repeated undo is safe.');
