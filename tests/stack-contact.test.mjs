import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSheet,Sheet,length,sub,add,scale} from '../engine.js';
import {prepareStackFold} from '../crease.js';
import {inspectStack,orderedStack,resolveStack} from '../stack-contact.js';
import {fixtures} from './bleed-fixtures.mjs';

const half=(y=0)=>prepareStackFold(makeSheet(),[-.5,y],[.5,y]).fold(180,1,true);
const quarter=()=>prepareStackFold(half(),[0,-.5],[0,0]).fold(180,1,true);
const top=15*21+10,bottom=5*21+10;
const safe=s=>{
  const {pairs,crossed,minimum}=inspectStack(s);
  assert.ok(pairs>0);
  assert.equal(crossed,0);
  assert.ok(minimum>=-1e-9,'minimum gap '+minimum);
};
function drag(s,i,delta,radius=.185) {
  const handles=new Map();
  for(const [j,p] of s.uv.entries()) {
    const t=1-length(sub(p,s.uv[i]))/radius;
    if(t>0) handles.set(j,add(s.pos[j],scale(delta,t*t*(3-2*t))));
  }
  return s.relax(handles,8,.7,true,.05,1);
}

test('a closed stack at rest stays closed and a local press leaves the far side alone',()=>{
  for(const s of [half(),quarter()]) {
    const old=structuredClone(s.pos);
    s.relax([],8,.7,true,.05,1);
    assert(s.pos.every((p,i)=>length(sub(p,old[i]))<1e-12));
    safe(s);
  }
  const s=half(),old=structuredClone(s.pos);
  assert.equal(drag(s,top+6,[0,0,-.05],.29),'contact');
  assert(s.pos[top+6][2]<-.04&&s.pos[bottom+6][2]<-.04);
  for(const [i,[u]] of s.uv.entries()) if(u<.3) assert(length(sub(s.pos[i],old[i]))<1e-6);
  safe(s);
});

test('front and rear grabs move the stack at zero clearance, yet lifting away is free',()=>{
  for(const [i,dz] of [[top,-.09],[bottom,.09],[top,.09],[bottom,-.09]]) {
    const s=half();
    drag(s,i,[0,0,dz]);
    safe(s);
    assert(s.pos[i][2]/dz>.85);
    const other=s.pos[i===top?bottom:top][2];
    if((i===top)===(dz<0)) assert(other/dz>.85);
    else assert(Math.abs(other)<1e-6);
  }
});

test('offset, nested and nonmatching triangulations still move on a mixed large pointer jump',()=>{
  for(const [s,i] of [[half(.013),top],[quarter(),110]]) {
    const before=s.data();
    drag(s,i,[.03,0,-.25]);
    assert(s.pos[i][2]<-.15);
    assert(s.pos.every(p=>Math.abs(p[2])<=.25000001));
    safe(s);
    const restored=new Sheet(JSON.parse(JSON.stringify(s.data())));
    assert.deepEqual(restored.tris,before.tris);
    assert.deepEqual(restored.uv,before.uv);
    assert.deepEqual(restored.ranks,before.ranks);
    safe(restored);
  }
});

test('a fixed floor and an immovable anchor have precedence over a driven point',()=>{
  for(const pin of [true,false]) {
    const s=half(),before=structuredClone(s.pos);
    s.pos[top][2]=-.27;
    const anchors=new Map();
    (pin?s.pins:anchors).set(bottom,before[bottom].slice());
    assert.equal(resolveStack(s,before,new Map([[top,s.pos[top]]]),anchors),'contact');
    assert.deepEqual(s.pos[bottom],before[bottom]);
    assert(Math.abs(s.pos[top][2])<1e-10);
    safe(s);
  }
});

test('two crossing strips with no contained corners require edge-edge constraints',()=>{
  const pos=[[-1,-.02,0],[1,-.02,0],[0,.025,0],[-.02,-1,0],[-.02,1,0],[.025,0,0]];
  const s=new Sheet({pos,uv:pos.map(p=>p.slice(0,2)),tris:[[0,1,2],[3,4,5]],ranks:[0,1]});
  const before=structuredClone(pos);
  for(const i of [3,4,5]) s.pos[i][2]=-.6;
  const audit=inspectStack(s);
  assert.equal(audit.crossed,1);
  assert(Math.abs(audit.minimum+.6)<1e-10);
  assert.equal(resolveStack(s,before),'contact');
  safe(s);
  // An impossible correction restores the last valid coordinates atomically.
  s.pos=structuredClone(before);
  for(const i of [3,4,5]) s.pos[i][2]=-.6;
  const fixed=new Map(s.pos.entries());
  assert.equal(resolveStack(s,before,new Map(),fixed),'blocked');
  assert.deepEqual(s.pos,before);
});

test('old stack defects can be diagnosed without mutation and fixed by height alone',()=>{
  for(const kind of ['stack','quarter','detail','crumpled']) {
    const {sheet:s}=fixtures[kind]();
    s.cover={face:1,forward:[0,0,-1]};
    const before=s.data();
    const audit=inspectStack(s);
    assert(audit.crossed>0&&audit.worst);
    assert.deepEqual(s.data(),before);
    assert.equal(resolveStack(s,before.pos),'contact');
    safe(s);
    const after=s.data();
    assert.deepEqual(after.pos.map(p=>p.slice(0,2)),before.pos.map(p=>p.slice(0,2)));
    assert.deepEqual({...after,pos:before.pos},before);
  }
});

test('softening a stack still changes its shape without leaving an inverted layer',()=>{
  const s=half();
  s.soften(1.4,74);
  assert(s.pos.some(p=>Math.abs(p[2])>.005));
  safe(s);
});

test('unranked and partially rotated sheets are never flattened into an assumed order',()=>{
  const tilted=prepareStackFold(half(),[0,-.5],[0,0]).fold(112,1,true);
  for(const s of [tilted,makeSheet(),makeSheet('base'),fixtures.legacy().sheet]) {
    const old=s.data();
    assert.equal(orderedStack(s),false);
    assert.equal(inspectStack(s),undefined);
    assert.equal(resolveStack(s,old.pos),undefined);
    assert.deepEqual(s.data(),old);
  }
});
