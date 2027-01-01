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
