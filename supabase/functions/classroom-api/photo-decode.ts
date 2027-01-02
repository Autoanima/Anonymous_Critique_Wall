import jpeg from 'npm:jpeg-js@0.4.4';
import {digest,fingerprintPixels} from './photo-checks.mjs';
export function detectFingerprint(bytes:Uint8Array){try{return fingerprintPixels(bytes,jpeg.decode(bytes,{useTArray:true,formatAsRGBA:false,tolerantDecoding:false,maxResolutionInMP:6,maxMemoryUsageInMB:96}));}catch{return {v:1,status:'bytes_only',sha256:digest(bytes)};}}
