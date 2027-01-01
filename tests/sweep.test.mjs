import test from 'node:test';
import assert from 'node:assert/strict';
import {firstContact,inspectIntersections} from '../sweep.js';

const pair={tris:[[0,1,2],[3,4,5]]};
const floor=z=>[[-.5,-.4,z],[.5,-.4,z],[0,.5,z]];
const tip=z=>[[0,0,z],[.08,.04,.14],[-.08,.04,.18]];
const probe=z=>[[0,0,z],[.04,.02,z+.002],[-.04,.02,z+.001]];

function expectHit(sheet,before,after,t,faces=[0,1]) {
  const saved=structuredClone({sheet,before,after});
  const hit=firstContact(sheet,before,after);
  assert.ok(hit,'missed a transverse crossing');
  assert.ok(Math.abs(hit.time-t)<1e-8,`expected t=${t}, got ${hit.time}`);
  assert.deepEqual([...hit.faces].sort((a,b)=>a-b),faces);
  assert.deepEqual({sheet,before,after},saved);
}

test('a single moving tip meets the face interior from either side, independent of winding',()=>{
  const start=[...floor(0),...tip(.27)], end=[...floor(0),...tip(-.63)];
  expectHit(pair,start,end,.3);
  const flip=points=>points.map(([x,y,z])=>[x,y,-z]);
  expectHit({tris:[[5,4,3],[2,1,0]]},flip(start),flip(end),.3);
});

test('a fast sweep finds a brief crossing even though both endpoint poses are clear',()=>{
  // The whole triangle passes the barrier between t=.1737 and t=.1757.
  const start=[...floor(0),...probe(.1737)], end=[...floor(0),...probe(-.8263)];
  expectHit(pair,start,end,.1737);
  expectHit(pair,end,start,.8243);
});

test('two edge interiors meet before any vertex reaches the other triangle',()=>{
  // In y >= 0 the moving face has height z + y/2 + 1.875x, x >= 0.
  // Its first contact is (0,0,0) on the two open segments 0–1 and 3–4.
  // No vertex of either triangle projects into the opposite footprint.
  const pose=z=>[[-.4,0,0],[.4,0,0],[.18,.14,0],
    [0,-.3,z-.15],[0,.3,z+.15],[.08,-.2,z+.05]];
  expectHit(pair,pose(.3),pose(-.5),.375);
  expectHit(pair,pose(0),pose(-.01),0);
  assert.equal(firstContact(pair,pose(0),pose(.01)),undefined);
});

test('a tip on a boundary or corner can move away but cannot enter the paper',()=>{
  const pose=(left,dir,z)=>[[left,0,0],[1,0,0],[0,1,0],[0,0,z],[.2,.2*dir,.25],[.15,.1*dir,.18]];
  for(const left of [-1,0]) {
    expectHit(pair,pose(left,1,0),pose(left,1,-.01),0);
    assert.equal(firstContact(pair,pose(left,1,0),pose(left,1,.01)),undefined);
    assert.equal(firstContact(pair,pose(left,-1,0),pose(left,-1,-.01)),undefined);
  }
});

test('a mesh seam cannot act as a slit, while a real outside edge remains free',()=>{
  const sheet={tris:[[0,1,2],[0,2,3],[4,5,6]]};
  const pose=z=>[[-1,-1,0],[1,-1,0],[1,1,0],[-1,1,0],[0,0,z],[.2,.2,.1],[-.3,-.3,.15]];
  expectHit(sheet,pose(0),pose(-.2),0,[0,2]);
  assert.equal(firstContact(sheet,pose(0),pose(.2)),undefined);
  assert.equal(firstContact(sheet,pose(-.2),pose(.2)),undefined);
  assert.equal(inspectIntersections(sheet,pose(-.2)).crossed,2);
  assert.equal(inspectIntersections(sheet,pose(0)).crossed,0);
  const edge={tris:sheet.tris.slice(1)};
  assert.equal(firstContact(edge,pose(0),pose(-.2)),undefined);
  assert.equal(inspectIntersections(edge,pose(-.2)).crossed,0);
});

