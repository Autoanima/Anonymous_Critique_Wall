/** Google is now used only for existing photos and spreadsheet report exports.
 * Install alongside Code.gs after renaming its doGet/doPost to legacyDoGet/
 * legacyDoPost. ACW_BRIDGE_KEY is private Script Properties, never client code.
 */
function doGet(e) {
  if (PropertiesService.getScriptProperties().getProperty('ACW_SUPABASE_ACTIVE') === '1') return acwForwardToSupabase_(e);
  return legacyDoGet(e);
}
// Invoke after acquiring the legacy ScriptLock, before every legacy write.
function acwMigrationWriteGuard_(action,payload){
  var props=PropertiesService.getScriptProperties();
  if(props.getProperty('ACW_SUPABASE_ACTIVE')==='1')return JSON.parse(acwForwardToSupabase_({parameter:{action:action,cls:CURRENT_CLASS,payload:JSON.stringify(payload)}}).getContent());
  if(props.getProperty('ACW_MIGRATION_FROZEN')==='1')return {ok:false,error:'migration_pending'};
  return null;
}
function doPost(e) {
  var body=null;
  if(e&&e.postData&&String(e.postData.type||'').indexOf('application/json')>=0){
    try{body=JSON.parse(e.postData.contents);}catch(ex){return jsonOut({ok:false,error:'bad_request'});}
  }
  if(body&&body.action==='acwDriveBridge')return acwDriveBridge_(body);
  if(PropertiesService.getScriptProperties().getProperty('ACW_SUPABASE_ACTIVE')==='1')return acwForwardToSupabase_(e,body);
  return legacyDoPost(e);
}
function acwForwardToSupabase_(e,body) {
  var p=e&&e.parameter||{},payload={};
  try{payload=body?body.payload||{}:JSON.parse(p.payload||'{}');}catch(ex){return jsonOut({ok:false,error:'bad_request'});}
  var request={action:body?body.action:p.action||'home',cls:body?body.cls:p.cls||'',payload:payload,requestId:payload.operationId||Utilities.getUuid()};
  var r=UrlFetchApp.fetch('https://crmprxlncvxrpqcqnzhv.supabase.co/functions/v1/classroom-api',{
    method:'post',contentType:'application/json',payload:JSON.stringify(request),muteHttpExceptions:true
  });
  try{return jsonOut(JSON.parse(r.getContentText()));}catch(ex){return jsonOut({ok:false,error:'backend_unavailable'});}
}
function acwDriveBridge_(body){
  var key=PropertiesService.getScriptProperties().getProperty('ACW_BRIDGE_KEY');
  if(!key||!safeEqual(String(body.bridgeKey||''),key))return jsonOut({ok:false,error:'unauthorized'});
  CURRENT_CLASS=cleanClassId(body.cls||'');
  if(body.cls&&!CURRENT_CLASS)return jsonOut({ok:false,error:'no_such_class'});
  var p=body.payload||{},oldRead=readSubmissions;
  try{
    if(body.operation==='capabilities')return jsonOut({ok:true,classPurgeVersion:2,overflowPurgeVersion:1});
    if(body.operation==='purgeWorks')return jsonOut(acwPurgeWorks_(p));
    if(body.operation==='retireRatings')return jsonOut(acwRetireRatings_());
    if(body.operation==='purgeClass')return jsonOut(acwPurgeClass_(p));
    if(body.operation==='download'||body.operation==='rename'){
      readSubmissions=function(){return p.submissions||[];};
      if(body.operation==='download'){
        var norm=(p.submissions||[])[0];norm=norm?norm.studentNorm:'';
        return jsonOut(handleDownloadBundle({studentNorm:norm,studentName:p.studentName||'作品'}));
      }
      return jsonOut(handleRenameUploads({passcode:readConfig().teacherPasscode}));
    }
    if(body.operation==='roster')return jsonOut(parseRosterRef(p.file));
    if(body.operation==='reports'){
      var allowed=['評分未達標名單','作業繳交狀況','評分總表','加分彙整','評分進度','器材輪借報表','器材放棄紀錄'];
      var book=SpreadsheetApp.getActiveSpreadsheet();
      Object.keys(p.sheets||{}).forEach(function(name){
        var shortName=CURRENT_CLASS?name.slice(CURRENT_CLASS.length+1):name;
        if((CURRENT_CLASS&&name.indexOf(CURRENT_CLASS+'_')!==0)||allowed.indexOf(shortName)<0)throw Error('invalid_report_name');
        var rows=p.sheets[name],sh=book.getSheetByName(name)||book.insertSheet(name);sh.clear();
        if(rows.length){var width=Math.max.apply(null,rows.map(function(r){return r.length;}));
          sh.getRange(1,1,rows.length,width).setNumberFormat('@').setValues(rows.map(function(r){while(r.length<width)r.push('');return r;}));}
      });return jsonOut({ok:true,url:book.getUrl()});
    }
    return jsonOut({ok:false,error:'unknown_bridge_operation'});
  }catch(ex){return jsonOut({ok:false,error:'drive_operation_failed'});}
  finally{readSubmissions=oldRead;}
}
function acwPurgeClass_(p){
  if(!p.purgeAfter||!isFinite(Date.parse(p.purgeAfter))||Date.parse(p.purgeAfter)>Date.now())throw Error('not_due');
  var props=PropertiesService.getScriptProperties(),all=props.getProperties(),folderKey=clsPropKey('UPLOAD_FOLDER_ID'),folderId=props.getProperty(folderKey);
  function removeFile(id){
    var r=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id),{method:'delete',headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
    if(r.getResponseCode()!==204&&r.getResponseCode()!==404)throw Error('legacy_delete_failed');
  }
  (p.driveIds||[]).slice(0,40).forEach(function(id){
    if(!/^[A-Za-z0-9_-]{10,}$/.test(id)||!folderId)return;
    var info=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?fields=parents,ownedByMe',{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
    if(info.getResponseCode()===404)return;if(info.getResponseCode()!==200)throw Error('legacy_access_failed');
    var meta=JSON.parse(info.getContentText());if(meta.ownedByMe&&(meta.parents||[]).indexOf(folderId)>=0)removeFile(id);
  });
  if(!p.finish)return {ok:true};
  var shared=Object.keys(all).some(function(k){return k!==folderKey&&/^UPLOAD_FOLDER_ID(?:__|$)/.test(k)&&all[k]===folderId;});
  if(folderId&&!shared&&!p.preserveFolder)removeFile(folderId);
  var active=SpreadsheetApp.getActiveSpreadsheet(),ids=[active.getId()];
  Object.keys(all).forEach(function(k){if(/BACKUP_ID$/.test(k)&&ids.indexOf(all[k])<0)ids.push(all[k]);});
  function forgetBackup(id){Object.keys(all).forEach(function(k){if(/BACKUP_ID$/.test(k)&&all[k]===id){props.deleteProperty(k);delete all[k];}});}
  ids.forEach(function(id){
    var book;
    try{book=SpreadsheetApp.openById(id);}catch(e){
      if(id===active.getId())throw e;
      var check=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?fields=id',{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
      if(check.getResponseCode()===404){forgetBackup(id);return;}throw e;
    }
    var sheets=book.getSheets(),otherPrefixes=sheets.map(function(sh){return sh.getName();}).filter(function(n){return /_Config$/.test(n);}).map(function(n){return n.slice(0,-7)+'_';});
    (p.protectedClassIds||[]).forEach(function(id){if(id&&id!==CURRENT_CLASS&&cleanClassId(id)===id&&otherPrefixes.indexOf(id+'_')<0)otherPrefixes.push(id+'_');});
    var historicalName='';try{var previousConfig=book.getSheetByName(clsPrefix()+'Config');if(previousConfig)historicalName=JSON.parse(previousConfig.getRange(2,1).getValue()).className||'';}catch(e){}
    var targets=sheets.filter(function(sh){var n=sh.getName();return CURRENT_CLASS?n.indexOf(CURRENT_CLASS+'_')===0:!otherPrefixes.some(function(prefix){return n.indexOf(prefix)===0;});});
    if(targets.length===sheets.length&&id!==active.getId()){removeFile(id);forgetBackup(id);return;}
    if(targets.length===sheets.length)book.insertSheet('資料已清除');
    targets.forEach(function(sh){book.deleteSheet(sh);});
    if(p.className){var file=DriveApp.getFileById(id);if(file.getName().indexOf(p.className)>=0||historicalName&&file.getName().indexOf(historicalName)>=0)file.setName('匿名評圖牆 - 資料備份 '+id.slice(-6));}
  });
  Object.keys(all).forEach(function(k){if(CURRENT_CLASS?k.slice(-(CURRENT_CLASS.length+2))==='__'+CURRENT_CLASS:['UPLOAD_FOLDER_ID','FOLDER_SHARED','PER_FILE_SHARING'].indexOf(k)>=0)props.deleteProperty(k);});
  return {ok:true};
}
function acwManagedBooks_(fn){
  var props=PropertiesService.getScriptProperties().getProperties(),active=SpreadsheetApp.getActiveSpreadsheet(),ids=[active.getId()];
  Object.keys(props).forEach(function(k){if(/BACKUP_ID$/.test(k)&&ids.indexOf(props[k])<0)ids.push(props[k]);});
  ids.forEach(function(id){fn(SpreadsheetApp.openById(id));});
}
function acwRetireRatings_(){
  acwManagedBooks_(function(book){book.getSheets().forEach(function(sh){
    var name=sh.getName(),n=sh.getLastRow();
    if(name==='Config'||/_Config$/.test(name)){
      if(n<2)return;var cfg=JSON.parse(sh.getRange(2,1).getValue());
      ['teacherScoresByWork','topicFitByWork','bonusByWork','bonusNotes','awardsByWork','returnedByWork','flaggedReviewers','legacyDefaultCriteria','peerReviewResetAt'].forEach(function(k){delete cfg[k];});
      cfg.criteria=[];cfg.assignmentCriteria={};cfg.criteriaArchive={};cfg.socialOnly=true;cfg.gradeSource='unconfigured';cfg.reviewsPerStudent=0;cfg.revealMinReviewers=0;cfg.revealMinReviews=0;cfg.namesRevealedByAssignment={};sh.getRange(2,1).setValue(JSON.stringify(cfg));
    }else if(/(^|_)Reviews($|_)/.test(name)||/(^|_)(評分總表|評分進度|評分未達標名單|退回紀錄)$/.test(name)){
      if(n>1)sh.deleteRows(2,n-1);
    }else if(/(^|_)加扣分紀錄$/.test(name)&&n>1){
      var rows=sh.getRange(2,1,n-1,8).getValues();for(var i=rows.length-1;i>=0;i--)if(String(rows[i][5]||''))sh.deleteRow(i+2);
    }
  });});return {ok:true};
}
function acwPurgeWorks_(p){
  if(!p.purgeAfter||!isFinite(Date.parse(p.purgeAfter))||Date.parse(p.purgeAfter)>Date.now())throw Error('not_due');
  if(!Array.isArray(p.workIds)||p.workIds.length>40||!Array.isArray(p.workCodes))throw Error('invalid_works');
  acwPurgeClass_({purgeAfter:p.purgeAfter,driveIds:p.driveIds||[],finish:false});
  acwManagedBooks_(function(book){
    var sh=book.getSheetByName(clsPrefix()+'Submissions');if(sh&&sh.getLastRow()>1){var rows=sh.getRange(2,1,sh.getLastRow()-1,1).getValues();for(var i=rows.length-1;i>=0;i--)if(p.workIds.indexOf(String(rows[i][0]))>=0)sh.deleteRow(i+2);}
  });return {ok:true};
}
