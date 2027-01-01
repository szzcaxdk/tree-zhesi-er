import {projectedFace,overlaps} from './overlap.js';
import {limitMotion} from './sweep.js';

// A planar fold stores an order along the original +Z, independent of the
// camera, pixel colours and the optional preview override. Partly rotated
// stacks have different local axes and cannot use this global order.
export function orderedStack(sheet) {
  return !sheet.rankAxes && !!sheet.ranks?.some(r=>r!==sheet.ranks[0]);
}

// Sweep the XY bboxes. Visit each pair only once, bottom first. The overlap
// includes edge/edge crossings even when no vertex lies in the other face.
function visitOverlaps(sheet,visit) {
  const list=sheet.tris.map((tri,i)=>projectedFace(tri,i,sheet.pos,sheet.ranks[i]));
  list.sort((a,b)=>a.left-b.left);
  for(let i=0;i<list.length;i++) {
    const f=list[i];
    for(let j=i+1;j<list.length;j++) {
      const g=list[j];
      if(g.left>=f.right-1e-12) break;
      if(f.priority===g.priority||f.bottom>=g.top-1e-12||g.bottom>=f.top-1e-12) continue;
      const first=f.priority<g.priority;
      const a=first?f:g,b=first?g:f;
      const polygon=overlaps(a,b,1e-12);
      if(polygon&&visit(a,b,polygon)===false) return false;
    }
  }
  return true;
}

// A read-only check of the actual geometry, including old projects.
// Report the material point on the upper sheet at the worst inversion.
export function inspectStack(sheet) {
  if(!orderedStack(sheet)) return;
  let pairs=0,crossed=0,minimum=Infinity,worst;
  visitOverlaps(sheet,(_a,b,polygon)=>{
    pairs++;
    let bad=false;
    for(const {gap,wb} of polygon) {
      if(gap < -1e-8) bad=true;
      if(gap>=minimum) continue;
      minimum=gap;
      if(bad) worst={triangle:b.triangle,weights:wb};
    }
    if(bad) crossed++;
  });
  return {pairs,crossed,minimum,worst};
}

// Keep the sculpted XY coordinates. Solve unilateral contact along the
// stack normal, allowing separation and exact coincidence. A handle is
// heavier than free paper, but it can yield against a pinned layer.
function solve(sheet,mobility,tolerance=2e-10) {
  const pos=sheet.pos,z=pos.map(p=>p[2]);
  const lo=Math.min(...z),hi=Math.max(...z);
  if(hi-lo<=tolerance) return;
  // Store sparse rows in flat arrays, as a dense stack can have thousands
  // of small constraints. Sum shared hinge contributions before computing
  // mobility: one material vertex cannot be pushed two different ways.
  const offsets=[0],ids=[],weights=[],motion=[];
  function add(start,i,w) {
    if(Math.abs(w)<1e-12) return;
    for(let k=start;k<ids.length;k++) if(ids[k]===i) {
      weights[k]+=w;
      return;
    }
    ids.push(i);
    weights.push(w);
  }
  let conflict=false;
  const complete=visitOverlaps(sheet,(a,b,polygon)=>{
    for(const {wa,wb,gap} of polygon) {
      if(gap < -tolerance) conflict=true;
      const start=ids.length;
      // Bound the scratch space even on pathologically dense imports.
      if(start>1000000) return false;
      for(let k=0;k<3;k++) {
        add(start,a.triangle[k],-wa[k]);
        add(start,b.triangle[k],wb[k]);
      }
      let norm=0;
      for(let k=start;k<ids.length;k++) norm+=mobility[ids[k]]*weights[k]**2;
      if(norm<1e-20) {
        if(gap < -tolerance) return false;
        ids.length=weights.length=start;
        continue;
      }
      for(let k=start;k<ids.length;k++) motion.push(mobility[ids[k]]*weights[k]/norm);
      offsets.push(ids.length);
    }
  });
  if(!complete) return 'blocked';
  if(!conflict) return;
  for(let pass=0;pass<48;pass++) {
    let corrected=false;
    for(let row=1;row<offsets.length;row++) {
      const start=offsets[row-1],end=offsets[row];
      let gap=0;
      for(let k=start;k<end;k++) gap+=z[ids[k]]*weights[k];
      if(gap>=-tolerance) continue;
      // A tiny barycentric weight must not catapult an unheld point
      // beyond the full height range of the proposed move.
      for(let k=start;k<end;k++) {
        const v=ids[k];
        z[v]=Math.min(hi,Math.max(lo,z[v]-gap*motion[k]));
      }
      corrected=true;
    }
    if(!corrected) {
      for(let i=0;i<pos.length;i++) if(z[i]!==pos[i][2]) {
        pos[i]=[pos[i][0],pos[i][1],z[i]];
      }
      return 'contact';
    }
  }
  return 'blocked';
}

