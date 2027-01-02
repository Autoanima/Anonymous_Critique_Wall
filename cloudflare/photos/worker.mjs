const API='https://crmprxlncvxrpqcqnzhv.supabase.co/functions/v1/classroom-api';
export default {
 async fetch(request,env){
  if(request.method!=='GET')return new Response('',{status:405});
  const ticket=new URL(request.url).searchParams.get('ticket');
  if(!ticket||ticket.length>3000)return new Response('',{status:403});
  try{
   const r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'photoAccess',payload:{ticket}}),signal:AbortSignal.timeout(20000)});
   if(!r.ok)return new Response('',{status:r.status===429?429:403});
   const grant=await r.json();
   if(!grant.ok||!/^photos\/[A-Za-z0-9_./-]+$/.test(grant.key)||grant.key.includes('..'))return new Response('',{status:403});
   const photo=await env.PHOTOS.get(grant.key);
   if(!photo)return new Response('',{status:404});
   return new Response(photo.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
  }catch{return new Response('',{status:503});}
 }
};
