import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSheet,add,scale,dot,cross,sub,length,unit} from '../engine.js';
import {prepareStackFold} from '../crease.js';
import {firstContact,inspectIntersections} from '../sweep.js';
import {inspectStack} from '../stack-contact.js';
import {stabilize} from '../coating.js';
import {layerPriority,layersAt} from '../paper.js';

const fold=(angle,s=makeSheet())=>prepareStackFold(s,[-.5,0],[.5,0]).fold(angle,1,true);
const openStack=angle=>prepareStackFold(fold(180),[0,-.5],[0,0]).fold(angle,1,true);
const brush=(s,initial,center,radius,offset)=>{
  const handles=new Map();
  for(const [i,p] of s.uv.entries()) {
    const t=1-length(sub(p,s.uv[center]))/radius;
    if(t>0) handles.set(i,add(initial[i],scale(offset,t*t*(3-2*t))));
  }
  return handles;
};

test('repeated fast inward pulls stop before crossing and the reverse drag remains free',()=>{
  for(const angle of [135,160,-160]) {
    const s=fold(angle),start=structuredClone(s.pos),center=325,side=Math.sign(angle);
    s.pins.set(0,start[0].slice());
    let stops=0;
    for(const dz of [-.04,-.12,-.31,-.37,-.37,-.04,.10]) {
      const previous=structuredClone(s.pos);
      const result=s.relax(brush(s,start,center,.29,[0,0,side*dz]),8,.7,true,.05,1);
      if(result==='stopped') stops++;
      assert.equal(firstContact(s,previous,s.pos),undefined);
      assert.equal(inspectIntersections(s).crossed,0);
      assert.deepEqual(s.pos[0],start[0]);
      if(dz===-.37) assert((start[center][2]-s.pos[center][2])*side>.03);
    }
    assert(stops>=3);
    assert(Math.abs((s.pos[center][2]-start[center][2])*side-.1)<1e-8);
  }
});

test('partially opened folded packets preserve each local order even when one side stands vertical',()=>{
  for(const angle of [90,120,160,-160]) {
    const s=openStack(angle),start=structuredClone(s.pos),center=320;
    const n=s.rankAxes[s.tris.findIndex(t=>t.includes(center))];
    s.relax([],8,.7,true,.05,1);
    assert(s.pos.every((p,i)=>length(sub(p,start[i]))<1e-10));
    s.relax(brush(s,start,center,.185,scale(n,-.10)),8,.7,true,.05,1);
    assert(dot(n,sub(s.pos[center],start[center]))<-.07);
    assert.equal(inspectIntersections(s).crossed,0);
    for(const axis of [n,[0,0,1]]) {
      const x=unit(cross(axis,[0,1,0])),y=cross(axis,x);
      const faces=s.tris.map((_,i)=>i).filter(i=>dot(s.rankAxes[i],axis)>.9999);
      const group={tris:faces.map(i=>s.tris[i]),ranks:faces.map(i=>s.ranks[i]),
        pos:s.pos.map(p=>[dot(p,x),dot(p,y),dot(p,axis)])};
      const audit=inspectStack(group);
      assert(audit.pairs>0);
      assert.equal(audit.crossed,0);
    }
  }
});

test('a turned flap cannot hide behind a more distant surface when colour stabilization is enabled',()=>{
  for(const angle of [135,160,-160]) {
    const s=fold(angle),side=Math.sign(angle),forward=[0,0,side],normals=s.normals();
    const drawing=s.tris.map((triangle,i)=>({
      i,triangle,points:triangle.map(j=>s.pos[j].map((x,k)=>k===2?side*x:x)),
      priority:layerPriority(s,i,forward),side:dot(normals[i],forward)>0?1:2
    }));
    const hits=layersAt([.013,-.15],stabilize(s,drawing,forward),s);
    assert.equal(hits.length,2);
    assert(hits[0].uv[1]>.5&&hits[0].z>hits[1].z);
  }
});

test('a spatial inspection reports a material point without moving either triangle',()=>{
  const s={tris:[[0,1,2],[3,4,5]],pos:[[-1,0,0],[1,0,0],[0,1,0],
    [0,.2,.34],[.13,.23,-.1],[-.06,.21,-.23]]};
  const old=structuredClone(s);
  const {crossed,first:{from,to,t}}=inspectIntersections(s);
  assert.equal(crossed,1);
  assert(Math.abs(s.pos[from][2]*(1-t)+s.pos[to][2]*t)<1e-10);
  assert.deepEqual(s,old);
});
