import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSheet,Sheet,sub,length,cross,add,scale} from '../engine.js';
import {prepareStackFold,ridgeLines} from '../crease.js';
import {prepareTip} from '../sharp.js';

function close(a,b) {
  assert.ok(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`);
}

function checkMesh(sheet) {
  assert.equal(sheet.uv.length-sheet.edges.length+sheet.tris.length,1);
  let area=0;
  for(const tri of sheet.tris) {
    const [a,b,c]=tri.map(i=>[...sheet.uv[i],0]);
    const size=cross(sub(b,a),sub(c,a))[2]/2;
    assert.ok(size>0);
    area+=size;
  }
  close(area,1);
  const outer=sheet.edges.filter(e=>e.other===undefined);
  close(outer.reduce((sum,e)=>sum+e.rest,0),4);
  for(const {a,b} of outer) assert.ok([0,1].some(axis=>
    [0,1].some(v=>[a,b].every(i=>Math.abs(sheet.uv[i][axis]-v)<1e-8))));
}

test('paper edges and corners each pull into two planar facets with a straight ridge and a stationary exterior',()=>{
  const source=makeSheet();
  const before=source.data();
  for(const index of [0,1,10,19,20,210,230,420,430,440]) {
    for(const width of [.04,.07,.15,.20]) {
      const {sheet,group,onRidge}=prepareTip(source,index,width);
      checkMesh(sheet);
      const weights=new Map(group);
      assert.equal(weights.get(index),1);
      const initial=sheet.pos.map(p=>p.slice());
      for(const [i,w] of group) {
        assert.ok(w>0&&w<=1);
        sheet.pos[i]=add(initial[i],scale([.253,-.171,.29],w));
      }
      sheet.pos.forEach((p,i)=>{
        if(!weights.has(i)) assert.deepEqual(p,initial[i]);
      });
      const normals=new Set(sheet.normals().map(n=>n.map(v=>Math.round(v*1e7)).join(',')));
      assert.equal(normals.size,3);
      assert.ok(normals.has('0,0,10000000'));
      const ridge=sheet.edges.filter(e=>onRidge(sheet.uv[e.a])&&onRidge(sheet.uv[e.b]));
      close(ridge.reduce((s,e)=>s+e.rest,0),.27+width*.65);
      const end=sheet.uv.findIndex((p,i)=>onRidge(p)&&!weights.has(i));
      close(ridge.reduce((s,e)=>s+length(sub(sheet.pos[e.a],sheet.pos[e.b])),0),
        length(sub(sheet.pos[end],sheet.pos[index])));
    }
  }
  assert.deepEqual(source.data(),before);
});

test('repeated pulls with the same root and width do not refine the mesh again',()=>{
  const prepared=prepareTip(makeSheet(),210,.123);
  for(const [i,w] of prepared.group) prepared.sheet.pos[i][2]+=.5*w;
  const again=prepareTip(prepared.sheet,210,.123);
  assert.deepEqual(again.sheet.tris,prepared.sheet.tris);
  assert.deepEqual(again.sheet.uv,prepared.sheet.uv);
  assert.deepEqual(again.group,prepared.group);
});

test('pins inside the moving part block a pull, while pins on the outline stay put',()=>{
  const sheet=makeSheet();
  sheet.pins.set(31,sheet.pos[31].slice());
  assert.throws(()=>prepareTip(sheet,10),/固定点/);
  assert.throws(()=>prepareTip(sheet,220),/原纸/);
  sheet.pins.clear();
  sheet.pins.set(12,sheet.pos[12].slice());
  const prepared=prepareTip(sheet,10,.1);
  assert.deepEqual(prepared.sheet.pins,sheet.pins);
  assert.equal(new Map(prepared.group).has(12),false);
});

test('refining across a crease retains bend data, layer order and orientation on every child triangle',()=>{
  for(const degrees of [180,97]) {
    const source=prepareStackFold(makeSheet(),[-.5,-.35],[.5,-.271]).fold(degrees,1,true);
    const {sheet}=prepareTip(source,10);
    checkMesh(sheet);
    assert.deepEqual(ridgeLines(sheet),ridgeLines(source));
    for(const e of sheet.edges) if(e.ridge) {
      close(e.angle,-degrees*Math.PI/180);
      close(e.plastic,length(sub(sheet.pos[e.c],sheet.pos[e.d])));
    }
    const restored=new Sheet(JSON.parse(JSON.stringify(sheet.data())));
    assert.deepEqual(restored.ranks,sheet.ranks);
    assert.deepEqual(restored.rankAxes,sheet.rankAxes);
    sheet.tris.forEach((t,i)=>{
      const sum=t.reduce((s,j)=>s+sheet.uv[j][1]-.15-.079*sheet.uv[j][0],0);
      assert.equal(sheet.ranks[i],Number(sum>0));
      if(degrees!==180) close(sheet.rankAxes[i][2],sum>0?Math.cos(degrees*Math.PI/180):1);
    });
  }
});
