import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createWorkbook} from '../supabase/functions/classroom-api/workbook.mjs';
import {createDomain} from '../supabase/functions/classroom-api/domain.mjs';
import {setupSimulation,validSimulationToken,simulationPhotoLink} from '../supabase/functions/classroom-api/simulation.mjs';
import {directory} from '../supabase/functions/classroom-api/administration.ts';
import {gallery} from '../supabase/functions/classroom-api/social.mjs';
import {gradebook} from '../supabase/functions/classroom-api/academic.mjs';
const pass='FixtureTeacher123',now=Date.now(),config={className:'正式班級',teacherPasscode:pass,assignments:['作業'],features:{groupEquipment:false,equipmentReturn:false}},initial={revision:0,properties:{AUTH_PEPPER:'fixture-pepper'},sheets:{Config:[['json'],[JSON.stringify(config)]],Submissions:[['id','name','seat','norm','code','title','link','createdAt','assignment']]}};
const wb=createWorkbook(initial),result=setupSimulation(initial,wb,'',pass,now),snapshot={...initial,sheets:{...initial.sheets,...wb.changes()}},app=createDomain(createWorkbook(snapshot).services);
assert.equal(result.accounts.length,5);assert.deepEqual(directory(snapshot).map(c=>c.id),['']);assert(validSimulationToken(snapshot,result.classId,result.simulationToken));assert(!validSimulationToken(snapshot,result.classId,result.assetToken));assert(validSimulationToken(snapshot,result.classId,result.assetToken,'photo'));assert(!validSimulationToken(snapshot,result.classId,result.simulationToken,'session',now+13*3600000));assert(!validSimulationToken(snapshot,'',result.simulationToken));
for(const {seat,name} of result.accounts){const pwHash=createHash('sha256').update('crit-v1|'+seat+'|'+pass.toUpperCase()).digest('hex'),login=app.run('login',{seat,pwHash},result.classId);assert(login.ok,seat+' must use normal password login');assert(app.authorize('getMySubmissions',{studentNorm:seat+'::'+name,token:login.token},result.classId));}
assert.equal(app.run('equipmentGet',{},result.classId).equipment.groups[0].members.length,5);assert.equal(gradebook(snapshot,result.classId,'99',false).rows[0].seat,'99');
snapshot.sheets[result.classId+'_Submissions']=[initial.sheets.Submissions[0],['simwork','教師測試','99','99::教師測試','s99','測試','https://example.com/p',now,'作業']];assert.equal(gallery(snapshot,result.classId).rows.length,1);assert.equal(gallery(snapshot,'').rows.length,0);
const link=simulationPhotoLink(snapshot,result.classId,'https://example.com/functions/v1/classroom-api?action=photo&id=fixture');assert.equal(new URL(link).searchParams.get('simClass'),result.classId);assert(validSimulationToken(snapshot,result.classId,new URL(link).searchParams.get('simAsset'),'photo'));
assert.equal(JSON.parse(initial.sheets.Config[1][0]).features.groupEquipment,false);assert.equal(JSON.parse(snapshot.sheets[result.classId+'_Config'][1][0]).features.groupEquipment,true);
console.log('PASS: 99–103 normal password/token login, private group and grading, hidden directory and production isolation, expiring session vs photo scope, and source feature independence.');
