import test from 'node:test';
import assert from 'node:assert/strict';
import {makeSheet,Sheet,dot,length,sub} from '../engine.js';
import {prepareStackFold} from '../crease.js';
import {rasterize} from '../raster.js';
import {bisector,unprojectFlat,foldReferences,snapFold,layerPriority,layersAt,
  locateMaterial,patchEdges,distortion} from '../paper.js';

const near=(a,b)=>assert.ok(length(sub(a,b))<1e-8);
const fold=(s,a,b)=>prepareStackFold(s,...bisector(a,b)).fold(180,1,true);

test('the dragged corner lands at the pointer in front, back and oblique views',()=>{
  for(const [yaw,pitch] of [[0,0],[Math.PI,Math.PI],[-.32,.49],[.67,1.24]]) {
    const c=Math.cos(yaw),s=Math.sin(yaw),t=Math.cos(pitch),u=Math.sin(pitch);
    const right=[c,s,0],up=[-s*t,c*t,u],forward=[s*u,-c*u,t];
    const view={right,up,forward,size:300,mid:[250,180],center:[.27,-.09,.11]};
    for(const p of [[.5,.5,0],[-.5,.25,0],[-.35,-.1,0]]) {
      const v=sub(p,view.center);
      near(unprojectFlat([250+300*dot(v,right),180-300*dot(v,up)],view),p.slice(0,2));
    }
  }
  const half=fold(makeSheet(),[.5,.5],[.5,-.5]);
  near(half.pos.at(-1),[.5,-.5,0]);
  const quarter=fold(half,[.5,-.5],[-.5,-.5]);
  near(quarter.pos.at(-1),[-.5,-.5,0]);
  assert.ok(distortion(quarter)<1e-10);
});

test('front and back render the same layer as picking, including at a shared triangulation diagonal',()=>{
  const quarter=fold(fold(makeSheet(),[.5,.5],[.5,-.5]),[.5,-.5],[-.5,-.5]);
  const sheet=new Sheet(quarter.data());
  for(const z of [1,-1]){
    const forward=[0,0,z];
    const drawing=sheet.tris.map((triangle,i)=>({
      triangle,i,points:triangle.map(j=>sheet.pos[j].map((x,k)=>k===2?0:100*x+50)),
      color:[sheet.ranks[i],0,0],priority:layerPriority(sheet,i,forward)
    })).sort((a,b)=>b.priority-a.priority);
    const pixels=new Uint8Array(50*50*4),owners=new Int32Array(50*50);
    rasterize(drawing,50,50,1,pixels,new Float64Array(2500),owners);
    const hits=layersAt([17.5,17.5],drawing,sheet);
    assert.equal(hits.length,4);
    assert.equal(hits[0].i,owners[17*50+17]);
    assert.equal(pixels[4*(17*50+17)],z===1?3:0);
    for(const hit of hits) {
      near(locateMaterial(sheet,hit.uv).pos,hit.pos);
      const outline=patchEdges(sheet,hit.i);
      assert.ok(Math.abs(outline.reduce((sum,[a,b])=>sum+length(sub(sheet.uv[a],sheet.uv[b])),0)-2)<1e-8);
    }
  }
});

test('a small reverse-colored detail stays visible inside another face',()=>{
  const faces=[
    {i:0,points:[[0,0,0],[20,0,0],[0,20,0]],color:[0,0,255]},
    {i:1,points:[[4,4,.01],[6,4,.01],[4,6,.01]],color:[255,0,0]}
  ];
  const pixels=new Uint8Array(1600);
  rasterize(faces,20,20,1,pixels,new Float64Array(400));
  assert.equal(pixels[4*(20*4+4)],255);
  assert.equal(pixels[4*(20*3+4)],0);
});

test('snapping prioritizes true folded corners, edge midpoints and center',()=>{
  const refs=foldReferences(fold(makeSheet(),[.5,.5],[.5,-.5]));
  near(snapFold([.49,-.49],refs,.03),[.5,-.5]);
  near(snapFold([.018,-.25],refs,.03),[0,-.25]);
  near(snapFold([-.5,-.24],refs,.03),[-.5,-.25]);
  const p=[.265,-.243];
  near(snapFold(p,refs,.003),p);
});
