import {orderedStack,guardMotion} from './stack-contact.js';

export const add = (a, b) => a.map((value, axis) => value + b[axis]);
export const sub = (a, b) => a.map((value, axis) => value - b[axis]);
export const scale = (a, factor) => a.map(value => value * factor);
export const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
export const cross = ([a,b,c], [x,y,z]) => [b*z-c*y, c*x-a*z, a*y-b*x];
export const length = a => Math.hypot(...a);
export const unit = a => scale(a, 1 / (length(a) || 1));
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
export const mix = (a, b, t) => add(scale(a, 1-t), scale(b, t));

export function rotate(point, origin, axis, angle) {
  const v = sub(point, origin);
  return add(origin, add(add(scale(v, Math.cos(angle)), scale(cross(axis, v), Math.sin(angle))),
    scale(axis, dot(axis, v) * (1 - Math.cos(angle)))));
}

export function makeSheet(kind = 'blank') {
  const uv = [], pos = [], tris = [];
  const n = 20;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = i/n, y = j/n;
      uv.push([x, y]);
      let point = [x-.5, y-.5, 0];
      if (kind === 'sample') {
        const diagonal = unit([1,-1,0]);
        if (x+y <= .2) point = rotate(point, [-.4,-.4,0], diagonal, -1.15);
        if (x+y >= 1.8) point = rotate(point, [.4,.4,0], diagonal, 1.48);
        if (x >= .6) point = rotate(point, [.1,0,0], [0,1,0], -2.45);
      }
      if (kind === 'base' && y >= .5) point = rotate(point, [0, 0, 0], [1, 0, 0], 2.86);
      pos.push(point);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = i + j*(n+1), b = a+1, c = a+n+1, d = c+1;
      tris.push(...((i+j)%2 ? [[a,b,c],[b,d,c]] : [[a,b,d],[a,d,c]]));
    }
  }
  if (kind === 'sample') {
    // Turn the untouched left strip down to show the difference between the two sides.
    uv.forEach(([x], i) => {
      if (x <= .2) pos[i] = rotate(pos[i], [-.3, 0, 0], [0, 1, 0], -1.2);
    });
  }
  const sheet = new Sheet({uv, pos, tris});
  if (kind === 'sample' || kind === 'base') sheet.remember(.15, true);
  return sheet;
}

function triangleNormal(pos, [a, b, c]) {
  return unit(cross(sub(pos[b], pos[a]), sub(pos[c], pos[a])));
}

export class Sheet {
  constructor(data) {
    this.uv = data.uv;
    this.pos = data.pos;
    this.tris = data.tris;
    // A shared vertex at a crease cannot carry the heights of both flaps.
    // Keep order on triangles and keep the material coordinates unchanged.
    this.ranks = data.ranks;
    this.rankAxes = data.rankAxes;
    this.cover = data.cover;
    this.edges = [];
    this.pins = new Map(data.pins || []);
    const edges = new Map();
    for (let face = 0; face < this.tris.length; face++) {
      const triangle = this.tris[face];
      for (let k = 0; k < 3; k++) {
        const a = triangle[k], b = triangle[(k+1)%3], c = triangle[(k+2)%3];
        const key = Math.min(a,b) + ':' + Math.max(a,b);
        if (edges.has(key)) {
          const previous = edges.get(key);
          previous.other = face;
          previous.d = c;
          previous.bend = length(sub(this.uv[previous.c], this.uv[c]));
        } else {
          const edge = {a, b, c, face, rest: length(sub(this.uv[a],this.uv[b]))};
          edges.set(key, edge);
          this.edges.push(edge);
        }
      }
    }
    (data.memory || []).forEach(([i, angle, bend]) => {
      if (this.edges[i]?.d !== undefined) Object.assign(this.edges[i], {angle, plastic: bend});
    });
    for (const [i, edgeLength, bendLength] of data.shape || []) {
      const edge=this.edges[i];
      if(edge) Object.assign(edge,{shapeLength:edgeLength,shapeBend:bendLength ?? undefined});
    }
    for(const i of data.ridges || []) {
      if(this.edges[i]?.d!==undefined) this.edges[i].ridge=true;
    }
  }

