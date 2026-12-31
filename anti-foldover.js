import {cross,dot,length,sub,unit,mix} from './engine.js';

// The signed area is measured in a local material frame, never relative to
// the camera. A back-facing flap viewed from the front is not a foldover.
function vectorArea(points,[a,b,c]) {
  return cross(sub(points[b],points[a]),sub(points[c],points[a]));
}

// When a drag would pull the middle of the paper right through a fixed
// border, moving the neighboring vertices alone cannot untangle it. Keep
// the largest safe part of this pointer step. Use only for interior grabs,
// never for a deliberately turned flap, a tip, or a legacy repair.
export function limitFoldovers(sheet,reference,previous=reference) {
  let fraction=1;
  for(const tri of sheet.tris) {
    const axis=vectorArea(reference,tri);
    const threshold=dot(axis,axis)*.0025;
    if(threshold<1e-24) continue;
    const start=dot(axis,vectorArea(previous,tri))-threshold;
    const end=dot(axis,vectorArea(sheet.pos,tri))-threshold;
    // With linear vertex motion, signed area is quadratic in time. The
    // quadratic coefficient is the vector area of the three displacements.
    const [a,b,c]=tri.map(i=>sub(sheet.pos[i],previous[i]));
    const q=dot(axis,cross(sub(b,a),sub(c,a)));
    const slope=end-start-q;
    const area=t=>start+t*(slope+t*q);
    let hi=fraction;
    if(q>0&&slope<0) hi=Math.min(hi,-slope/(2*q));
    if(area(hi)>=0) continue;
    let lo=0;
    for(let n=0;n<15;n++) {
      const mid=(lo+hi)/2;
      if(area(mid)<0) hi=mid;else lo=mid;
    }
    fraction=lo;
  }
  if(fraction===1) return false;
  sheet.pos=sheet.pos.map((p,i)=>sheet.pins.has(i)?p:mix(previous[i],p,fraction));
  return true;
}

function topology(sheet,locked) {
  const fixed=new Set([...sheet.pins.keys(),...locked]);
  const neighbors=sheet.tris.map(()=>[]),incident=sheet.pos.map(()=>[]);
  for(const {a,b,c,d,face,other,ridge} of sheet.edges) {
    if(other===undefined||ridge||sheet.ranks?.[face]!==sheet.ranks?.[other]) {
      fixed.add(a);fixed.add(b);
      if(ridge) { fixed.add(c);fixed.add(d); }
    } else {
      neighbors[face].push(other);
      neighbors[other].push(face);
    }
  }
  sheet.tris.forEach((tri,i)=>{for(const v of tri) incident[v].push(i);});
  return {fixed,neighbors,incident};
}

// Legacy sculpts have no previous frame. Look for a local change of
// orientation inside one continuous patch. Equally weighting normals avoids
// letting one badly stretched, inverted triangle outvote an entire ring.
function consensus(seed,neighbors,normals) {
  const seen=new Set([seed]);
  let ring=[seed];
  const sum=[0,0,0];
  for(let r=0;r<16&&ring.length;r++) {
    const next=[];
    for(const i of ring) for(const j of neighbors[i]) {
      if(seen.has(j)) continue;
      seen.add(j);
      next.push(j);
      for(let k=0;k<3;k++) sum[k]+=normals[j][k];
    }
    ring=next;
  }
  if(seen.size<5||length(sum)<.3*(seen.size-1)) return;
  const estimate=unit(sum);
  const strong=[0,0,0];
  for(const j of seen) if(dot(estimate,normals[j])>.94) {
    for(let k=0;k<3;k++) strong[k]+=normals[j][k];
  }
  if(length(strong)>.45*seen.size) return unit(strong);
  return unit(sum);
}

function targets(sheet,reference,neighbors) {
  const current=sheet.tris.map(t=>vectorArea(sheet.pos,t));
  const normals=current.map(unit);
  const active=new Set();
  const strained=new Set();
  if(!reference) {
    // No intervention on an isometric fold, including older files that
    // did not explicitly mark a ridge. Test this per face; a deformed
    // interior elsewhere on the sheet must not erase a genuine corner.
    for(const {a,b,face,other,rest} of sheet.edges) {
      if(Math.abs(length(sub(sheet.pos[a],sheet.pos[b]))-rest)<=.008*rest) continue;
      strained.add(face);
      if(other!==undefined) strained.add(other);
    }
    if(!strained.size) return {active};
  }
  const limits=sheet.tris.map((t,i)=>{
    const [a,b,c]=t.map(v=>sheet.uv[v]);
    const area=Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]));
    const normal=normals[i];
    let axis=reference?unit(vectorArea(reference,t)):normal;
    if(!reference||!length(axis)) {
      const suspect=strained.has(i)||!length(axis);
      if(suspect) axis=consensus(i,neighbors,normals)||normal;
    }
    const signed=dot(current[i],axis);
    const bad=signed<.015*area&&area>1e-12&&length(axis)>.9;
    if(bad) active.add(i);
    // Adjacent healthy triangles are guards. Do not increase the area of
    // an originally compressed but correctly oriented face.
    const goal=bad ? .055*area : Math.max(0,Math.min(.04*area,.95*signed));
    return {axis,goal,area};
  });
  return {limits,active};
}

