import test from 'node:test';
import assert from 'node:assert/strict';
import {foldPattern,importPattern,exportPattern} from '../interop.js';
import {solveFlat} from '../interop-worker.js';
import {length,sub,Sheet} from '../engine.js';
import {prepareStackFold,ridgeLines} from '../crease.js';

// Run the worker's geometry directly in Node. Keep the browser message boundary.
globalThis.Worker=class {
  postMessage(input) { this.onmessage({data:solveFlat(structuredClone(input))}); }
  terminate() {}
};

const line=(a,b,type)=>({a,b,type});
const horizontal=(y,type)=>line([0,y],[1,y],type);
const roundtrip=(lines,format='cp')=>importPattern(exportPattern(format,lines),format);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`);
function checkFlat(sheet) {
  assert.equal(sheet.uv.length-sheet.edges.length+sheet.tris.length,1);
  assert.ok(sheet.pos.every(p=>p[2]===0));
  assert.equal(sheet.ranks.length,sheet.tris.length);
  assert.ok(sheet.ranks.every(Number.isInteger));
  let border=0;
  for(const e of sheet.edges) {
    near(length(sub(sheet.pos[e.a],sheet.pos[e.b])),e.rest);
    if(e.d===undefined) border+=e.rest;
  }
  near(border,4);
}

for(const format of ['cp','fold']) test(format+' preserves UV, color side and ridge polarity',async()=>{
  for(const type of ['M','V']) {
    const {sheet,traces,peakLayers}=await roundtrip([horizontal(.25,type)],format);
    assert.equal(peakLayers,2);
    checkFlat(sheet);
    assert.equal(traces.length,1);
    near(traces[0].a[1],.25);
    const normals=sheet.normals();
    sheet.tris.forEach((face,i)=>{
      const folded=face.reduce((s,j)=>s+sheet.uv[j][1],0)<.75;
      assert.equal(folded,normals[i][2]<0);
      assert.equal(sheet.ranks[i],Number(folded===(type==='V')));
    });
    const ridges=sheet.edges.filter(e=>e.ridge);
    near(ridges.reduce((s,e)=>s+e.rest,0),1);
    assert.ok(ridges.every(e=>e.angle===(type==='V'?-Math.PI:Math.PI)));
  }
});

test('a saved imported half fold can be folded across all layers and re-solved',async()=>{
  const half=await roundtrip([horizontal(.5,'V')]);
  const copy=new Sheet(JSON.parse(JSON.stringify(half.sheet.data())));
  const quarter=prepareStackFold(copy,[0,-.25],[0,.25]).fold(180,1,true);
  const {sheet,peakLayers}=await roundtrip(ridgeLines(quarter));
  checkFlat(sheet);
  assert.equal(peakLayers,4);
  assert.deepEqual(ridgeLines(sheet).map(l=>l.type).sort(),['M','V','V']);
});

test('trying a drawn CP preserves input coordinates and keeps a split crease connected',async()=>{
  const lines=[line([0,.25],[.55,.25],'M'),line([.55,.25],[1,.25],'M')];
  const original=structuredClone(lines);
  const {sheet,peakLayers}=await foldPattern(lines);
  checkFlat(sheet);
  assert.deepEqual(lines,original);
  assert.equal(peakLayers,2);
  assert.equal(ridgeLines(sheet).length,1);
});

test('two close creases are distinct even with an auxiliary line through them',async()=>{
  const lines=[horizontal(.5,'V'),horizontal(.505,'M'),line([.2,0],[.2,1],'F')];
  const {traces,sheet,peakLayers}=await roundtrip(lines);
  checkFlat(sheet);
  assert.equal(peakLayers,3);
  assert.equal(traces.filter(l=>l.type==='F').length,3);
  assert.equal(ridgeLines(sheet).length,2);
});

test('16 rays meeting at 22.5° keep the original unassigned traces and solve one stack',async()=>{
  const lines=Array.from({length:8},(_,i)=>{
    const x=Math.cos(i*Math.PI/8),y=Math.sin(i*Math.PI/8),r=.5/Math.max(Math.abs(x),Math.abs(y));
    return line([.5-r*x,.5-r*y],[.5+r*x,.5+r*y],'U');
  });
  const {traces,sheet,peakLayers}=await roundtrip(lines);
  checkFlat(sheet);
  assert.equal(peakLayers,16);
  assert.ok(traces.every(l=>l.type==='U'));
});

test('reject dangling, conflicting and locally valid but globally colliding creases',async()=>{
  await assert.rejects(roundtrip([line([0,0],[.5,.5],'V')]),/中断/);
  assert.throws(()=>exportPattern('cp',[horizontal(.5,'M'),horizontal(.5,'V')]),/同时/);
  await assert.rejects(roundtrip([horizontal(.5,'V'),line([.5,0],[.5,1],'M')]),/前川/);
  await assert.rejects(roundtrip([horizontal(.4,'V'),horizontal(.6,'V')]),/冲突|层序/);
});

const frame={
  vertices_coords:[[0,0],[.25,0],[1,0],[0,1],[.25,1],[1,1]],
  edges_vertices:[[0,1],[1,2],[2,5],[5,4],[4,3],[3,0],[1,4]],
  edges_assignment:['B','B','B','B','B','B','U'],faces_vertices:[[1,2,5,4],[0,1,4,3]]
};
const framed=(coords,orders)=>JSON.stringify({...frame,file_frames:[
  {frame_classes:['foldedForm'],vertices_coords:coords,faceOrders:orders}
]});
test('FOLD order references the second face normal, including flipped faces',async()=>{
  const xy=frame.vertices_coords.map(([x,y])=>[x===0?.5:x,y]);
  for(const sign of [1,-1]) {
    const {sheet}=await importPattern(framed(xy,[[0,1,sign]]),'fold');
    checkFlat(sheet);
    assert.equal(ridgeLines(sheet)[0].type,sign===1?'V':'M');
  }
  await assert.rejects(importPattern(framed(xy,[[0,1,-1],[0,1,1]]),'fold'),/冲突/);
});

test('an explicit 3D FOLD frame retains its actual heights',async()=>{
  const xyz=frame.vertices_coords.map(([x,y])=>[Math.max(x,.25),y,x===0?.25:0]);
  const {sheet,peakLayers}=await importPattern(framed(xyz,[]),'fold');
  assert.equal(peakLayers,undefined);
  sheet.pos.forEach((p,i)=>near(p[2],Math.max(.25-sheet.uv[i][0],0)));
});
