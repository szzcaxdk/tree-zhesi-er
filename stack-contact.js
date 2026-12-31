import {projectedFace,overlaps} from './overlap.js';

// A planar fold stores an order along the original +Z, independent of the
// camera, pixel colours and the optional preview override. Partly rotated
// stacks have different local axes and cannot use this global order.
export function orderedStack(sheet) {
  return !sheet.rankAxes && !!sheet.ranks?.some(r=>r!==sheet.ranks[0]);
}

const tolerance=2e-10;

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
function solve(sheet,mobility) {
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
