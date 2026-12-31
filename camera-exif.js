/* Preserve camera shooting information when canvas recompresses a JPEG.
 * A clean EXIF block is written: no GPS, serial numbers, MakerNote or stale
 * embedded thumbnail, and orientation/dimensions describe the compressed file.
 */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CameraExif=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const zero=new Set([0x10f,0x110,0x132]);
  const photo=new Set([0x829a,0x829d,0x8822,0x8827,0x8830,0x9000,0x9003,0x9004,0x9201,0x9202,0x9203,0x9204,0x9205,0x9207,0x9208,0x9209,0x920a,0xa001,0xa402,0xa403,0xa405,0xa432,0xa433,0xa434]);
  const sizes={1:1,2:1,3:2,4:4,5:8,7:1,9:4,10:8};
  function read(input){
    try{
      const bytes=input instanceof Uint8Array?input:new Uint8Array(input),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      if(bytes[0]!==255||bytes[1]!==216)return null;
      let offset=2,base=-1,end=0;
      while(offset+4<=bytes.length){
        if(bytes[offset]!==255)break;
        const marker=bytes[offset+1];if(marker===218||marker===217)break;
        const length=view.getUint16(offset+2);if(length<2||offset+length+2>bytes.length)break;
        if(marker===225&&bytes[offset+4]===69&&bytes[offset+5]===120&&bytes[offset+6]===105&&bytes[offset+7]===102&&bytes[offset+8]===0&&bytes[offset+9]===0){base=offset+10;end=offset+length+2;break;}
        offset+=length+2;
      }
      if(base<0||base+8>end)return null;
      const little=view.getUint16(base)===0x4949;if(!little&&view.getUint16(base)!==0x4d4d)return null;
      const u16=p=>{if(p<base||p+2>end)throw Error('EXIF bounds');return view.getUint16(p,little);};
      const u32=p=>{if(p<base||p+4>end)throw Error('EXIF bounds');return view.getUint32(p,little);};
      if(u16(base+2)!==42)return null;
      const result={ifd0:[],exif:[]};
      function directory(position,allowed,out){
        const count=u16(position);if(count>256||position+2+count*12+4>end)throw Error('EXIF directory');
        let exif=0;
        for(let i=0;i<count;i++){
          const p=position+2+i*12,tag=u16(p),type=u16(p+2),n=u32(p+4),length=(sizes[type]||0)*n;
          if(tag===0x8769&&type===4&&n===1){exif=base+u32(p+8);continue;}
          if(!allowed.has(tag)||!length||length>2048)continue;
          const at=length<=4?p+8:base+u32(p+8);if(at<base||at+length>end)continue;
          const raw=bytes.slice(at,at+length);
          if(!little&&[3,4,5,9,10].includes(type)){
            const unit=type===3?2:4;for(let j=0;j<raw.length;j+=unit)raw.subarray(j,j+unit).reverse();
          }
          out.push({tag,type,count:n,bytes:raw});
        }
        return exif;
      }
      const exif=directory(base+u32(base+4),zero,result.ifd0);
      if(exif)directory(exif,photo,result.exif);
      return result.ifd0.length||result.exif.length?result:null;
    }catch{return null;}
  }
  function numberEntry(tag,type,value){const b=new Uint8Array(type===3?2:4),v=new DataView(b.buffer);if(type===3)v.setUint16(0,value,true);else v.setUint32(0,value,true);return {tag,type,count:1,bytes:b};}
  function block(metadata,width,height){
    const first=[...(metadata.ifd0||[]),numberEntry(0x112,3,1),numberEntry(0x8769,4,0)].sort((a,b)=>a.tag-b.tag);
    const exif=[...(metadata.exif||[]),numberEntry(0xa002,4,width),numberEntry(0xa003,4,height)].sort((a,b)=>a.tag-b.tag);
    const exifAt=8+2+first.length*12+4;first.find(x=>x.tag===0x8769).bytes=numberEntry(0,4,exifAt).bytes;
    const headerSize=exifAt+2+exif.length*12+4;
    const extras=[...first,...exif].reduce((n,e)=>n+(e.bytes.length>4?e.bytes.length+(e.bytes.length%2):0),0);
    const tiff=new Uint8Array(headerSize+extras),v=new DataView(tiff.buffer);
    tiff[0]=73;tiff[1]=73;v.setUint16(2,42,true);v.setUint32(4,8,true);let cursor=headerSize;
    function write(at,list){v.setUint16(at,list.length,true);list.forEach((e,i)=>{const p=at+2+i*12;v.setUint16(p,e.tag,true);v.setUint16(p+2,e.type,true);v.setUint32(p+4,e.count,true);if(e.bytes.length<=4)tiff.set(e.bytes,p+8);else {v.setUint32(p+8,cursor,true);tiff.set(e.bytes,cursor);cursor+=e.bytes.length+(e.bytes.length%2);}});}
    write(8,first);write(exifAt,exif);
    const app=new Uint8Array(10+tiff.length),a=new DataView(app.buffer);app.set([255,225],0);a.setUint16(2,app.length-2);app.set([69,120,105,102,0,0],4);app.set(tiff,10);return app;
  }
  function insert(jpeg,metadata,width,height){
    const bytes=jpeg instanceof Uint8Array?jpeg:new Uint8Array(jpeg);
    if(!metadata||bytes[0]!==255||bytes[1]!==216)return bytes;
    const app=block(metadata,width,height),out=new Uint8Array(bytes.length+app.length);out.set(bytes.subarray(0,2));out.set(app,2);out.set(bytes.subarray(2),2+app.length);return out;
  }
  function fromDataUrl(url){return Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0));}
  function dataUrl(bytes){let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode.apply(null,bytes.subarray(i,i+8192));return 'data:image/jpeg;base64,'+btoa(text);}
  return {read,insert,fromDataUrl,dataUrl};
});