test('two moving, tilted faces meet at the same relative time after rigid translation',()=>{
  const r=Math.SQRT1_2;
  const pose=t=>[...floor(.2*t),...probe(.3-.6*t)].map(([x,y,z])=>[
    r*(x-y)+1.2+.25*t, r*(r*(x+y)-z)-.8-.17*t, r*(r*(x+y)+z)+.4+.09*t
  ]);
  expectHit(pair,pose(0),pose(1),.375);
});

test('a rotating and stretching face can cross twice with equal endpoint signs',()=>{
  // The face lies on z = tx. Its signed volume with the tip is
  // (1+t) * (t-.25) * (t-.75) / 2; checking just t=0,1 misses both roots.
  const pose=t=>[[0,0,0],[1,0,t],[0,1+t,0],
    [.5-.5*t,.2,.09375],[.05,.25,.4],[.1,.15,.35]];
  expectHit(pair,pose(0),pose(1),.25);
  expectHit(pair,pose(1),pose(0),.25);
});

test('the earliest barrier wins even when it is enumerated last',()=>{
  const sheet={tris:[...pair.tris,[6,7,8]]};
  const pose=z=>[...floor(-.2),...probe(z),...floor(.1)];
  expectHit(sheet,pose(.4),pose(-.6),.3,[1,2]);
});

test('touching only at the endpoint, staying still and retreating from contact are allowed',()=>{
  const touch=[...floor(0),...tip(0)], away=[...floor(0),...tip(.2)];
  assert.equal(firstContact(pair,away,touch),undefined);
  assert.equal(firstContact(pair,touch,touch),undefined);
  assert.equal(firstContact(pair,touch,away),undefined);
  expectHit(pair,touch,[...floor(0),...tip(-.2)],0);
});

test('a tip already penetrating the face can withdraw without being trapped',()=>{
  const old=[...floor(0),...tip(-.04)], clear=[...floor(0),...tip(.2)];
  assert.equal(firstContact(pair,old,clear),undefined);
  // Ignoring the existing intersection must not suppress a new one nearby.
  const stack={tris:[...pair.tris,[6,7,8]]};
  const pose=z=>[...floor(0),...tip(z),...floor(.3)];
  expectHit(stack,pose(-.04),pose(.4),.34/.44,[1,2]);
});

test('a shared material edge is a hinge even when the flaps sweep across one another',()=>{
  const hinge={tris:[[0,1,2],[1,0,3]]};
  const pose=z=>[[-.4,0,0],[.4,0,0],[0,.4,0],[0,.2,z]];
  assert.equal(firstContact(hinge,pose(.25),pose(-.25)),undefined);
});

test('sharing only one material corner does not excuse a crossing beyond that corner',()=>{
  const fan={tris:[[0,1,2],[0,3,4]]};
  const pose=z=>[[0,0,0],[1,0,0],[0,1,0],[.3,.3,z],[.2,.4,.37]];
  expectHit(fan,pose(.2),pose(-.2),.5);
});

test('overlapping swept bounds and plane crossings outside the finite face are harmless',()=>{
  const pose=z=>[...floor(0),...probe(z).map(([x,y,h])=>[x+.38,y+.32,h])];
  assert.equal(firstContact(pair,pose(.2),pose(-.3)),undefined);
});

test('a purely tangential touch at mid-step and coplanar sliding are allowed',()=>{
  // The tip's height above the turning face is (t-.5)^2 / 2.
  const pose=t=>[[0,0,0],[1,0,t],[0,1,0],
    [.5-.5*t,.2,.125],[.05,.25,.4],[.1,.15,.35]];
  assert.equal(firstContact(pair,pose(0),pose(1)),undefined);
  const slide=x=>[...floor(0),[x,0,0],[x+.08,0,0],[x,.08,0]];
  assert.equal(firstContact(pair,slide(-.7),slide(.7)),undefined);
});
