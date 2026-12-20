'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/engine.cjs');
const cue = (id, start, end, text = 'Line ' + id, settings = '') => ({id,start,end,text,settings});
const clock = (start, end, text, index = '') => index + (index ? '\n' : '') + C.stamp(start, ',') + ' --> ' + C.stamp(end, ',') + '\n' + text;

test('Manual times and SubRip clocks accept documented forms', () => {
  for (const [s, n] of [['0',0],['4.4',4400],['4,040',4040],[' 01:02.3 ',62300],['03:01:02,001',10862001],['999:59:59.999',C.LIMIT],['0:01',1000]]) {
    assert.equal(C.parseTime(s),n,s);
  }
  for (const s of ['','.4','00:60.400','0:60:01','02:11.9999','3e1','-0.1','1000:00:01,000','3600000','NaN','00:01.']) assert.throws(()=>C.parseTime(s),s);
});
test('Stamp round-trips every generated sample and max supported duration', () => {
  let seed = 12345678;
  for (let i=0;i<4000;i++) {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    const n=seed%(C.LIMIT+1);
    assert.equal(C.parseTime(C.stamp(n)),n);
    assert.equal(C.parseTime(C.stamp(n,',')),n);
  }
  assert.equal(C.stamp(C.LIMIT),'999:59:59.999');
  assert.throws(()=>C.stamp(C.LIMIT+1)); assert.throws(()=>C.stamp(-1));
});
test('SRT accepts CRLF, BOM, numeric IDs, position settings and multiline Unicode text', () => {
  const body='\ufeff\r\n12\r\n00:00:01,001 --> 00:00:03,004 X1:41 Y1:20\r\n<i>Ça va?</i>\r\n你好.\r\n \r\n00:00:05.000 --> 00:00:06.000\r\n🌊\r\n';
  const parsed=C.parseSrt(body);
  assert.deepEqual(parsed,[cue(1,1001,3004,'<i>Ça va?</i>\n你好.',' X1:41 Y1:20'),cue(2,5000,6000,'🌊')]);
  assert.deepEqual(C.parseSrt(C.exportSrt(parsed)),parsed);
  assert.equal(C.plain(parsed[0].text),'Ça va?\n你好.');
  assert.equal(C.plain('{\\an8}<font color="red"><b>Line</b></font> <name>'), 'Line <name>');
});
test('SRT errors are specific and do not silently ignore cue blocks', () => {
  for (const body of ['',' \n ','WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nx','garbage','1\n00:00:99,001 --> 00:00:99,004\ntest','01:00:00,000 --> 00:00:03,000\nBackwards','00:00:03,000 --> 00:00:03,000\nZero','00:00:03,000 --> 00:00:04,000\n ']) assert.throws(()=>C.parseSrt(body),body);
  assert.throws(()=>C.parseSrt(clock(1,5,'first')+'\n\nmissing'),/Cue 2/);
  assert.throws(()=>C.parseSrt(Array.from({length:12001},()=>clock(1,5,'x')).join('\n\n')),/12,000/);
  assert.equal(C.parseSrt(Array.from({length:12000},()=>clock(1,5,'x')).join('\n\n')).length,12000);
});
test('Decode accepts UTF-8 and both BOM-marked UTF-16 forms, rejects invalid or large files', () => {
  const bytes = Buffer.from('あ—é','utf16le'), be = Buffer.from(bytes); be.swap16();
  for (const buf of [Buffer.from('あ—é'),Buffer.concat([Buffer.from([239,187,191]),Buffer.from('あ—é')]),Buffer.concat([Buffer.from([255,254]),bytes]),Buffer.concat([Buffer.from([254,255]),be])]) assert.equal(C.decode(buf),'あ—é');
  assert.throws(()=>C.decode(Buffer.from([0xc3,0x28])),/UTF-8/);
  assert.throws(()=>C.decode(Buffer.from([0,65])),/Unicode/);
  assert.throws(()=>C.decode(new Uint8Array(C.INPUT_BYTES+1)),/5 MiB/);
});
test('Two anchors hit exact starts and adjust cue ends with the same scale', () => {
  const m=C.model({source:4000,target:4400},{source:34000,target:35600});
  assert.equal(m.scale,1.04); assert.equal(m.intercept,240); assert.equal(m.drift,1200);
  for (const [n,expect] of [[0,240],[4000,4400],[34000,35600],[44000,46000],[46000,48080]]) assert.equal(C.mapTime(n,m),expect);
  const list=[cue(1,4000,5800),cue(2,44000,46000)];
  const out=C.retime(list,m);
  assert.deepEqual(out.cues,[cue(1,4400,6272),cue(2,46000,48080)]);
  assert.equal(out.maxShift,2080); assert.equal(list[1].end,46000);
});
test('One anchor shifts, equal deltas keep scale one and empty anchors leave cues unchanged', () => {
  assert.equal(C.mapTime(39,C.model({source:20,target:60})),79);
  assert.equal(C.mapTime(39,C.model({source:20,target:60},{source:30,target:70})),79);
  assert.deepEqual(C.retime([cue(1,0,1000)],C.model()).cues,[cue(1,0,1000)]);
});
test('Edge time bounds, equal timestamps and reversed anchors are rejected', () => {
  assert.throws(()=>C.model({source:-1,target:0}),/valid/);
  assert.throws(()=>C.model({source:0.1,target:0}),/valid/);
  assert.throws(()=>C.model({source:0,target:0},{source:1,target:C.LIMIT+1}),/valid/);
  assert.throws(()=>C.model({source:21,target:39},{source:21,target:50}),/after/);
  assert.throws(()=>C.model({source:21,target:39},{source:20,target:41}),/after/);
  assert.throws(()=>C.model({source:21,target:39},{source:25,target:39}),/after/);
  assert.throws(()=>C.mapTime(C.LIMIT,C.model({source:0,target:1})),/1000 hours/);
});
test('Negative cues are removed or clipped, not duplicated or wrapped', () => {
  const out=C.retime([cue(1,0,1000),cue(2,1000,2200),cue(3,2200,3500)],C.model({source:1500,target:0}));
  assert.deepEqual(out.cues,[cue(2,0,700),cue(3,700,2000)]);
  assert.equal(out.clipped,1); assert.equal(out.dropped,1); assert.equal(out.byId.has(1),false);
  assert.equal(out.flags.get(2),'Trimmed at zero'); assert.equal(out.flags.get(1),'Before zero');
  assert.equal(C.retime([cue(1,1,2)],C.model({source:2,target:0})).dropped,1);
  const sample=C.exportSrt(out.cues); assert.ok(sample.startsWith('1\r\n00:00:00,000 --> 00:00:00,700\r\nLine 2'));
  assert.equal(C.exportSrt([]),'');
});
test('Tiny but positive cues survive quantization; half ties are away from zero', () => {
  const m=C.model({source:5000,target:0},{source:6000,target:1});
  assert.equal(C.mapTime(5500,m),1);
  assert.equal(C.mapTime(4500,m),-1);
  const o=C.retime([cue(1,4980,5000),cue(2,5000,5001),cue(3,5001,5002)],m);
  assert.equal(o.dropped,1);
  assert.equal(o.lengthened,2); assert.ok(o.cues.every(c=>c.end-c.start===1));
});
test('1,800 generated exact anchors and transforms agree with independent arithmetic', () => {
  let seed=802342;
  const next = n => ((seed=(Math.imul(seed,1103515245)+12345)>>>0)%n);
  for (let i=0;i<1800;i++) {
    const src=100000+next(1000000), dst=1000000+next(100000);
    const d1=1+next(16), d2=1+next(16), span=(2+next(20000))*d1;
    const m=C.model({source:src,target:dst},{source:src+span,target:dst+span/d1*d2});
    const n=next(20000)-10000;
    assert.equal(C.mapTime(src+n*d1,m),dst+n*d2);
    assert.equal(C.mapTime(src,m),dst);
    assert.equal(C.mapTime(src+span,m),dst+span/d1*d2);
  }
});
test('Active captions support out-of-order, overlapping cues and exclusive end', () => {
  const index=C.makeIndex([cue(1,50,100),cue(2,10,150),cue(3,50,70),cue(4,120,140)]);
  for(const [ms,expected] of [[9,[]],[10,[2]],[50,[2,1,3]],[69,[2,1,3]],[70,[2,1]],[100,[2]],[120,[2,4]],[150,[]]]) {
    assert.deepEqual(C.activeAt(index,ms).map(c=>c.id),expected);
  }
  assert.deepEqual(C.activeAt(C.makeIndex([]),0),[]);
});
test('Index agrees with independent linear search across 1,000 generated samples', () => {
  const cues=Array.from({length:380},(_,i)=>{const t=(i*1987)%3000;return cue(i+1,t,t+(i%50)*3+1)});
  const index=C.makeIndex(cues);
  for(let i=0;i<1000;i++) {
    const t=(i*627)%3200;
    assert.deepEqual(C.activeAt(index,t).map(c=>c.id), cues.filter(c=>c.start<=t&&c.end>t).sort((a,b)=>a.start-b.start||a.id-b.id).map(c=>c.id));
  }
});

