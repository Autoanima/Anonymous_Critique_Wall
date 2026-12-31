const assert=require('node:assert/strict');
const Exif=require('../camera-exif.js');
function rational(tag,n,d){const b=new Uint8Array(8),v=new DataView(b.buffer);v.setUint32(0,n,true);v.setUint32(4,d,true);return {tag,type:5,count:1,bytes:b};}
const iso={tag:0x8827,type:3,count:1,bytes:Uint8Array.from([0x20,0x03])};
const metadata={ifd0:[],exif:[rational(0x829a,1,125),rational(0x829d,28,10),iso]};
const bytes=Exif.insert(Uint8Array.from([255,216,255,217]),metadata,1600,1200),parsed=Exif.read(bytes);
assert(parsed);
for(const expected of metadata.exif){assert.deepEqual(parsed.exif.find(e=>e.tag===expected.tag),expected);}
assert(!parsed.ifd0.some(e=>e.tag===0x8825));
assert.equal(new DataView(bytes.buffer).getUint16(30,true),1);
const view=new DataView(bytes.buffer),exifAt=12+view.getUint32(42,true);let width;for(let i=0;i<view.getUint16(exifAt,true);i++){const p=exifAt+2+i*12;if(view.getUint16(p,true)===0xa002)width=view.getUint32(p+8,true);}assert.equal(width,1600);
for(let n=0;n<bytes.length;n+=7)assert.doesNotThrow(()=>Exif.read(bytes.slice(0,n)));
assert.equal(Exif.read(new Uint8Array([0,1,2,3])),null);
console.log('PASS: ISO/aperture/shutter EXIF preservation, dimensions, upright orientation, malformed input handling.');
