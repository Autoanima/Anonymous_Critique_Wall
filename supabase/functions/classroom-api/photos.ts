import { AwsClient } from 'npm:aws4fetch@1.0.20';
// Never issue reusable PUT URLs that could bypass byte/operation reservations.
export function photoStore(properties:Record<string,string>,meter:(a:number,b:number,egress?:number)=>Promise<boolean>){
  const value=(key:string)=>Deno.env.get(key)||properties[key];
  const account=value('R2_ACCOUNT_ID'),bucket=value('R2_BUCKET'),accessKeyId=value('R2_ACCESS_KEY_ID'),secretAccessKey=value('R2_SECRET_ACCESS_KEY');
  if(!account||!bucket||!accessKeyId||!secretAccessKey)return null;
  const client=new AwsClient({accessKeyId,secretAccessKey,service:'s3',region:'auto',retries:0});
  const bucketBase=`https://${account}.r2.cloudflarestorage.com/${encodeURIComponent(bucket)}/`;
  const base=bucketBase+'photos/';
  const path=(key:string)=>key.split('/').map(encodeURIComponent).join('/');
  return {
    async inspect(){
      let bytes=0,objects=0,token='';
      for(let page=0;page<100;page++){
        if(!await meter(1,0))throw Error('photo_quota_reached');
        const u=new URL(bucketBase);u.searchParams.set('list-type','2');u.searchParams.set('max-keys','1000');if(token)u.searchParams.set('continuation-token',token);
        const r=await client.fetch(u.toString());if(!r.ok)throw Error('storage_inspection_failed');
        const xml=await r.text();if(!xml.includes('<ListBucketResult'))throw Error('storage_inspection_failed');for(const m of xml.matchAll(/<Size>(\d+)<\/Size>/g)){bytes+=Number(m[1]);objects++;}
        if(!/<IsTruncated>true<\/IsTruncated>/.test(xml))return {bytes,objects,checkedAt:new Date().toISOString()};
        const next=xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1];if(!next)throw Error('storage_inspection_failed');
        token=next.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'");
      }
      throw Error('storage_inspection_too_large');
    },
    async remove(key:string){const r=await client.fetch(base+path(key),{method:'DELETE'});if(!r.ok&&r.status!==404)throw Error('photo_delete_failed');},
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
