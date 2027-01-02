const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const listeners={},calls=[],pending=[];let identity='1::學生',failUndo=false;
const document={addEventListener(k,f){(listeners[k]??=[]).push(f);},querySelector(){return null;}},window={};
vm.runInNewContext(fs.readFileSync('social-ui.js','utf8'),{window,document,localStorage:{getItem:()=>null},CSS:{escape:x=>x},queueMicrotask(){},setTimeout});
const rows=Array.from({length:125},(_,i)=>({id:'w'+i,studentSeat:'2',studentName:'同學',assignment:'作業',driveLink:'https://example.test/photo.jpg',liked:false,likes:0,dismissed:false,discussion:{peers:[]}}));
const ui=window.SocialUI.create({classId:()=>'',className:()=>'',identity:()=>identity,teacher:()=>false,teacherPass:()=>'',render(){},notify(){},image:()=>'<img>',request:async(action,p)=>{calls.push({action,p});if(action==='publicClasses')return {classes:[]};if(action==='socialGallery')return {ok:true,assignments:['作業'],rows:structuredClone(rows)};if(failUndo&&(p.liked===false||p.dismissed===false))return {ok:false,error:'offline'};return new Promise(resolve=>pending.push({action,p,resolve}));}});
const click=(attr,id)=>{const button={dataset:{swipeLove:id,swipeDismiss:id},hasAttribute:k=>k===attr},e={target:{closest:q=>q.includes('[data-swipe-undo]')?button:null}};return Promise.all((listeners.click||[]).map(f=>f(e)));};
const first=()=>ui.galleryHtml().match(/<article data-swipe-work="([^"]+)"/)?.[1];
const canUndo=()=>/data-swipe-undo\s+title=/.test(ui.galleryHtml());
const flush=()=>new Promise(r=>setImmediate(r));
const resolvePending=()=>pending.splice(0).forEach(x=>x.resolve(x.action==='socialLike'?{ok:true,liked:x.p.liked,likes:x.p.liked?1:0}:{ok:true,dismissed:x.p.dismissed}));
(async()=>{
 await ui.load();const seen=[],swipes=[];
 for(let i=0;i<125;i++){const id=first();assert(id);seen.push(id);swipes.push(click(i%2?'data-swipe-love':'data-swipe-dismiss',id));}
 assert.equal(new Set(seen).size,125);assert.equal(first(),undefined);assert(canUndo(),'undo remains available when the entire deck is consumed');
 const undo=[];for(let i=124;i>=0;i--){assert(canUndo(),'history must not stop after one, 30, 60 or 100 cards');undo.push(click('data-swipe-undo'));assert.equal(first(),seen[i],'each press immediately returns the preceding card');}
 assert(!canUndo(),'disabled only after reaching the first card');
 assert.equal(pending.length,125,'undo requests remain ordered behind pending swipes');resolvePending();await Promise.all(swipes);await flush();
 assert.equal(pending.length,125);assert(pending.every(x=>x.p.liked===false||x.p.dismissed===false));resolvePending();await Promise.all(undo);
 assert(!canUndo());
 const id=first(),swipe=click('data-swipe-love',id);resolvePending();await swipe;
 failUndo=true;await click('data-swipe-undo');assert(canUndo(),'failed undo stays in the history for retry');assert.notEqual(first(),id);
 failUndo=false;const retry=click('data-swipe-undo');assert.equal(first(),id);resolvePending();await retry;assert(!canUndo());
 const next=click('data-swipe-dismiss',id);resolvePending();await next;assert(canUndo());identity='3::另一位同學';ui.syncContext();await ui.load();assert(!canUndo(),'history is isolated from other accounts');
 console.log('PASS: 125 immediate consecutive back steps, no fixed history cap, reverse order and like/skip restoration, queued background writes, empty-deck undo, failure retry and account isolation.');
})().catch(e=>{console.error(e);process.exitCode=1;});