  data() {
    return structuredClone({uv: this.uv, pos: this.pos, tris: this.tris, pins: [...this.pins],
      ranks: this.ranks, rankAxes: this.rankAxes, cover:this.cover,
      memory: this.edges.flatMap((e, i) => e.angle === undefined ? [] : [[i,e.angle,e.plastic]]),
      shape: this.edges.flatMap((e,i) => e.shapeLength===undefined?[]:[[i,e.shapeLength,e.shapeBend ?? null]]),
      ridges: this.edges.flatMap((e,i)=>e.ridge?[i]:[])});
  }

  angle(edge, normals) {
    const first = normals[edge.face], second = normals[edge.other];
    const axis = unit(sub(this.pos[edge.b], this.pos[edge.a]));
    return Math.atan2(dot(cross(first, second), axis), clamp(dot(first, second), -1, 1));
  }

  remember(threshold, initial = false) {
    const normals = this.tris.map(t => triangleNormal(this.pos, t));
    for (const e of this.edges) {
      if (e.d === undefined) continue;
      const angle = this.angle(e, normals);
      if (Math.abs(angle) < threshold) continue;
      const current = length(sub(this.pos[e.c], this.pos[e.d]));
      if (initial || Math.abs(angle) >= Math.abs(e.angle || 0) * .84) {
        e.angle = Math.abs(angle)>Math.PI-1e-7 && Math.abs(e.angle)>Math.PI-1e-7
          ? Math.sign(e.angle)*Math.abs(angle) : angle;
        e.plastic = current;
      }
    }
  }

  candidates() {
    return this.edges.filter(e => Math.abs(e.angle || 0) >= .19)
      .map(e => ({a: this.uv[e.a].slice(), b: this.uv[e.b].slice(), angle:e.angle}));
  }

  normals() {
    return this.tris.map(t => triangleNormal(this.pos, t));
  }

  setShape(amount, previous) {
    if(!amount) return;
    const changed=previous?this.pos.map((p,i)=>length(sub(p,previous[i]))>.0003):this.pos.map(()=>true);
    for(const e of this.edges) {
      if(!changed[e.a]&&!changed[e.b]&&!changed[e.c]&&!changed[e.d]) continue;
      const rest=e.shapeLength ?? e.rest;
      const current=Math.max(.00001,length(sub(this.pos[e.a],this.pos[e.b])));
      const bendRest=e.shapeBend ?? e.plastic ?? e.bend;
      const currentBend=e.d===undefined?undefined:length(sub(this.pos[e.c],this.pos[e.d]));
      if(e.shapeLength===undefined&&Math.abs(current-rest)<.0002&&
        (currentBend===undefined||Math.abs(currentBend-bendRest)<.0002)) continue;
      e.shapeLength=rest+(current-rest)*amount;
      if(currentBend!==undefined) e.shapeBend=bendRest+(currentBend-bendRest)*amount;
    }
  }

  relax(handles, iterations, softness, collisions = true, stretch = 0, sculpt = 0, anchors) {
    const pinned = new Map([...handles, ...this.pins]);
    const ordered=collisions&&orderedStack(this);
    const p = this.pos;
    const previous = collisions ? p.map(point=>point.slice()) : undefined;
    const distance = (a, b, target, strength, slack = 0) => {
      const wa = pinned.has(a) ? 0 : 1, wb = pinned.has(b) ? 0 : 1;
      if (!wa && !wb) return;
      const dx = p[b][0]-p[a][0], dy = p[b][1]-p[a][1], dz = p[b][2]-p[a][2];
      const current = Math.hypot(dx,dy,dz);
      if (current < 1e-9) return;
      const rest = Math.min(Math.max(current,target),target*(1+slack));
      const correction = strength * (current-rest) / (current*(wa+wb));
      p[a][0] += dx*correction*wa; p[b][0] -= dx*correction*wb;
      p[a][1] += dy*correction*wa; p[b][1] -= dy*correction*wb;
      p[a][2] += dz*correction*wa; p[b][2] -= dz*correction*wb;
    };
    const tension=.94*(1-sculpt*.72);
    const bending=1-sculpt*.64;
    for (let iteration = 0; iteration < iterations; iteration++) {
      for (const [i, target] of pinned) p[i] = target.slice();
      for (const e of this.edges) distance(e.a,e.b,e.shapeLength ?? e.rest,tension,stretch);
      for (const e of this.edges) {
        if (e.d !== undefined) {
          const stiffness=e.plastic===undefined?.22*(1-softness)+.015:.34;
          distance(e.c,e.d,e.shapeBend ?? e.plastic ?? e.bend,stiffness*bending);
        }
      }
      if (collisions && !ordered && !this.rankAxes && iteration % 3 === 1) this.contact(pinned,previous);
    }
    if(collisions) return guardMotion(this,previous,pinned,anchors);
  }

