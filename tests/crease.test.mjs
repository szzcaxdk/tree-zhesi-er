import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSheet,Sheet,dot,length,sub,cross} from '../engine.js';
import {prepareCrease,prepareStackFold,isStackFlat,ridgeLines} from '../crease.js';

const axis=[[-.5,0],[.5,0]];
const fold=(sheet,degrees=180,side=1)=>prepareStackFold(sheet,...axis).fold(degrees,side,true);
const close=(x,y,tolerance=1e-9)=>assert.ok(Math.abs(x-y)<tolerance,`${x} ≠ ${y}`);
const frontFace=(sheet,rank)=>sheet.ranks.findIndex(r=>r===rank);
const creaseLengths=sheet=>ridgeLines(sheet).map(({a,b,type})=>type+length(sub(a,b)).toFixed(6)).sort();

// Check a connected unit-square mesh with no new paper boundary, no
// collapsed triangles, no stretch, no flipped material winding.
function checkSheet(sheet) {
  let area=0, perimeter=0;
  for(const triangle of sheet.tris) {
    const [a,b,c]=triangle.map(i=>[...sheet.uv[i],0]);
    const signed=cross(sub(b,a),sub(c,a))[2];
    assert.ok(signed>0);
    area+=signed/2;
  }
  for(const {a,b,d,rest} of sheet.edges) {
    close(length(sub(sheet.pos[a],sheet.pos[b])),rest);
    if(d===undefined) perimeter+=rest;
  }
  close(area,1);
  close(perimeter,4);
  assert.equal(sheet.uv.length-sheet.edges.length+sheet.tris.length,1);
  assert.equal(sheet.tris.length,sheet.ranks.length);
}

test('two perpendicular half folds reverse the moving stack and change crease polarity across the first fold',()=>{
  const lower=fold(makeSheet());
  const restore=new Sheet(JSON.parse(JSON.stringify(lower.data())));
  const quarter=prepareStackFold(restore,[0,-.5],[0,0]).fold(180,1,true);
  checkSheet(quarter);
  assert.equal(isStackFlat(quarter),true);
  assert.deepEqual(creaseLengths(quarter),['M0.500000','V0.500000','V1.000000']);
  quarter.tris.forEach(([a,b,c],i)=>{
    const x=quarter.uv[a][0]+quarter.uv[b][0]+quarter.uv[c][0];
    const y=quarter.uv[a][1]+quarter.uv[b][1]+quarter.uv[c][1];
    assert.equal(quarter.ranks[i],x<1.5?(y<1.5?3:2):(y<1.5?0:1));
  });
  assert.ok(quarter.pos.every(([x,y,z])=>x>=-1e-9&&y<=1e-9&&z===0));
});

test('positive and negative folds work on both sides of a 22.5 degree line, without altering the source',()=>{
  const source=makeSheet(),before=source.data();
  const a=[-.5,-.301],b=[.5,-.301+Math.tan(Math.PI/8)];
  const prepared=prepareStackFold(source,a,b);
  for(const [i,p] of prepared.line.entries()) close(length(sub(p,[a,b][i])),0);
  for(const sign of [1,-1]) for(const angle of [-180,-77,112,180]) {
    const output=prepared.fold(angle,sign,true);
    checkSheet(output);
    assert.equal(isStackFlat(output),Math.abs(angle)===180);
    assert.equal(ridgeLines(output).length,1);
    assert.equal(ridgeLines(output)[0].type,angle<0?'M':'V');
    const normals=output.normals();
    output.tris.forEach((t,i)=>{
      if(Math.abs(angle)!==180) close(dot(normals[i],output.rankAxes[i]),1);
      else assert.equal(output.ranks[i],Number((normals[i][2]<0)===(angle>0)));
    });
    if(!isStackFlat(output)) assert.throws(()=>prepareStackFold(output,...axis),/平整/);
  }
  assert.deepEqual(source.data(),before);
  assert.deepEqual(prepared.fold(0).data(),before);
});

