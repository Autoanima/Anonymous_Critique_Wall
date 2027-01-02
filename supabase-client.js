(function(root){
  'use strict';
  const errors=new Map();
  function endpoint(api){const c=root.CLASSROOM_MIGRATION;return c&&c.enabled&&(api===c.legacy||api===c.endpoint)?c.endpoint:null;}
  async function request(url,action,payload,cls){
    const id=payload.operationId||(crypto.randomUUID?crypto.randomUUID():Date.now()+'_'+Math.random().toString(36).slice(2));
    const body=JSON.stringify({action,cls:cls||'',payload,requestId:id});
    for(let attempt=0;attempt<4;attempt++){
      try{
        const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(95000)});
        const data=await r.json();
        if(r.status===503&&data.error==='busy'&&attempt<3){await new Promise(x=>setTimeout(x,400*(attempt+1)+Math.random()*300));continue;}
        if(!r.ok&&data.ok!==false)throw Error('HTTP '+r.status);
        return data;
      }catch(e){if(attempt===3)throw e;await new Promise(x=>setTimeout(x,500*(attempt+1)));}
    }
  }
  async function upload(url,payload,cls){
    errors.delete(payload.id);
    try{
      const bytes=Uint8Array.from(atob(payload.imageBase64),c=>c.charCodeAt(0));
      if(!payload.uploadId){const result=await request(url,'preparePhotoUpload',{
        studentNorm:payload.studentNorm,token:payload.token,teacherPass:payload.teacherPass,simulationToken:payload.simulationToken,mime:'image/jpeg',bytes:bytes.length,assignment:payload.assignment,submissionId:payload.id
      },cls);if(!result.ok)throw Error(message(result.error));payload.uploadId=result.id;}
      let uploaded=false;
      for(let i=0;i<3;i++){
        try{const r=await request(url,'uploadPhotoBytes',{studentNorm:payload.studentNorm,token:payload.token,teacherPass:payload.teacherPass,simulationToken:payload.simulationToken,uploadId:payload.uploadId,captureDevice:payload.captureDevice,imageBase64:payload.imageBase64},cls);if(!r.ok)throw Error(message(r.error));uploaded=true;break;}
        catch(e){if(i===2)throw e;await new Promise(r=>setTimeout(r,700*(i+1)));}
      }
      if(!uploaded)throw Error('照片上傳失敗');
      const saved={...payload};delete saved.imageBase64;delete saved.uploadUrl;
      const result=await request(url,'addSubmission',saved,cls);
      if(!result.ok)throw Error(message(result.error)||'作品未儲存');
    }catch(e){errors.set(payload.id,e instanceof Error?e.message:String(e));}
  }
  function message(code){return ({assignment_photo_limit:'每人每個作業最多 3 件作品。每件可另附一張最新修改圖；新增作品前請先刪除不保留的作品。',assignment_not_open:'這份作業尚未開放拍攝與繳交。',photo_quota_reached:'照片用量已接近免費額度，已自動停止上傳。請聯絡老師。',photo_storage_not_configured:'照片儲存尚未啟用，請稍後再試。',photo_upload_incomplete:'照片上傳尚未完成，請重試。'})[code]||code;}
  root.ClassroomBackend={endpoint,request,upload,error:id=>errors.get(id)};
})(window);