  contact(pinned,previous) {
    // Local point/triangle contact, with the preceding step as the side reference.
    const cellSize = .09, gap = .009, range = .032;
    const cell = p => p.map(v => Math.floor(v/cellSize));
    const key = (x,y,z) => (x*4096+y)*4096+z;
    const bins = new Map();
    const p = this.pos;
    this.tris.forEach(triangle => {
      const [i,j,k]=triangle;
      const a=p[i],b=p[j],c=p[k],ab=sub(b,a),ac=sub(c,a);
      const aa=dot(ab,ab), bb=dot(ab,ac), cc=dot(ac,ac), den=aa*cc-bb*bb;
      if(den<1e-12) return;
      const n=scale(cross(ab,ac),1/Math.sqrt(den));
      const face={triangle,a:a.slice(),ab,ac,n,aa,bb,cc,den,priorNormal:undefined};
      const lo = cell([0,1,2].map(k => Math.min(a[k],b[k],c[k])-range));
      const hi = cell([0,1,2].map(k => Math.max(a[k],b[k],c[k])+range));
      if (hi.some((value,k) => value-lo[k] > 5)) return;
      for (let x=lo[0]; x<=hi[0]; x++) for (let y=lo[1]; y<=hi[1]; y++) {
        for (let z=lo[2]; z<=hi[2]; z++) {
          const index=key(x,y,z);
          if (!bins.has(index)) bins.set(index, []);
          bins.get(index).push(face);
        }
      }
    });
    p.forEach((point, i) => {
      if (pinned.has(i)) return;
      const [u0,v0]=this.uv[i];
      for (const face of bins.get(key(...cell(point))) || []) {
        const {triangle,a,ab,ac,n,aa,bb,cc,den}=face;
        const x=point[0]-a[0],y=point[1]-a[1],z=point[2]-a[2];
        const h=x*n[0]+y*n[1]+z*n[2];
        if(Math.abs(h)>=range || triangle.some(j=>{
          const [u,v]=this.uv[j];
          return (u-u0)**2+(v-v0)**2<.0016;
        })) continue;
        const alongAB=x*ab[0]+y*ab[1]+z*ab[2],alongAC=x*ac[0]+y*ac[1]+z*ac[2];
        const u=(cc*alongAB-bb*alongAC)/den;
        const v=(aa*alongAC-bb*alongAB)/den;
        if (u < 0 || v < 0 || u+v > 1) continue;
        const priorNormal=face.priorNormal ||= triangleNormal(previous,triangle);
        const oldGap=dot(sub(previous[i],previous[triangle[0]]),priorNormal);
        const previousSide=Math.abs(oldGap)>.002 && Math.abs(oldGap)<.09 && dot(n,priorNormal)>.4;
        const side=(previousSide?oldGap:h)<0?-1:1;
        if(h*side>=gap) continue;
        const correction=clamp((side*gap-h)*.8,-.027,.027);
        for (let k=0;k<3;k++) point[k] += n[k]*correction;
      }
    });
  }

  soften(amount, seed = Math.random()*1e6) {
    const original=this.pos;
    const centers = Array.from({length:6}, (_, i) => [
      .1 + .8*(.5+.5*Math.sin(seed+i*3.77)),
      .1 + .8*(.5+.5*Math.cos(seed+i*9.83))
    ]);
    this.pos = this.pos.map((point,i) => {
      if (this.pins.has(i)) return point;
      const [u,v] = this.uv[i];
      let dz=0;
      for (const [j,c] of centers.entries()) {
        const dx=u-c[0], dy=v-c[1];
        const distance=Math.hypot(dx,dy);
        const ridge=Math.exp(-distance*distance*18) * Math.abs(Math.sin(38*(dx*Math.cos(j)+dy*Math.sin(j))));
        dz += (j%2 ? 1 : -1)*ridge;
      }
      return [point[0], point[1], point[2]+dz*.035*amount];
    });
    const result=guardMotion(this,original);
    if(result==='blocked') return result;
    this.remember(.26, true);
    const relaxed=this.relax([], 36, .85);
    return relaxed==='stopped'?relaxed:result;
  }
}
