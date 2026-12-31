import { AwsClient } from 'npm:aws4fetch@1.0.20';
export function photoStore(properties:Record<string,string>){
  const value=(key:string)=>Deno.env.get(key)||properties[key];
  const account=value('R2_ACCOUNT_ID'),bucket=value('R2_BUCKET'),accessKeyId=value('R2_ACCESS_KEY_ID'),secretAccessKey=value('R2_SECRET_ACCESS_KEY');
  if(!account||!bucket||!accessKeyId||!secretAccessKey)return null;
  const client=new AwsClient({accessKeyId,secretAccessKey,service:'s3',region:'auto'});
  const base=`https://${account}.r2.cloudflarestorage.com/${encodeURIComponent(bucket)}/`;
  const path=(key:string)=>key.split('/').map(encodeURIComponent).join('/');
  return {
    async upload(key:string){return (await client.sign(new Request(base+path('pending/'+key)+'?X-Amz-Expires=600',{method:'PUT',headers:{'Content-Type':'image/jpeg'}}),{aws:{signQuery:true,allHeaders:true}})).url;},
    async read(key:string,downloadName?:string){
      const u=new URL(base+path('photos/'+key));u.searchParams.set('X-Amz-Expires','900');
      if(downloadName)u.searchParams.set('response-content-disposition',`attachment; filename="${downloadName.replace(/[^A-Za-z0-9._-]/g,'_')}"`);
      return (await client.sign(new Request(u),{aws:{signQuery:true}})).url;
    },
    async finalize(key:string,expectedBytes:number){
      const check=await client.fetch(base+path('pending/'+key),{method:'HEAD'});
      if(!check.ok||Number(check.headers.get('content-length'))!==expectedBytes||!check.headers.get('content-type')?.startsWith('image/jpeg'))throw Error('photo_upload_incomplete');
      const first=await client.fetch(base+path('pending/'+key),{headers:{Range:'bytes=0-3'}});
      const signature=new Uint8Array(await first.arrayBuffer());
      if(signature[0]!==255||signature[1]!==216||signature[2]!==255)throw Error('invalid_photo');
      const copied=await client.fetch(base+path('photos/'+key),{method:'PUT',headers:{'x-amz-copy-source':'/'+bucket+'/pending/'+key}});
      if(!copied.ok)throw Error('photo_finalize_failed');
      const text=await copied.text();if(text.includes('<Error>'))throw Error('photo_finalize_failed');
    }
  };
}
