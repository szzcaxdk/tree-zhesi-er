// Run with node tests/bleed-fixtures.mjs --raw for the uncorrected z-buffer.
import {fileURLToPath} from 'node:url';
import {makeSheet, Sheet, rotate, unit, dot} from '../engine.js';
import {prepareStackFold} from '../crease.js';
import {layerPriority, layersAt} from '../paper.js';
import {rasterize} from '../raster.js';

const side = 320;
const front = [35,92,210], back = [252,185,82];
const identity = (_,drawing) => drawing;

function layered({detail=false,legacy=false}={}) {
  let source = prepareStackFold(makeSheet(),[-.5,0],[.5,0]).fold(180,1,true);
  if (detail) {
    // Only the upper sheet's outer corner turns back. Its 16 x 16 px square
    // contains a folded triangular flap and a triangle of exposed lower paper.
    const seedFace = source.tris.findIndex(t => t.every(i =>
      source.uv[i][0] >= .95 && source.uv[i][1] >= .95));
    source = prepareStackFold(source,[.45,-.5],[.5,-.45],{seedFace}).fold(180,-1,true);
  }
  if (legacy) {
    // Old free sculpting projects retain a crease but no explicit z ranks.
    source.ranks = undefined;
    source.uv.forEach(([,v],i) => { if (v>.5) source.pos[i][2] = .004; });
  }
  const sheet = new Sheet(source.data());
  sheet.uv.forEach(([u,v],i) => {
    if (v<=.5 || (detail && u>.8 && v>.8)) return;
    sheet.pos[i][2] = (Math.round(u*20+v*20)%2 ? -1 : 1)*.004;
  });
  return {source,sheet};
}

function fourLayers() {
  const half=prepareStackFold(makeSheet(),[-.5,0],[.5,0]).fold(180,1,true);
  const source=prepareStackFold(half,[0,-.5],[0,.5]).fold(180,-1,true);
  const sheet=new Sheet(source.data());
  sheet.uv.forEach(([u,v],i) => {
    if (u!==.5 && v!==.5) sheet.pos[i][2]=.004*Math.sin(13*i);
  });
  return {source,sheet};
}

function crumpled() {
  // Two bent layers with several irregular dents and a deliberately turned
  // corner. Preserve the same curved outline and lighting in both views.
  const {source,sheet}=layered({detail:true});
  for(let i=0;i<sheet.pos.length;i++) {
    const [x,y]=source.pos[i], [u,v]=sheet.uv[i];
    const turn=.17, w=.8+.18*Math.sin(x*5+1.6);
    const a=x+.04*Math.cos(y*7+x*3), b=(y+.25)*w+.025*Math.sin(9*x);
    const z=.043*Math.sin(11*x+7*y)+.019*Math.cos(24*y-5*x);
    const p=[a*Math.cos(turn)-b*Math.sin(turn),b*Math.cos(turn)+a*Math.sin(turn),z];
    source.pos[i]=p;
    const dent=.004+.012*Math.sin(16*x+12*y)*Math.cos(20*y-6*x)+.004*Math.sin(59*x+39*y);
    sheet.pos[i]=[p[0],p[1],z+(v>.5&&!(u>.8&&v>.8)?dent:0)];
  }
  return {source,sheet};
}

function interiorSpike() {
  const source = makeSheet(), sheet = makeSheet();
  // A perturbed 20 x 20 grid, no physical crease or layer order. Two adjacent
  // triangles invert inside an otherwise continuous field of front paper.
  sheet.pos[220] = [.065,.003,.012];
  sheet.pos[221][2] = .018;
  sheet.pos[222][2] = -.015;
  return {source,sheet};
}

function freePress(gap,radius,remember) {
  // Legacy unranked sculpt: keep the fold and margins untouched. A small
  // deep dent can overwhelm a large shallow gap if votes use depth alone.
  const source=makeSheet();
  source.uv.forEach(([u,v],i) => {
    if (v>.5) source.pos[i]=[u-.5,.5-v,gap];
  });
  if (remember) source.remember(.2,true);
  const sheet=new Sheet(source.data());
  sheet.uv.forEach(([u,v],i) => {
    if (v>.55 && v<1 && ((u-.5)/2)**2+(v-.75)**2 < radius**2)
      sheet.pos[i][2] = -Math.sign(gap)*.018;
  });
  return {source,sheet};
}

function freeCorner() {
  const source = makeSheet();
  // A real, contiguous turn of a paper corner, without tags or layer ranks.
  // The 155 degree hinge follows an existing chain of mesh diagonals.
  source.pos = source.pos.map(p => p[0]+p[1] <= .9 ? p :
    rotate(p,[.45,.45,0],unit([1,-1,0]),155*Math.PI/180));
  return {source,sheet:new Sheet(source.data())};
}

