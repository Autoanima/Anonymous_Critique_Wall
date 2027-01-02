import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {readConfig,writeSheet} from './social.mjs';
export const SIMULATION_SEATS=['99','100','101','102','103'];
const mac=(s,m)=>createHmac('sha256',s.properties.AUTH_PEPPER).update(m).digest('hex');
export const isSimulation=(s,c)=>readConfig(s,c).simulation===true;
export function simulationToken(s,c,kind='session',now=Date.now()){
 const exp=now+12*3600000,cfg=readConfig(s,c);return exp+'.'+mac(s,'simulation|'+kind+'|'+c+'|'+exp+'|'+cfg.simulationOwnerDigest);
}
export function validSimulationToken(s,c,token,kind='session',now=Date.now()){
 if(!isSimulation(s,c))return false;const [exp,sig]=String(token||'').split('.');if(!sig||!/^[0-9a-f]{64}$/.test(sig)||Number(exp)<=now||Number(exp)>now+12*3600000+60000)return false;
 const expected=mac(s,'simulation|'+kind+'|'+c+'|'+exp+'|'+readConfig(s,c).simulationOwnerDigest);return timingSafeEqual(Buffer.from(sig),Buffer.from(expected));
}
export function simulationPhotoLink(s,c,link){if(!isSimulation(s,c)||!String(link).includes('classroom-api?action=photo&'))return link;const u=new URL(link);u.searchParams.set('simClass',c);u.searchParams.set('simAsset',simulationToken(s,c,'photo'));return u.toString();}
export function setupSimulation(snapshot,wb,source,pass,now=Date.now()){
 const original=readConfig(snapshot,source),digest=mac(snapshot,'simulation-owner|'+pass),id='sim'+createHash('sha256').update(source+'|'+digest).digest('hex').slice(0,9),pre=id+'_';
 const existing=readConfig(snapshot,id);if(existing.className&&!existing.simulation)throw Error('simulation_conflict');
 if(!existing.simulation){
  const cfg={...original,criteria:[],assignmentCriteria:{},className:(original.className||'本班')+' · 私人模擬',simulation:true,simulationSource:source,simulationOwnerDigest:digest,teacherPasscode:pass,managedPasswords:true,passwordResetSeats:{},attendanceBonus:{},bonusByWork:{},returnedByWork:{},recommendedByAssignment:{},awardsByWork:{},bonusNotes:{},teacherScoresByWork:{},topicFitByWork:{},flaggedReviewers:{},features:{groupEquipment:true,equipmentReturn:true},academicPolicy:{assignments:Object.fromEntries((original.assignments||[]).map(a=>[a,{open:true,openAt:new Date(now).toISOString()}]))}};
  delete cfg.academicV2MigratedAt;writeSheet(wb,pre+'Config',[['json'],[JSON.stringify(cfg)]]);
  const members=SIMULATION_SEATS.map(seat=>({seat,name:seat==='99'?'教師測試':'模擬同學'+seat,present:true}));
  const realEq=(()=>{try{return JSON.parse(snapshot.sheets[(source?source+'_':'')+'Equipment']?.[1]?.[0]||'{}');}catch{return {};}})();
  writeSheet(wb,pre+'Equipment',[['json'],[JSON.stringify({groups:[{name:'私人模擬組',members,order:members.map(({seat,name})=>({seat,name})),leader:'99',equipmentStatus:(realEq.itemTypes||['相機','記憶卡','電池']).map(()=>({reported:false,confirmed:false})),waivedSeats:[],waiverLog:[],orderLog:[]}],itemTypes:realEq.itemTypes||['相機','記憶卡','電池'],totalMinutes:20,autoPauseEnabled:false,clockVersion:2,elapsedMs:0,resumedAt:null,startedAt:null,endedAt:null,classSchedule:original.classSchedule})]]);
  const password=String(pass).normalize('NFKC').replace(/\s/g,'').toUpperCase();
  const accounts=SIMULATION_SEATS.map(seat=>{const hash=createHash('sha256').update('crit-v1|'+seat+'|'+password).digest('hex');const hmac=createHmac('sha256',snapshot.properties.AUTH_PEPPER).update('pw|'+id+':'+seat+'|'+hash).digest('base64url');return [seat,hmac+'='.repeat((4-hmac.length%4)%4),now];});
  writeSheet(wb,pre+'Accounts',[['seat','pwHmac','setAt'],...accounts]);
 }
 const current={...snapshot,sheets:{...snapshot.sheets,...wb.changes()}};
 return {ok:true,classId:id,sourceClass:source,accounts:SIMULATION_SEATS.map(seat=>({seat,name:seat==='99'?'教師測試':'模擬同學'+seat})),simulationToken:simulationToken(current,id),assetToken:simulationToken(current,id,'photo')};
}
