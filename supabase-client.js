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
        studentNorm:payload.studentNorm,token:payload.token,teacherPass:payload.teacherPass,mime:'image/jpeg',bytes:bytes.length
      },cls);if(!result.ok)throw Error(result.error==='photo_storage_not_configured'?'照片儲存尚未啟用，請稍後再試。':result.error);payload.uploadId=result.id;payload.uploadUrl=result.url;}
      let uploaded=false;
      for(let i=0;i<3;i++){
        try{const r=await fetch(payload.uploadUrl,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:bytes,signal:AbortSignal.timeout(90000)});if(!r.ok)throw Error('照片上傳失敗');uploaded=true;break;}
        catch(e){if(i===2)throw e;await new Promise(r=>setTimeout(r,700*(i+1)));}
      }
      if(!uploaded)throw Error('照片上傳失敗');
      const saved={...payload};delete saved.imageBase64;delete saved.uploadUrl;
      const result=await request(url,'addSubmission',saved,cls);
      if(!result.ok)throw Error(result.error||'作品未儲存');
    }catch(e){errors.set(payload.id,e instanceof Error?e.message:String(e));}
  }
  root.ClassroomBackend={endpoint,request,upload,error:id=>errors.get(id)};
})(window);
