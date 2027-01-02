import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {works,writeSheet,workRotation} from './social.mjs';
const pre=c=>c?c+'_':'';
const N=9,CELLS=N*N,VALUES=CELLS*3;
export const digest=value=>createHash('sha256').update(value).digest('hex');
const seat=s=>String(s??'').normalize('NFKC').trim().replace(/^0+(?=\d)/,'');
function orient(grid,turn,mirror){const out=new Uint8Array(VALUES);for(let y=0;y<N;y++)for(let x=0;x<N;x++){let a=mirror?N-1-x:x,b=y;for(let n=0;n<turn;n++)[a,b]=[b,N-1-a];for(let c=0;c<3;c++)out[(y*N+x)*3+c]=grid[(b*N+a)*3+c];}return out;}
const gray=(g,i)=>g[i]*.299+g[i+1]*.587+g[i+2]*.114;
function dhash(grid){let bits='';for(let y=0;y<N;y++)for(let x=0;x<N-1;x++)bits+=gray(grid,(y*N+x)*3)>gray(grid,(y*N+x+1)*3)?'1':'0';return Array.from({length:18},(_,i)=>parseInt(bits.slice(i*4,i*4+4),2).toString(16)).join('');}
export function fingerprintPixels(bytes,{width,height,data}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>6000000||data.length!==width*height*3)throw Error('invalid_pixels');
 const sums=new Float64Array(VALUES),count=new Uint32Array(CELLS),grid=new Uint8Array(VALUES);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const cell=Math.min(N-1,Math.floor(y*N/height))*N+Math.min(N-1,Math.floor(x*N/width)),i=(y*width+x)*3;count[cell]++;for(let c=0;c<3;c++)sums[cell*3+c]+=data[i+c];}
 for(let i=0;i<CELLS;i++){const fallback=(Math.min(height-1,Math.floor((Math.floor(i/N)+.5)*height/N))*width+Math.min(width-1,Math.floor((i%N+.5)*width/N)))*3;for(let c=0;c<3;c++)grid[i*3+c]=count[i]?Math.round(sums[i*3+c]/count[i]):data[fallback+c];}
 const luma=Array.from({length:CELLS},(_,i)=>gray(grid,i*3)),mean=luma.reduce((n,v)=>n+v,0)/CELLS,detail=Math.sqrt(luma.reduce((n,v)=>n+(v-mean)**2,0)/CELLS);
 return {v:1,status:'ok',sha256:digest(bytes),width,height,detail:Math.round(detail*100)/100,grid:Buffer.from(grid).toString('base64'),hashes:Array.from({length:8},(_,i)=>dhash(orient(grid,i%4,i>=4)))};
}
const pop=Array.from({length:256},(_,i)=>i.toString(2).split('1').length-1);
function distance(a,b){let n=0;for(let i=0;i<9;i++){n+=pop[a[i]^b[i]];if(n>5)return n;}return n;}
function prepare(fp){if(!fp?.sha256)return null;const out={fp,hashes:null,grid:null,variants:[]};if(fp.v===1&&fp.status==='ok'&&fp.detail>=10&&Array.isArray(fp.hashes)&&fp.hashes.length===8&&fp.hashes.every(h=>/^[0-9a-f]{18}$/.test(h))){const grid=Uint8Array.from(Buffer.from(fp.grid||'','base64'));if(grid.length===VALUES){out.hashes=fp.hashes.map(h=>Uint8Array.from(Buffer.from(h,'hex')));out.grid=grid;}}return out;}
function comparePrepared(a,b){if(!a||!b)return null;if(a.fp.sha256===b.fp.sha256)return {kind:a.fp.source==='preview'||b.fp.source==='preview'?'same_preview':'identical',distance:0};if(!a.hashes||!b.hashes)return null;let best=null;for(let i=0;i<8;i++){const d=distance(a.hashes[0],b.hashes[i]);if(d>5)continue;const other=b.variants[i]||(b.variants[i]=orient(b.grid,i%4,i>=4));let delta=0;for(let j=0;j<VALUES;j++)delta+=a.grid[j]-other[j];delta/=VALUES;let error=0;for(let j=0;j<VALUES;j++)error+=Math.abs(a.grid[j]-other[j]-delta);error/=VALUES;if(error<=12&&Math.abs(delta)<=32&&(!best||error<best.error))best={kind:'similar',distance:d,error:Math.round(error*100)/100,transformed:i!==0};}return best;}
export function compareFingerprints(a,b){return comparePrepared(prepare(a),prepare(b));}
export function photoCandidates(snapshot,cls){const revisions=(snapshot.sheets[pre(cls)+'WorkRevisions']||[]).slice(1);return works(snapshot,cls).flatMap(w=>{const revision=revisions.find(r=>r[0]===w.id),base={workId:w.id,studentSeat:w.studentSeat,studentName:w.studentName,assignment:w.assignment,createdAt:w.createdAt};return [{...base,key:w.id+'|original',version:'original',label:'初稿',driveLink:w.driveLink,rotation:w.rotation},...(revision?[{...base,key:w.id+'|'+revision[2],version:revision[2],label:'最新修改',driveLink:revision[1],rotation:workRotation(snapshot,cls,w.id,revision[2])}]:[])];});}
export function indexedPhotos(snapshot,cls,uploads){const saved=new Map((snapshot.sheets[pre(cls)+'PhotoChecks']||[]).slice(1).map(r=>[r[0]+'|'+r[1],r]));return photoCandidates(snapshot,cls).map(w=>{const id=String(w.driveLink).includes('/classroom-api?action=photo&')?String(w.driveLink).match(/[?&]id=([0-9a-f-]{36})/)?.[1]:null,u=id?uploads.find(u=>u.id===id):null,row=saved.get(w.key);let fingerprint=u?.fingerprint;if(!fingerprint&&row?.[2]===digest(w.driveLink)){try{fingerprint=JSON.parse(row[3]);}catch{}}return {...w,upload:u||null,fingerprint:fingerprint||null};});}
export function recordPhotoCheck(snapshot,wb,cls,photo,fingerprint){const name=pre(cls)+'PhotoChecks',rows=(snapshot.sheets[name]||[['workId','version','linkHash','fingerprint','checkedAt']]).filter((r,i)=>!i||r[0]!==photo.workId||r[1]!==photo.version);rows.push([photo.workId,photo.version,digest(photo.driveLink),JSON.stringify(fingerprint),new Date().toISOString()]);writeSheet(wb,name,rows);}
export function duplicateReport(indexed,limit=20){
 const maximum=Math.max(1,Math.min(200,Number(limit)||20)),ready=indexed.filter(p=>p.fingerprint?.sha256),prepared=ready.map(p=>prepare(p.fingerprint)),buckets=new Map(),files=new Map(),matches=[],flagged=new Set();let totalPairs=0;
 const add=(map,key,i)=>{if(!map.has(key))map.set(key,new Set());map.get(key).add(i);},byMatch=(a,b)=>(a.kind==='similar'?1:0)-(b.kind==='similar'?1:0)||a.distance-b.distance||a.key.localeCompare(b.key);
 prepared.forEach((p,i)=>{add(files,p.fp.sha256,i);if(p.hashes)p.fp.hashes.forEach(h=>{for(let k=0;k<6;k++)add(buckets,k+'|'+h.slice(k*3,k*3+3),i);});});
 for(let i=0;i<ready.length;i++){const a=ready[i],p=prepared[i],candidates=new Set(files.get(p.fp.sha256));if(p.hashes)for(let k=0;k<6;k++)for(const j of buckets.get(k+'|'+p.fp.hashes[0].slice(k*3,k*3+3))||[])candidates.add(j);
  for(const j of candidates){const b=ready[j];if(j<=i||seat(a.studentSeat)===seat(b.studentSeat))continue;const match=comparePrepared(p,prepared[j]);if(!match)continue;totalPairs++;flagged.add(a.workId);flagged.add(b.workId);const entry={key:[a.key,b.key].sort().join('~'),...match};if(matches.length<maximum||byMatch(entry,matches[matches.length-1])<0){matches.push({...entry,a:publicPhoto(a),b:publicPhoto(b)});matches.sort(byMatch);if(matches.length>maximum)matches.pop();}}
 }
 return {ok:true,total:indexed.length,checked:ready.length,pending:indexed.filter(p=>!p.fingerprint).length,unavailable:indexed.filter(p=>p.fingerprint?.status!=='ok'&&p.fingerprint).length,totalPairs,flaggedWorkIds:[...flagged],matches,limited:totalPairs>maximum};
}
function publicPhoto(p){return {workId:p.workId,version:p.version,label:p.label,studentSeat:p.studentSeat,studentName:p.studentName,assignment:p.assignment,createdAt:p.createdAt,driveLink:p.driveLink,rotation:p.rotation||0};}
export function legacyPhotoUrl(link){let url;try{url=new URL(link);}catch{return null;}if(url.protocol!=='https:'||!['drive.google.com','docs.google.com'].includes(url.hostname))return null;const id=url.searchParams.get('id')||url.pathname.match(/\/d\/([A-Za-z0-9_-]+)/)?.[1];return id&&/^[A-Za-z0-9_-]{10,150}$/.test(id)?'https://drive.google.com/thumbnail?id='+id+'&sz=w640':null;}