// A highly displaced vertex can be on the wrong side of several neighbors.
// Mean-value coordinates on the original paper give an affine-exact local
// prediction even when the surrounding triangles have very different sizes.
function predict(sheet,i,incident) {
  const position=[0,0,0];
  let weight=0;
  for(const face of incident[i]) {
    const [a,b]=sheet.tris[face].filter(j=>j!==i);
    const p=sub(sheet.uv[a],sheet.uv[i]),q=sub(sheet.uv[b],sheet.uv[i]);
    const u=length(p),v=length(q);
    if(!u||!v) continue;
    const tangent=Math.abs(p[0]*q[1]-p[1]*q[0])/Math.max(1e-16,u*v+dot(p,q));
    const wa=tangent/u,wb=tangent/v;
    weight+=wa+wb;
    for(let d=0;d<3;d++) position[d]+=wa*sheet.pos[a][d]+wb*sheet.pos[b][d];
  }
  return weight?position.map(v=>v/weight):sheet.pos[i];
}

// Project the signed-area inequality. The three gradients lie in the
// reference tangent plane, so a high relief is not averaged back into a
// flat sheet. Only triangles failing the bound and their neighbors enter
// the solver. The triangle indices, material coordinates and creases stay put.
export function repairFoldovers(sheet,{reference,locked=[],iterations=12}={}) {
  const {fixed,neighbors,incident}=topology(sheet,locked);
  const {limits,active}=targets(sheet,reference,neighbors);
  const detected=active.size;
  if(!detected||!iterations) return {detected,remaining:detected,moved:0};
  const positions=sheet.pos;
  const changed=new Map();
  function editable(v) {
    if(!changed.has(v)) {
      changed.set(v,positions[v]);
      positions[v]=positions[v].slice();
      for(const j of incident[v]) active.add(j);
    }
    return positions[v];
  }
  if(!reference) {
    const tangent=new Map();
    for(let n=0;n<Math.min(iterations,12);n++) {
      const bad=new Set([...active].filter(i=>dot(vectorArea(positions,sheet.tris[i]),limits[i].axis)<limits[i].goal));
      if(!bad.size) break;
      // If the inversion reached neighboring triangles during untangling,
      // include only those triangles in the next local prediction.
      if(n===0||n>=7) for(const i of bad) for(const v of sheet.tris[i]) {
        if(tangent.has(v)) continue;
        const affected=incident[v].filter(j=>bad.has(j));
        tangent.set(v,unit([0,1,2].map(d=>affected.reduce((s,j)=>s+limits[j].axis[d],0))));
      }
      for(const [v,axis] of tangent) {
        if(fixed.has(v)) continue;
        const offset=sub(predict(sheet,v,incident),positions[v]);
        const height=dot(offset,axis),p=editable(v);
        for(let d=0;d<3;d++) p[d]+=.82*(offset[d]-axis[d]*height);
      }
    }
  }
  let drag=[0,0,0];
  if(reference) {
    for(const v of locked) {
      const delta=sub(positions[v],reference[v]);
      if(length(delta)>length(drag)) drag=delta;
    }
    drag=unit(drag);
  }
  const gradient=[[0,0,0],[0,0,0],[0,0,0]];
  function step(i,directed) {
    const t=sheet.tris[i],{axis,goal,area}=limits[i];
    const error=goal-dot(vectorArea(positions,t),axis);
    if(error<=area*1e-5) return false;
    let norm=0;
    for(let k=0;k<3;k++) {
      if(fixed.has(t[k])) continue;
      const a=positions[t[(k+1)%3]],b=positions[t[(k+2)%3]];
      const g=gradient[k];
      const x=a[0]-b[0],y=a[1]-b[1],z=a[2]-b[2];
      g[0]=y*axis[2]-z*axis[1];
      g[1]=z*axis[0]-x*axis[2];
      g[2]=x*axis[1]-y*axis[0];
      norm+=dot(g,g);
    }
    if(norm<1e-16) return false;
    // With a live drag, first push compressed neighbors ahead of the
    // pointer. This avoids sideways buckling on large tangential moves.
    if(directed) {
      let forward=0;
      for(let k=0;k<3;k++) if(!fixed.has(t[k])) forward+=Math.max(0,dot(gradient[k],drag))**2;
      if(forward>.015*norm) {
        const amount=Math.min(error/forward,Math.sqrt(area/forward)*1.5);
        for(let k=0;k<3;k++) {
          const w=dot(gradient[k],drag);
          if(fixed.has(t[k])||w<=0) continue;
          const p=editable(t[k]);
          for(let d=0;d<3;d++) p[d]+=drag[d]*amount*w;
        }
        return true;
      }
    }
    const amount=Math.min(error/norm,Math.sqrt(area/norm)*.8);
    for(let k=0;k<3;k++) {
      const v=t[k];
      if(fixed.has(v)) continue;
      const g=gradient[k],p=editable(v);
      for(let d=0;d<3;d++) p[d]+=g[d]*amount;
    }
    return true;
  }
  for(let n=0;n<iterations;n++) {
    let progressed=false;
    const directed=reference&&n<iterations*.7;
    for(const i of active) if(step(i,directed)) progressed=true;
    if(!progressed) break;
  }
  let remaining=0;
  for(const i of active) {
    const {axis,area}=limits[i];
    if(dot(vectorArea(positions,sheet.tris[i]),axis)<area*.015) remaining++;
  }
  // A pin or a protected silhouette can make a correction impossible.
  // Never trade the original defects for a larger set of new inversions.
  if(remaining>detected) {
    for(const [i,p] of changed) positions[i]=p;
    return {detected,remaining:detected,moved:0};
  }
  return {detected,remaining,moved:changed.size};
}
