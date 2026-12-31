import { createHmac, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';

export function createWorkbook(snapshot) {
  const sheets = structuredClone(snapshot.sheets || {});
  const properties = structuredClone(snapshot.properties || {});
  const changed = new Set();
  let propsDirty = false, backupLabel = null;
  class Sheet {
    constructor(name) { this.name = name; }
    getName() { return this.name; }
    setName(name) { sheets[name] = sheets[this.name]; delete sheets[this.name]; changed.add(name); this.name=name; return this; }
    data() { return sheets[this.name]; }
    getLastRow() {
      let n=this.data().length;
      while(n && !this.data()[n-1].some(v=>v!==''&&v!==null)) n--;
      return n;
    }
    getLastColumn() { return Math.max(0,...this.data().map(r=>r.length)); }
    getMaxRows() { return Math.max(1000,this.data().length); }
    getDataRange() { return this.getRange(1,1,Math.max(1,this.getLastRow()),Math.max(1,this.getLastColumn())); }
    getRange(row,col,height=1,width=1) {
      if(!Number.isInteger(row)||row<1||!Number.isInteger(col)||col<1)throw Error('Invalid range');
      const sh=this;
      const range={
        getValues:()=>Array.from({length:height},(_,r)=>Array.from({length:width},(_,c)=>sh.data()[row+r-1]?.[col+c-1]??'')),
        getValue:()=>range.getValues()[0][0],
        setValues(values) {
          if(values.length!==height||values.some(r=>r.length!==width))throw Error('Range size mismatch');
          for(let r=0;r<height;r++) { while(sh.data().length<row+r)sh.data().push([]);
            for(let c=0;c<width;c++)sh.data()[row+r-1][col+c-1]=values[r][c]??'';
          }changed.add(sh.name);return range;
        },
        setValue:v=>range.setValues([[v]]),
        clearContent:()=>range.setValues(Array.from({length:height},()=>Array(width).fill(''))),
        setNumberFormat:()=>range,setFontWeight:()=>range,setBackground:()=>range,setWrap:()=>range
      };
      return range;
    }
    appendRow(values) { const index=this.getLastRow();this.data()[index]=values.map(v=>v??'');changed.add(this.name);return this; }
    deleteRow(row) { return this.deleteRows(row,1); }
    deleteRows(row,n) { this.data().splice(row-1,n);changed.add(this.name);return this; }
    insertRowsAfter() { return this; }
    clear() { sheets[this.name]=[];changed.add(this.name);return this; }
    clearContents() { return this.clear(); }
    setFrozenRows() { return this; }
    setColumnWidth() { return this; }
    autoResizeColumns() { return this; }
  }
  const book={
    getSheets:()=>Object.keys(sheets).map(n=>new Sheet(n)),
    getSheetByName:n=>Object.hasOwn(sheets,n)?new Sheet(n):null,
    insertSheet:n=>{if(Object.hasOwn(sheets,n))throw Error('Sheet already exists');sheets[n]=[];changed.add(n);return new Sheet(n);},
    getId:()=>properties.SOURCE_SPREADSHEET_ID||'',
    getName:()=> '匿名評圖牆',
    getUrl:()=> 'https://docs.google.com/spreadsheets/d/'+(properties.SOURCE_SPREADSHEET_ID||'')+'/edit'
  };
  const prop={getProperty:k=>properties[k]??null,getProperties:()=>({...properties}),setProperty:(k,v)=>{properties[k]=String(v);propsDirty=true;return prop;},deleteProperty:k=>{delete properties[k];propsDirty=true;return prop;}};
  const localCache=new Map();
  const cache={get:k=>localCache.get(k)??null,put:(k,v)=>localCache.set(k,String(v)),remove:k=>localCache.delete(k),putAll:o=>Object.entries(o).forEach(([k,v])=>localCache.set(k,v)),getAll:keys=>Object.fromEntries(keys.filter(k=>localCache.has(k)).map(k=>[k,localCache.get(k)]))};
  function formatDate(date,zone,format) {
    const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(x=>[x.type,x.value]));
    return format.replace(/yyyy|MM|dd|HH|mm|ss/g,k=>({yyyy:p.year,MM:p.month,dd:p.day,HH:p.hour,mm:p.minute,ss:p.second}[k]));
  }
  const noopLock={waitLock(){},tryLock:()=>true,releaseLock(){}};
  return {
    services:{SpreadsheetApp:{getActiveSpreadsheet:()=>book,flush(){}},PropertiesService:{getScriptProperties:()=>prop},
      CacheService:{getScriptCache:()=>cache},LockService:{getScriptLock:()=>noopLock,getUserLock:()=>noopLock},
      Utilities:{getUuid:randomUUID,formatDate,computeHmacSha256Signature:(m,k)=>[...createHmac('sha256',k).update(m).digest()],
        base64EncodeWebSafe:v=>Buffer.from(v).toString('base64url')+'='.repeat((4-Buffer.from(v).toString('base64url').length%4)%4),
        base64Encode:v=>Buffer.from(v).toString('base64'),base64Decode:v=>[...Buffer.from(v,'base64')],
      },Logger:{log(){}},console:{log(){},error(){}}},
    changes:()=>Object.fromEntries([...changed].map(k=>[k,sheets[k]])),
    properties:()=>properties,dirty:()=>changed.size>0||propsDirty,
    backup(label){backupLabel=label;return {name:label,url:'https://supabase.com/dashboard/project/crmprxlncvxrpqcqnzhv'};},
    backupLabel:()=>backupLabel
  };
}
