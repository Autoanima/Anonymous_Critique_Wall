const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const listeners={},window={},document={addEventListener(k,f){listeners[k]=f;}};
vm.runInNewContext(fs.readFileSync('teacher-score-picker.js','utf8'),{window,document,Event:class{constructor(type,options){this.type=type;this.bubbles=options.bubbles;}}});
const html=window.TeacherScorePicker.html(85);assert.equal((html.match(/data-score-points=/g)||[]).length,10);assert(html.includes('type="hidden" name="score" value="85"'));assert(html.includes('8.5／10'));assert(!html.includes('type="number"'));
assert(window.TeacherScorePicker.html(null).includes('請點選分數'));
let events=0;const input={value:'85',dispatchEvent(e){assert.equal(e.type,'input');assert(e.bubbles);events++;}},status={textContent:''},buttons=Array.from({length:10},(_,i)=>({dataset:{scorePoints:String(i+1)},setAttribute(k,v){this[k]=v;},closest:()=>picker})),picker={querySelector:q=>q.startsWith('input')?input:status,querySelectorAll:()=>buttons};
listeners.click({target:{closest:()=>buttons[7]}});assert.equal(input.value,'80');assert.equal(buttons[7]['aria-pressed'],'true');assert.equal(buttons[8]['aria-pressed'],'false');assert(status.textContent.includes('80 分'));assert.equal(events,1);
listeners.click({target:{closest:()=>buttons[9]}});assert.equal(input.value,'100');assert.equal(buttons[9]['aria-pressed'],'true');assert.equal(events,2);
console.log('PASS: ten horizontal score choices, 1–10 to percentage conversion, legacy grade preservation, selected state and draft input events.');
