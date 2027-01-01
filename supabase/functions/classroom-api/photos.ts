import { AwsClient } from 'npm:aws4fetch@1.0.20';
// Never issue reusable PUT URLs that could bypass byte/operation reservations.
export function photoStore(properties:Record<string,string>,meter:(a:number,b:number,egress?:number)=>Promise<boolean>){
  const value=(key:string)=>Deno.env.get(key)||properties[key];
  const account=value('R2_ACCOUNT_ID'),bucket=value('R2_BUCKET'),accessKeyId=value('R2_ACCESS_KEY_ID'),secretAccessKey=value('R2_SECRET_ACCESS_KEY');
  if(!account||!bucket||!accessKeyId||!secretAccessKey)return null;
  const client=new AwsClient({accessKeyId,secretAccessKey,service:'s3',region:'auto',retries:0});
  const base=`https://${account}.r2.cloudflarestorage.com/${encodeURIComponent(bucket)}/photos/`;
  const path=(key:string)=>key.split('/').map(encodeURIComponent).join('/');
  return {
    async upload(key:string,bytes:Uint8Array){
      if(!await meter(1,0))throw Error('photo_quota_reached');
      const r=await client.fetch(base+path(key),{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:bytes});
      if(!r.ok)throw Error('photo_upload_failed');
    },
    async read(key:string,bytes:number){
      if(!await meter(0,1,bytes))throw Error('photo_quota_reached');
      const r=await client.fetch(base+path(key));
      if(!r.ok)throw Error('no_photo');
      return r;
    }
  };
}
