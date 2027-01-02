import './camera-exif.mjs';
export function detectCamera(bytes,device){
 const meta=globalThis.CameraExif.read(bytes);
 const number=tag=>{const e=meta?.exif.find(e=>e.tag===tag);if(!e)return null;const v=new DataView(e.bytes.buffer,e.bytes.byteOffset,e.bytes.byteLength);let n=e.type===3?v.getUint16(0,true):e.type===5?v.getUint32(0,true)/v.getUint32(4,true):null;return Number.isFinite(n)&&n>0?n:null;};
 return {device:['phone','camera'].includes(device)?device:null,iso:number(0x8827),aperture:number(0x829d),exposure:number(0x829a)};
}
