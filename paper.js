import {dot, length, sub, mix, clamp} from './engine.js';
import {comparePatches} from './coating.js';

// Equal-depth ties in the renderer and in picking must agree, including
// when looking through the reverse of a folded stack.
export function layerPriority(sheet, face, forward) {
  const rank=sheet.ranks?.[face] || 0;
  const cosine=sheet.rankAxes ? dot(sheet.rankAxes[face],forward) : forward[2];
  return cosine<0 ? -rank : rank;
}

export function weights([x,y],[a,b,c]) {
  const den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
  if (Math.abs(den)<1e-13) return;
  const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/den;
  const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/den;
  const w=1-u-v;
  if (Math.min(u,v,w)>=-1e-7) return [u,v,w];
}

export function interpolate(coords, tri, w) {
  const [a,b,c]=tri.map(i=>coords[i]);
  return a.map((x,k)=>x*w[0]+b[k]*w[1]+c[k]*w[2]);
}

export function layersAt(point, drawing, surface) {
  const hits=[];
  for (const {points,triangle,i,priority,side,patch} of drawing) {
    const w=weights(point,points);
    if(!w) continue;
    // A diagonal shared by two triangles is one piece of paper. Conversely,
    // two co-located corners with different UVs are still distinct layers.
    const uv=interpolate(surface.uv,triangle,w);
    const pos=interpolate(surface.pos,triangle,w);
    const z=points.reduce((sum,p,j)=>sum+p[2]*w[j],0);
    hits.push({i,vertex:triangle[w.indexOf(Math.max(...w))],z,priority,side,uv,pos,patch});
  }
  hits.sort((a,b)=>comparePatches(b.patch,a.patch)||(Math.abs(a.z-b.z)>1e-9 ? b.z-a.z : b.priority-a.priority));
  const result=[];
  for (const hit of hits) {
    if(!result.some(other=>length(sub(hit.uv,other.uv))<1e-7)) result.push(hit);
  }
  return result;
}

export function locateMaterial(sheet, uv) {
  for(const [i,t] of sheet.tris.entries()) {
    const w=weights(uv,t.map(j=>sheet.uv[j]));
    if(w) return {i,pos:interpolate(sheet.pos,t,w)};
  }
}

// Flood across triangulation edges, stopping at a real crease or a sharp bend.
export function patchEdges(sheet, seed) {
  const normals=sheet.normals();
  const links=sheet.tris.map(()=>[]);
  for(const {face,other,ridge} of sheet.edges) {
    if(other===undefined||ridge||dot(normals[face],normals[other])<.995) continue;
    links[face].push(other);links[other].push(face);
  }
  const group=new Set([seed]);
  for(const i of group) for(const j of links[i]) group.add(j);
  return sheet.edges.filter(e=>group.has(e.face)!==group.has(e.other)).map(e=>[e.a,e.b]);
}

export function distortion(sheet) {
  let maximum=0;
  for(const {a,b,rest} of sheet.edges) if(rest>1e-7) {
    maximum=Math.max(maximum,Math.abs(length(sub(sheet.pos[a],sheet.pos[b]))/rest-1));
  }
  return maximum;
}

// Invert the orthographic camera on a flat stack, in world coordinates.
export function unprojectFlat([x,y], view, z=0) {
  const [dx,dy]=[(x-view.mid[0])/view.size,(view.mid[1]-y)/view.size];
  if(Math.abs(view.forward[2])<.1) throw new Error('纸张接近侧立，请先切到俯视。');
  const dz=(z-view.center[2]-dx*view.right[2]-dy*view.up[2])/view.forward[2];
  return [0,1].map(k=>view.center[k]+view.right[k]*dx+view.up[k]*dy+view.forward[k]*dz);
}

export function bisector(a,b) {
  const d=sub(b,a), r=length(d);
  if(r<.008) throw new Error('请把选中的点拖到稍远的位置。');
  const m=mix(a,b,.5);
  // The normal points toward the grabbed point; sign is always +1.
  return [m,[m[0]-d[1]/r,m[1]+d[0]/r]];
}

// Only geometric corners, crease junctions and actual edge midpoints should
// attract the pointer. The triangles used for display are not reference lines.
export function foldReferences(sheet) {
  const links=sheet.pos.map(()=>[]), lines=[];
  for(const {a,b,ridge,other} of sheet.edges) {
    if(other!==undefined&&!ridge) continue;
    links[a].push(b); links[b].push(a);
    lines.push([sheet.pos[a].slice(0,2),sheet.pos[b].slice(0,2)]);
  }
  const points=[];
  function isCorner(i) {
    const row=links[i];
    if(row.length!==2) return row.length>0;
    const a=sub(sheet.uv[row[0]],sheet.uv[i]), b=sub(sheet.uv[row[1]],sheet.uv[i]);
    return Math.abs(a[0]*b[1]-a[1]*b[0])>1e-9;
  }
  const corners=links.map((_,i)=>isCorner(i));
  for(const [i,corner] of corners.entries()) if(corner) {
    const p=sheet.pos[i].slice(0,2);
    points.push(p);
    for(let j of links[i]) {
      let last=i;
      while(!corners[j]) {
        const next=links[j].find(v=>v!==last);
        last=j;j=next;
      }
      if(i<j) points.push(mix(p,sheet.pos[j].slice(0,2),.5));
    }
  }
  const min=[0,1].map(k=>Math.min(...sheet.pos.map(p=>p[k])));
  const max=[0,1].map(k=>Math.max(...sheet.pos.map(p=>p[k])));
  points.push(mix(min,max,.5));
  return {points,lines};
}

export function snapFold(p,refs,tolerance,origin,div=8) {
  let best, limit=tolerance;
  function offer(q) {
    const d=length(sub(q,p));
    if(d<limit){limit=d;best=q;}
  }
  for(const q of refs.points) offer(q);
  if(best) return best;
  const grid=p.map(v=>Math.round((v+.5)*div)/div-.5);
  let ray;
  if(origin) {
    const [x,y]=sub(p,origin), a=Math.round(Math.atan2(y,x)*8/Math.PI)*Math.PI/8;
    const c=Math.cos(a),s=Math.sin(a),d=x*c+y*s;
    ray=[origin[0]+c*d,origin[1]+s*d];
    if(length(sub(ray,p))>tolerance) ray=undefined;
  }
  for(const [a,b] of refs.lines) {
    const d=sub(b,a);
    if(ray) {
      const r=sub(ray,origin),o=sub(origin,a);
      const den=d[0]*r[1]-d[1]*r[0];
      if(Math.abs(den)>1e-10) {
        const t=(o[0]*r[1]-o[1]*r[0])/den;
        if(t>=0&&t<=1) offer(mix(a,b,t));
      }
    } else offer(mix(a,b,clamp(dot(sub(p,a),d)/(dot(d,d)||1),0,1)));
  }
  if(ray) {
    if(best) return best;
    // Stay on an exact angle when a nearby grid node is slightly off-axis.
    const d=sub(ray,origin),g=sub(grid,origin);
    if(length(sub(grid,p))<tolerance*.7&&Math.abs(d[0]*g[1]-d[1]*g[0])<1e-10) return grid;
    return ray;
  }
  return length(sub(grid,p))<tolerance*.7?grid:best||p;
}