export const fixtures = {
  stack: () => layered(),
  quarter: fourLayers,
  detail: () => layered({detail:true}),
  crumpled,
  legacy: () => layered({legacy:true}),
  coincident: () => {
    const {source,sheet}=freePress(.001,0,true);
    sheet.pos.forEach(p=>{p[2]=0;});
    return {source,sheet};
  },
  press: () => freePress(.001,.12,true),
  unsigned: () => freePress(-.008,.24,false),
  spike: interiorSpike,
  corner: freeCorner
};

function draw(sheet,z,stabilize,tilt) {
  const yaw=tilt?-.32:0, pitch=tilt?.49:0;
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const right=[z*cy,z*sy,0],up=[-sy*cp,cy*cp,sp],forward=[z*sy*sp,-z*cy*sp,z*cp];
  const scale=tilt?side*.72:side;
  const pts = sheet.pos.map(p => [side/2+scale*dot(right,p),side/2-scale*dot(up,p),dot(forward,p)]);
  const sides=sheet.normals().map(n=>dot(n,forward)>=0?1:2);
  const drawing = sheet.tris.map((triangle,i) => {
    return {triangle,i,points:triangle.map(j => pts[j]),color:sides[i]===1?front:back,
      side:sides[i],priority:layerPriority(sheet,i,forward)};
  });
  if (sheet.ranks) drawing.sort((a,b) => b.priority-a.priority);
  const display = stabilize(sheet,drawing,forward), count = side*side;
  const pixels = new Uint8ClampedArray(count*4), owners = new Int32Array(count);
  rasterize(display,side,side,1,pixels,new Float64Array(count),owners);
  return {pixels,owners,sides,display};
}

export function measureBleed(name,z,stabilize=identity,tilt=false) {
  const {sheet,source} = fixtures[name]();
  // An oblique view legitimately shifts each vertex in XY. Compare only the
  // ownership of overlapping pixels on the *same* projected silhouette.
  const reference = (_,drawing) => drawing.map(f=>({...f,points:f.points.map(([x,y])=>[x,y,f.priority])}));
  const wanted = tilt ? draw(sheet,z,reference,true) : draw(source,z,identity,false);
  const actual = draw(sheet,z,stabilize,tilt);
  let paper=0, wrong=0, wrongOwner=0, lost=0, visibleFront=0, visibleBack=0, flap=0;
  for (let i=0;i<actual.owners.length;i++) {
    const p=i*4, a=actual.owners[i], b=wanted.owners[i];
    if (b>=0) paper++;
    if ((a<0)!==(b<0)) lost++;
    if (a>=0 && actual.pixels[p]===front[0]) visibleFront++;
    if (a>=0 && actual.pixels[p]===back[0]) visibleBack++;
    if (name==='detail' && a>=0 && sheet.ranks?.[a]===2) flap++;
    if (actual.pixels[p]!==wanted.pixels[p] || actual.pixels[p+1]!==wanted.pixels[p+1] ||
        actual.pixels[p+2]!==wanted.pixels[p+2] || actual.pixels[p+3]!==wanted.pixels[p+3]) wrong++;
    if (actual.sides[a] !== wanted.sides[b] ||
        sheet.ranks?.[a] !== source.ranks?.[b]) wrongOwner++;
  }
  // Check actual picker ownership at representative pixel centers, including
  // the dent, the small corner and the intentionally inverted central speck.
  let wrongPicker=0;
  const probes=[[179,159],[140,159],[310,313],[9,313],[160,240]];
  for(let y=13;y<side;y+=39) for(let x=17;x<side;x+=37) probes.push([x,y]);
  for(const [x,y] of probes) {
    const owner=actual.owners[y*side+x];
    if (owner<0) continue;
    const hit=layersAt([x+.5,y+.5],actual.display,sheet)[0];
    if (!hit || hit.side!==actual.sides[owner] || sheet.ranks?.[hit.i]!==sheet.ranks?.[owner]) wrongPicker++;
  }
  return {name,z,tilt,paper,wrong,wrongOwner,wrongPicker,lost,visibleFront,visibleBack,flap};
}

if (fileURLToPath(import.meta.url)===process.argv[1]) {
  const stabilize = process.argv.includes('--raw') ? identity : (await import('../coating.js')).stabilize;
  const tilt=process.argv.includes('--tilt');
  const names=tilt?['stack','quarter','detail']:Object.keys(fixtures);
  console.table(names.flatMap(name => [1,-1].map(z => measureBleed(name,z,stabilize,tilt))));
}
