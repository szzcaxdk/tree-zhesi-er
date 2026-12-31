import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSheet,add,scale,sub,length,rotate,unit} from '../engine.js';
import {prepareStackFold} from '../crease.js';
import {repairFoldovers,limitFoldovers} from '../anti-foldover.js';

const reversed=sheet=>sheet.normals().filter(n=>n[2]<0).length;
function pull(sheet,delta) {
  const handles=new Map();
  for(const [i,uv] of sheet.uv.entries()) {
    const t=1-length(sub(uv,sheet.uv[220]))/.29;
    if(t>0) handles.set(i,add(sheet.pos[i],scale(delta,t*t*(3-2*t))));
  }
  sheet.relax(handles,8,.7,true,.05,1);
}

test('live drag corrects actual triangle orientation while preserving the pointer and the paper border',()=>{
  for(const dx of [.23,.36,.46]) {
    const s=makeSheet();
    const reference=structuredClone(s.pos);
    pull(s,[dx,0,.1]);
    const before=s.data(),initial=reversed(s);
    assert.ok(initial>=12);
    const result=repairFoldovers(s,{reference,locked:[220]});
    assert.equal(result.detected,initial);
    assert.equal(result.remaining,0);
    assert.equal(reversed(s),0);
    assert.deepEqual(s.pos[220],before.pos[220]);
    for(const {a,b,other} of s.edges) if(other===undefined) {
      assert.deepEqual(s.pos[a],before.pos[a]);
      assert.deepEqual(s.pos[b],before.pos[b]);
    }
    assert.deepEqual(s.uv,before.uv);
    assert.deepEqual(s.tris,before.tris);
  }
});

test('an extreme interior drag stops before crossing the border and resumes in the other direction',()=>{
  const s=makeSheet(),reference=structuredClone(s.pos);
  s.pins.set(0,s.pos[0].slice());
  const previous=reference.map(([x,y,z])=>[x+.14*(1-4*x*x)*(1-4*y*y),y,z]);
  pull(s,[.67,.025,0]);
  assert.ok(repairFoldovers(s,{reference,locked:[220]}).remaining>0);
  assert.ok(limitFoldovers(s,reference,previous));
  assert.ok(s.pos[220][0]>.14&&s.pos[220][0]<.5);
  assert.equal(reversed(s),0);
  assert.deepEqual(s.pos[0],reference[0]);
  const stop=s.pos;
  s.pos=structuredClone(previous);
  assert.equal(limitFoldovers(s,reference,stop),false);
  assert.deepEqual(s.pos,previous);
});

test('an old sculpt with no reference can be inspected without mutation and repaired locally',()=>{
  const s=makeSheet();
  pull(s,[.36,0,.10]);
  const before=s.data();
  const audit=repairFoldovers(s,{iterations:0});
  assert.equal(audit.detected,40);
  assert.equal(audit.moved,0);
  assert.deepEqual(s.data(),before);
  const result=repairFoldovers(s);
  assert.equal(result.remaining,0);
  assert.ok(result.moved<50);
  assert.equal(reversed(s),0);
  assert.ok(s.pos[220][2]>.085);
  assert.deepEqual(s.pos[84],before.pos[84]);
});

test('a genuine unranked 155 degree turned corner survives correction of an unrelated spike',()=>{
  const s=makeSheet();
  s.pos=s.pos.map(p=>p[0]+p[1]<=.9?p:rotate(p,[.45,.45,0],unit([1,-1,0]),155*Math.PI/180));
  const original=s.data(),corner=reversed(s);
  s.pos[220]=[.065,.003,.012];
  assert.equal(reversed(s),corner+2);
  const result=repairFoldovers(s);
  assert.equal(result.detected,2);
  assert.equal(result.remaining,0);
  assert.equal(reversed(s),corner);
  for(const [i,[u,v]] of s.uv.entries()) if(u+v>1.7) assert.deepEqual(s.pos[i],original.pos[i]);
});

test('layer ranks, crease vertices and both crease normals are preserved during local repair',()=>{
  const s=prepareStackFold(makeSheet(),[-.5,0],[.5,0]).fold(180,1,true);
  s.pos[320][0]+=.08;
  const initial=s.data(),normals=s.normals();
  const repaired=repairFoldovers(s);
  assert.ok(repaired.moved>0);
  assert.equal(repaired.remaining,0);
  const next=s.normals();
  for(const {a,b,face,other,ridge} of s.edges) if(ridge) {
    assert.deepEqual(s.pos[a],initial.pos[a]);
    assert.deepEqual(s.pos[b],initial.pos[b]);
    assert.deepEqual(next[face],normals[face]);
    assert.deepEqual(next[other],normals[other]);
  }
  assert.deepEqual(s.ranks,initial.ranks);
  assert.deepEqual(s.data().memory,initial.memory);
});

test('pinned defects are reported as unresolved without overriding pins',()=>{
  const s=makeSheet();
  s.pos[220]=[.065,.003,.012];
  s.pos.forEach((p,i)=>s.pins.set(i,p.slice()));
  const before=s.data();
  assert.deepEqual(repairFoldovers(s),{detected:2,remaining:2,moved:0});
  assert.deepEqual(s.data(),before);
});

test('ordinary folds and an undamaged planar sheet receive no correction',()=>{
  for(const s of [makeSheet(),makeSheet('sample'),makeSheet('base')]) {
    const before=s.data();
    assert.deepEqual(repairFoldovers(s),{detected:0,remaining:0,moved:0});
    assert.deepEqual(s.data(),before);
  }
});
