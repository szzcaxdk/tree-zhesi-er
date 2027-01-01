import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSheet,length,sub,dot,unit,scale} from '../engine.js';
import {prepareStackFold} from '../crease.js';
import {prepareContact} from '../contact.js';
import {firstContact,inspectIntersections} from '../sweep.js';
import {locateMaterial} from '../paper.js';

const half=()=>prepareStackFold(makeSheet(),[-.5,0],[.5,0]).fold(180,1,true);
const lower=5*21+16,upper=15*21+16,tip=15*21+20;
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`);

function contact(sheet,mode,center,i=center,forward=[0,0,1]) {
  const radius=mode==='tuck'?.12:.15;
  const group=sheet.uv.flatMap((uv,j)=>{
    const t=1-length(sub(uv,sheet.uv[center]))/radius;
    return t>0&&!sheet.pins.has(j)?[[j,t*t*(3-2*t)]]:[];
  });
  return prepareContact(sheet,{mode,center,i,group,view:{forward}});
}

test('lifting the inner sheet carries its cover and leaves the distant paper in place',()=>{
  const s=half();
  const old=s.pos.map(p=>p.slice());
  const lift=contact(s,'lift',lower);
  assert.match(lift.message,/上方/);
  for(const h of [.173,.044,.25]) {
    lift.apply([0,.037,h]);
    close(s.pos[upper][2],h);
    close(s.pos[lower][2],h);
    for(let j=0;j<10;j++) for(let x=0;x<21;x++) {
      const bottom=21*j+x,top=21*(20-j)+x;
      assert.ok(s.pos[top][2]>=s.pos[bottom][2]-1e-9);
      if(x<=10) {
        assert.deepEqual(old[bottom],s.pos[bottom]);
        assert.deepEqual(old[top],s.pos[top]);
      }
    }
  }
});

test('a pinned cover blocks an inner lift before the sheet is changed',()=>{
  const s=half();
  s.pins.set(upper,s.pos[upper].slice());
  const old=s.data();
  assert.throws(()=>contact(s,'lift',lower),/固定点/);
  assert.deepEqual(s.data(),old);
});

test('a rear view reverses the order and direction of a lift',()=>{
  const s=half();
  contact(s,'lift',upper,upper,[0,0,-1]).apply([0,0,-.173]);
  close(s.pos[upper][2],-.173);
  close(s.pos[lower][2],-.173);
});

test('four-layer oblique lift propagates through every covering layer',()=>{
  const s=prepareStackFold(half(),[0,-.5],[0,0]).fold(180,1,true);
  const forward=unit([.17,-.5,.8]),before=s.pos.map(p=>p.slice());
  contact(s,'lift',lower,lower,forward).apply(scale(forward,.17));
  for(const i of [lower,upper,5*21+4,15*21+4]) close(dot(forward,sub(s.pos[i],before[i])),.17);
});

test('different triangulations retain order across an overlap, including points away from all vertices',()=>{
  const y=.013;
  const s=prepareStackFold(makeSheet(),[-.5,y],[.5,y]).fold(180,1,true);
  contact(s,'lift',lower).apply([0,0,.173]);
  for(const u of [.723,.762,.81,.866,.923]) for(const v of [.143,.189,.257,.284,.319,.354]) {
    const top=locateMaterial(s,[u,1+2*y-v]).pos[2];
    const bottom=locateMaterial(s,[u,v]).pos[2];
    assert.ok(top>=bottom-1e-8);
  }
});

test('closed and undersized pockets are rejected, with no hidden penetration of the next layer',()=>{
  const s=half();
  for(const gap of [0,.0093,.017]) {
    for(let j=0;j<210;j++) s.pos[j][2]=-gap;
    const old=s.data();
    assert.throws(()=>contact(s,'tuck',tip,upper),/先用.*挑层/);
    assert.deepEqual(s.data(),old);
  }
});

test('an opened pocket receives the tip between the chosen and next layers, without moving the floor',()=>{
  for(const h of [.018,.027,.173]) {
    const s=half();
    contact(s,'lift',upper).apply([0,0,h]);
    const floor=s.pos.slice(0,210).map(p=>p.slice());
    const before=structuredClone(s.pos);
    const tuck=contact(s,'tuck',tip,upper);
    assert.match(tuck.message,/周围纸料/);
    tuck.apply();
    tuck.apply();
    close(s.pos[tip][0],s.pos[upper][0]);
    close(s.pos[tip][1],s.pos[upper][1]);
    close(s.pos[tip][2],h-Math.min(h/2,.025));
    assert.ok(s.pos[tip][2]>s.pos[lower][2]);
    assert.ok(s.pos[tip][2]<s.pos[upper][2]);
    assert.deepEqual(s.pos.slice(0,210),floor);
    assert.equal(firstContact(s,before,s.pos),undefined);
    assert.equal(inspectIntersections(s).crossed,0);
  }
});

test('a wide opening at the tip cannot hide a collision beside it',()=>{
  const s=half();
  contact(s,'lift',upper).apply([0,0,.173]);
  s.pos[lower+1][2]=s.pos[upper+1][2]-.001;
  const old=s.data();
  assert.throws(()=>contact(s,'tuck',tip,upper),/更宽的间隙/);
  assert.deepEqual(s.data(),old);
});

test('tucking into a single sheet cannot silently fall back to free sculpting',()=>{
  const s=makeSheet();
  const before=s.data();
  assert.equal(contact(s,'lift',upper),undefined);
  assert.throws(()=>contact(s,'tuck',tip,upper),/没有夹层/);
  assert.deepEqual(s.data(),before);
  assert.equal(contact(half(),'grab',upper),undefined);
});

test('a direct tuck into an open fold works but cannot pass a bump halfway along the path',()=>{
  const s=prepareStackFold(makeSheet(),[-.5,0],[.5,0]).fold(160,1,true);
  const before=structuredClone(s.pos);
  const tuck=contact(s,'tuck',tip,upper);
  tuck.apply();
  assert.equal(firstContact(s,before,s.pos),undefined);
  assert.equal(inspectIntersections(s).crossed,0);
  const end=structuredClone(s.pos);
  s.pos=before;
  for(const p of [s.pos,end]) {
    p[lower+2][1]=p[upper][1];
    p[lower+2][2]=p[upper][2]-.0095;
  }
  assert.equal(inspectIntersections(s).crossed,0);
  assert.equal(inspectIntersections(s,end).crossed,0);
  const hit=firstContact(s,s.pos,end);
  assert(hit.time>.45&&hit.time<.48);
  const old=s.data();
  assert.throws(()=>contact(s,'tuck',tip,upper),/沿途/);
  assert.deepEqual(s.data(),old);
});

test('a tip that disappears from the layer picker cannot count as a successful tuck',()=>{
  const s=half();
  contact(s,'lift',tip-1).apply([0,0,.17]);
  const before=s.data();
  assert.throws(()=>contact(s,'tuck',tip,tip-1),/完整落在/);
  assert.deepEqual(s.data(),before);
});