export function resolveStack(sheet,previous,handles=new Map(),anchors=new Map()) {
  if(!orderedStack(sheet)) return;
  const mobility=sheet.pos.map((_,i)=>sheet.pins.has(i)||anchors.has(i)?0:handles.has(i)?.035:1);
  // Coincident inner and outer hinges must not drift past each other when
  // stretching the interior. Keep unheld creases aligned in XY. If the
  // brush itself spans nested hinges, try holding their XY as well.
  const nested=sheet.edges.some(e=>e.ridge&&Math.abs(sheet.ranks[e.face]-sheet.ranks[e.other])>1);
  function align(includeHeld) {
    let changed=false;
    for(const {a,b,ridge} of sheet.edges) if(ridge) for(const i of [a,b]) {
      if(!includeHeld&&handles.has(i)) continue;
      const [x,y]=previous[i],p=sheet.pos[i];
      if(x===p[0]&&y===p[1]) continue;
      sheet.pos[i]=[x,y,p[2]];
      changed=true;
    }
    return changed;
  }
  if(nested) align(false);
  let result=solve(sheet,mobility);
  if(result==='blocked'&&align(true)) result=solve(sheet,mobility);
  if(result!=='blocked') return result;
  // Infeasible pins or a very dense stack must not commit a crossing.
  sheet.pos=previous.map(p=>p.slice());
  return 'blocked';
}

// Half opening a folded stack leaves several layers on *each* side of
// the hinge. They can be exactly coincident from the start, so a swept
// intersection test alone cannot tell which layer was in front. Use the
// transported stack axes saved by prepareStackFold, never the view ray.
function localStacks(sheet) {
  const groups=new Map(),owner=[],joint=new Set();
  for(const [i,axis] of sheet.rankAxes.entries()) {
    const key=axis.join(',');
    let group=groups.get(key);
    if(!group) {
      group={axis,vertices:[],indices:new Map(),tris:[],ranks:[]};
      groups.set(key,group);
    }
    group.ranks.push(sheet.ranks[i]);
    group.tris.push(sheet.tris[i].map(v=>{
      if(owner[v]&&owner[v]!==group) joint.add(v);
      owner[v]=group;
      if(!group.indices.has(v)) {
        group.indices.set(v,group.vertices.length);
        group.vertices.push(v);
      }
      return group.indices.get(v);
    }));
  }
  const stacks=[...groups.values()].filter(orderedStack);
  return {stacks,joint};
}

function solveLocal(sheet,group,joint,handles,anchors) {
  const {vertices,axis}=group;
  const norm=Math.hypot(...axis);
  if(norm<1e-10) return 'blocked';
  const [x,y,z]=axis.map(n=>n/norm);
  const r=Math.hypot(x,y);
  const u=r?[-y/r,x/r,0]:[1,0,0];
  const v=[-z*u[1],z*u[0],x*u[1]-y*u[0]];
  group.pos=vertices.map(i=>{
    const [a,b,c]=sheet.pos[i];
    return [a*u[0]+b*u[1],a*v[0]+b*v[1]+c*v[2],a*x+b*y+c*z];
  });
  const heights=group.pos.map(p=>p[2]);
  const mobility=vertices.map(i=>joint.has(i)||sheet.pins.has(i)||anchors.has(i)?0:handles.has(i)?.035:1);
  const result=solve(group,mobility,1e-13);
  if(result==='contact') for(const [k,i] of vertices.entries()) {
    const d=group.pos[k][2]-heights[k];
    if(!d) continue;
    const [a,b,c]=sheet.pos[i];
    sheet.pos[i]=[a+x*d,b+y*d,c+z*d];
  }
  return result;
}

export function guardMotion(sheet,previous,handles=new Map(),anchors=new Map()) {
  if(orderedStack(sheet)) return resolveStack(sheet,previous,handles,anchors);
  if(!sheet.rankAxes||!sheet.ranks) return limitMotion(sheet,previous);
  const {stacks,joint}=localStacks(sheet);
  if(!stacks.length) return limitMotion(sheet,previous);
  // Keep the joint of nested packets together. Independent normal
  // corrections at a common vertex would invalidate the preceding solve.
  for(const i of joint) sheet.pos[i]=previous[i].slice();
  const include=(a,b)=>{
    const p=sheet.rankAxes[a],q=sheet.rankAxes[b];
    return p[0]!==q[0]||p[1]!==q[1]||p[2]!==q[2]||sheet.ranks[a]===sheet.ranks[b];
  };
  let result;
  // Shortening a step changes the overlap polygons. Recheck local order
  // and the path to the corrected destination before accepting it.
  for(let attempt=0;attempt<3;attempt++) {
    for(const group of stacks) {
      const status=solveLocal(sheet,group,joint,handles,anchors);
      if(status==='blocked') {
        sheet.pos=previous.map(p=>p.slice());
        return status;
      }
      result??=status;
    }
    if(!limitMotion(sheet,previous,include)) return result;
    result='stopped';
  }
  sheet.pos=previous.map(p=>p.slice());
  return 'blocked';
}