test('choosing a single flap keeps coincident corners distinct and blocks motions through intervening paper',()=>{
  const lower=fold(makeSheet());
  const seedFace=lower.ranks.lastIndexOf(1);
  const upper=prepareStackFold(lower,[-.5,-.25],[.5,-.25],{seedFace});
  assert.throws(()=>upper.fold(-180,-1),/挡住/);
  assert.throws(()=>upper.fold(150,1),/另一侧/);
  const result=upper.fold(180,-1,true);
  checkSheet(result);
  assert.deepEqual(creaseLengths(result),['M1.000000','V1.000000']);
  assert.equal(new Set(result.ranks).size,3);
  lower.uv.forEach(([,v],i)=>{
    if(v<=.75) assert.deepEqual(result.pos[i],lower.pos[i]);
    else close(result.pos[i][1],v-1);
  });
  const bottom=prepareStackFold(lower,[-.5,-.25],[.5,-.25],{seedFace:frontFace(lower,0)});
  assert.throws(()=>bottom.fold(180,-1),/挡住/);
  checkSheet(bottom.fold(-180,-1,true));
});

test('a seed triangle crossing the axis can move to either side',()=>{
  const source=makeSheet();
  const y=.023;
  const seedFace=source.tris.findIndex(t=>t.some(i=>source.pos[i][1]>y)&&t.some(i=>source.pos[i][1]<y));
  const prepared=prepareStackFold(source,[-.5,y],[.5,y],{seedFace});
  checkSheet(prepared.fold(180,1,true));
  checkSheet(prepared.fold(180,-1,true));
});

test('reopening a prior crease removes its ridge and angle without ghost lines',()=>{
  for(const angle of [180,-180]) {
    const source=makeSheet();
    const folded=fold(source,angle);
    const seedFace=folded.tris.length-1;
    const reopen=prepareStackFold(folded,...axis,{seedFace});
    const half=reopen.fold(angle/2,-1,true);
    checkSheet(half);
    assert.deepEqual(creaseLengths(half),[angle>0?'V1.000000':'M1.000000']);
    const flat=reopen.fold(angle,-1,true);
    checkSheet(flat);
    assert.deepEqual(ridgeLines(flat),[]);
    assert.deepEqual(flat.candidates(),[]);
    source.pos.forEach((p,i)=>close(length(sub(p,flat.pos[i])),0));
  }
});

test('pins on the moving flap prevent stretching, while hinge pins are safe',()=>{
  const s=makeSheet();
  s.pins.set(220,s.pos[220].slice());
  s.pins.set(440,s.pos[440].slice());
  const prepared=prepareStackFold(s,...axis);
  assert.throws(()=>prepared.fold(90,1),/固定点/);
  const folded=prepared.fold(180,-1,true);
  checkSheet(folded);
  for(const [i,p] of s.pins) assert.deepEqual(p,folded.pos[i]);
});

test('multiple unaligned cuts preserve one continuous sheet and the original bend memories',()=>{
  let s=makeSheet();
  for(const [a,b,angle,sign] of [
    [[-.48,-.072],[.46,.18],180,1],
    [[.047,-.45],[.27,.2],-180,-1],
    [[-.42,-.207],[.1,-.138],180,-1],
    [[-.271,.1],[-.253,-.5],180,-1]
  ]) {
    s=prepareStackFold(s,a,b).fold(angle,sign,true);
    checkSheet(s);
    assert.ok(s.edges.every(e=>!e.ridge||Math.abs(e.angle)===Math.PI));
  }
  assert.ok(ridgeLines(s).length>=4);
});

test('free-mode crease still works on a non-flat sheet',()=>{
  const s=makeSheet('base');
  const next=prepareCrease(s,[.2,0],[.76,1]).fold(75,1,true);
  assert.ok(next.edges.some(e=>e.ridge));
  assert.ok(next.pos.every(p=>p.every(Number.isFinite)));
});
