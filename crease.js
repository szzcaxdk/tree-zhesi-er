import {Sheet, sub, dot, length, mix, unit, rotate, clamp} from './engine.js';

const epsilon=1e-7;
const edgeKey=(a,b)=>a<b?a+':'+b:b+':'+a;

// A cut is a mesh subdivision. Both sides share all new hinge vertices, and
// every new vertex has the same barycentric coordinates in UV and world space.
function subdivide(source, side, active) {
  const uv=source.uv.slice(), pos=source.pos.map(p=>p.slice());
  const origin=uv.map((_,i)=>[i]), intersections=new Map(), tris=[], parents=[];
  function intersect(a,b) {
    if(!side[a]) return a;
    if(!side[b]) return b;
    const key=edgeKey(a,b);
    if(intersections.has(key)) return intersections.get(key);
    const t=side[a]/(side[a]-side[b]), index=uv.length;
    uv.push(mix(uv[a],uv[b],t));pos.push(mix(pos[a],pos[b],t));
    side.push(0);origin.push([a,b]);intersections.set(key,index);
    return index;
  }
  function half(triangle, sign) {
    const region=[];
    for(let j=0;j<3;j++) {
      const a=triangle[j],b=triangle[(j+1)%3];
      if(side[a]*sign>=0) region.push(a);
      if(side[a]*side[b]<0) region.push(intersect(a,b));
    }
    for(let j=1;j<region.length-1;j++) tris.push([region[0],region[j],region[j+1]]);
  }
  for(const [index,triangle] of source.tris.entries()) {
    const values=triangle.map(i=>side[i]);
    if((!active||triangle.some(i=>active[i]))&&values.some(x=>x>0)&&values.some(x=>x<0)) {
      half(triangle,1);half(triangle,-1);
    } else tris.push(triangle);
    while(parents.length<tris.length) parents.push(index);
  }
  if(uv.length>=5000) throw new Error('纸面网格已达到此工程的编辑上限。');
  const prior=new Map(source.edges.map(edge=>[edgeKey(edge.a,edge.b),edge]));
  const previousEdge=({a,b})=>{
    const pair=[...new Set([...origin[a],...origin[b]])];
    return pair.length===2?prior.get(edgeKey(...pair)):undefined;
  };
  return {uv, pos, tris, parents, previousEdge};
}

export function prepareCrease(source, start, end) {
  const separation=length(sub(end,start));
  if(separation<.045) throw new Error('两个折线点离得太近，请拉开一些。');
  const axis=unit(sub(end,start)), across=[-axis[1],axis[0]];
  const distance=point=>dot(sub(point,start),across);
  const along=point=>dot(sub(point,start),axis);
  const side=source.uv.map(p=>{
    const value=distance(p);
    return Math.abs(value)<epsilon?0:value;
  });
  if(!side.some(value=>value>.012)||!side.some(value=>value<-.012)) {
    throw new Error('折线需要穿过纸面。请把至少一个点移到纸里面。');
  }
  const {uv,pos,tris,previousEdge}=subdivide(source,side);
  const spine=uv.flatMap((p,i)=>side[i]===0?[{i,t:along(p)}]:[]).sort((a,b)=>a.t-b.t);
  if(spine.length<2) throw new Error('没有可用的折线，请换个位置。');
  const line=[uv[spine[0].i],uv[spine.at(-1).i]];
  const fixed=[...source.pins];
  const fold=(degrees, sign, commit=false)=>{
    const radians=sign*degrees*Math.PI/180;
    const next=pos.map((p,i)=>{
      if(side[i]*sign<=0||source.pins.has(i)) return p.slice();
      const t=along(uv[i]);
      let candidate=spine.findIndex(mark=>mark.t>t);
      candidate=candidate<0?spine.length-1:Math.max(1,candidate);
      const a=spine[candidate-1],b=spine[candidate];
      const direction=unit(sub(pos[b.i],pos[a.i]));
      if(!length(direction)) return p.slice();
      const center=mix(pos[a.i],pos[b.i],clamp((t-a.t)/(b.t-a.t||1),0,1));
      let weight=1;
      for(const [j] of fixed) {
        if(side[j]*sign<=0) continue;
        const f=clamp(length(sub(uv[i],uv[j]))/.14,0,1);
        weight=Math.min(weight,f*f*(3-2*f));
      }
      return rotate(p,center,direction,radians*weight);
    });
    const sheet=new Sheet({uv,pos:next,tris,pins:fixed});
    for(const edge of sheet.edges) {
      if(edge.d===undefined) continue;
      const previous=previousEdge(edge);
      const ridge=side[edge.a]===0&&side[edge.b]===0;
      if(ridge||previous?.ridge) edge.ridge=true;
      if(commit&&previous?.angle!==undefined) {
        edge.angle=previous.angle;
        edge.plastic=length(sub(next[edge.c],next[edge.d]));
      }
    }
    if(commit) {
      sheet.setShape(1);
      sheet.remember(.18,true);
    }
    return sheet;
  };
  return {line, distance, fold};
}

const stackTolerance=1e-9;

export function isStackFlat(sheet) {
  const z=sheet.pos[0]?.[2];
  return Number.isFinite(z)&&sheet.pos.every(p=>Math.abs(p[2]-z)<stackTolerance);
}

// A point on the axis may join several flaps. It is stationary and must
// never let a flood fill jump from one flap to another. Index by material
// vertices, not by XY, so two coincident paper corners stay independent.
function selectFlap(source, side, sign, seedFace) {
  const onSide=i=>side[i]*sign>0;
  if(seedFace==null) return source.pos.map((_,i)=>onSide(i));
  const triangle=source.tris[seedFace];
  if(!triangle) throw new Error('请选择纸面上的一瓣。');
  const seed=triangle.find(onSide);
  if(seed===undefined) throw new Error('选中的纸瓣在折线另一侧，请换边。');
  const neighbors=source.pos.map(()=>[]);
  for(const {a,b} of source.edges) if(onSide(a)&&onSide(b)) {
    neighbors[a].push(b);
    neighbors[b].push(a);
  }
  const active=source.pos.map(()=>false), stack=[seed];
  active[seed]=true;
  while(stack.length) {
    for(const v of neighbors[stack.pop()]) if(!active[v]) {
      active[v]=true;
      stack.push(v);
    }
  }
  return active;
}

// Strict separating-axis test. Edge and point contacts are allowed.
function separated(p,q) {
  for(let i=0;i<3;i++) {
    const a=p[i], b=p[(i+1)%3], c=p[(i+2)%3];
    const x=a[1]-b[1], y=b[0]-a[0];
    const side=([u,v])=>x*(u-a[0])+y*(v-a[1]);
    const orientation=Math.sign(side(c));
    const tolerance=stackTolerance*Math.hypot(x,y);
    if(q.every(v=>side(v)*orientation<=tolerance)) return true;
  }
  return false;
}

// Check the *whole* selected flap for cover on the departure side, not
// just the clicked triangle. For a planar stack a rigid half-turn only
// meets stationary paper at its endpoints and along the hinge.
function blockedDirections(tris,pos,moving,ranks,side,sign) {
  const loose=[], fixed=[], blocked=new Set();
  tris.forEach((triangle,i)=>{
    if(!triangle.some(v=>side[v]*sign>0)) return;
    const points=triangle.map(v=>pos[v]);
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    (moving[i]?loose:fixed).push({points,rank:ranks[i],
      left:Math.min(...xs),right:Math.max(...xs),bottom:Math.min(...ys),top:Math.max(...ys)});
  });
  fixed.sort((a,b)=>a.left-b.left);
  for(const a of loose) for(const b of fixed) {
    if(b.left>=a.right-stackTolerance) break;
    if(b.right<=a.left+stackTolerance||b.bottom>=a.top-stackTolerance||b.top<=a.bottom+stackTolerance) continue;
    const direction=Math.sign(b.rank-a.rank);
    if(blocked.has(direction)||separated(a.points,b.points)||separated(b.points,a.points)) continue;
    if(!direction) throw new Error('重叠纸面缺少明确层序，请改用整叠折。');
    blocked.add(direction);
    if(blocked.size===2) return blocked;
  }
  return blocked;
}

/** Rigid fold in the current flat model's XY plane. Positive angles lift
 * toward +Z, irrespective of which side is selected. seedFace indexes the
 * original mesh; the chosen triangle may itself straddle the fold axis.
 */
export function prepareStackFold(source,start,end,{seedFace}={}) {
  if(!isStackFlat(source)) throw new Error('叠折需要平整的纸面，请先回到平折状态。');
  const delta=[end[0]-start[0],end[1]-start[1]];
  if(!(length(delta)>.0001)) throw new Error('两点太近，请重新选择折线。');
  const [dx,dy]=unit(delta);
  const distance=([x,y])=>dx*(y-start[1])-dy*(x-start[0]);
  const along=([x,y])=>dx*(x-start[0])+dy*(y-start[1]);
  const signed=source.pos.map(p=>Math.abs(distance(p))<stackTolerance?0:distance(p));
  const spans=[];
  for(const [i,d] of signed.entries()) if(!d) spans.push(along(source.pos[i]));
  for(const {a,b} of source.edges) if(signed[a]*signed[b]<0) {
    spans.push(along(mix(source.pos[a],source.pos[b],signed[a]/(signed[a]-signed[b]))));
  }
  const lo=Math.min(...spans),hi=Math.max(...spans);
  if(hi-lo<stackTolerance||seedFace==null&&(!signed.some(v=>v>0)||!signed.some(v=>v<0))) {
    throw new Error('折线需穿过纸面。要沿叠边展开，请只选一瓣。');
  }
  const line=[lo,hi].map(t=>[start[0]+dx*t,start[1]+dy*t]);
  const normals=source.normals();
  const cache=new Map();
  function prepare(sign) {
    const active=selectFlap(source,signed,sign,seedFace);
    for(const i of source.pins.keys()) if(active[i]) {
      throw new Error('要翻动的纸上有固定点，请换边或解除固定。');
    }
    const side=signed.slice();
    const {uv,pos,tris,parents,previousEdge}=subdivide(source,side,active);
    const moving=tris.map(t=>t.some(i=>active[i]));
    const ranks=parents.map(i=>source.ranks?.[i]??0);
    const blocked=seedFace==null?new Set():blockedDirections(tris,pos,moving,ranks,side,sign);
    const template=new Sheet({uv,pos,tris});
    const hinges=[], inherited=[];
    for(const [i,edge] of template.edges.entries()) {
      if(edge.other===undefined) continue;
      const prior=previousEdge(edge);
      const {face,other}=edge;
      if(moving[face]===moving[other]) {
        if(prior?.ridge||prior?.angle!==undefined) inherited.push({i,prior});
        continue;
      }
      const mobile=moving[face]?face:other;
      const facing=Math.sign(normals[parents[mobile]][2]);
      const folded=normals[parents[face]][2]*normals[parents[other]][2]<0;
      // Existing bends on this axis may be opening. At exactly 180°
      // atan2 of a near-zero sine cannot give a reliable mountain/valley.
      const initial=folded?Math.PI*facing*Math.sign(ranks[mobile]-ranks[mobile===face?other:face]):0;
      hinges.push({i,initial,facing});
    }
    if(!hinges.length) throw new Error('这一侧没有可转动的折线，请换边或重新选点。');
    return {uv,pos,tris,active,side,ranks,moving,blocked,hinges,inherited};
  }
  function fold(degrees,sign=1,commit=false) {
    if(!Number.isFinite(degrees)||Math.abs(degrees)>180||![1,-1].includes(sign)) {
      throw new Error('折角应在 −180° 到 180° 之间。');
    }
    if(!degrees) return new Sheet(source.data());
    if(!cache.has(sign)) cache.set(sign,prepare(sign));
    const {uv,pos,tris,active,side,ranks,moving,blocked,hinges,inherited}=cache.get(sign);
    if(blocked.has(Math.sign(degrees))) {
      if(blocked.size===2) throw new Error('这瓣纸上下都有遮挡，请先翻开外层或改用整叠折。');
      throw new Error('有其他纸层挡住了这瓣纸，请反向折或先翻开外层。');
    }
    const radians=degrees*Math.PI/180,flat=Math.abs(degrees)===180;
    const cos=flat?-1:Math.cos(radians),sin=flat?0:Math.sin(radians)*sign;
    const next=pos.map(([x,y,z],i)=>active[i]?
      [x-dy*side[i]*(cos-1),y+dx*side[i]*(cos-1),z+side[i]*sin]:[x,y,z]);
    // Rank only breaks equal-depth ties. Compress after each operation so
    // alternately folding up/down cannot grow rank values exponentially.
    const low=Math.min(...ranks),high=Math.max(...ranks),offset=(high-low+1)*Math.sign(degrees);
    const raw=ranks.map((rank,i)=>moving[i]?(flat?high+low-rank:rank)+offset:rank);
    const compact=new Map([...new Set(raw)].sort((a,b)=>a-b).map((r,i)=>[r,i]));
    const nextRanks=raw.map(r=>compact.get(r));
    const sheet=new Sheet({uv,pos:next,tris,pins:[...source.pins],ranks:nextRanks});
    if(!flat) {
      const normal=[dy*sin,-dx*sin,cos];
      sheet.rankAxes=moving.map(m=>m?normal:[0,0,1]);
    }
    function remember(index,angle,ridge) {
      const edge=sheet.edges[index];
      if(ridge) edge.ridge=true;
      if(angle!==undefined) {
        edge.angle=angle;
        edge.plastic=length(sub(next[edge.c],next[edge.d]));
      }
    }
    for(const {i,prior} of inherited) remember(i,prior.angle,prior.ridge);
    // Sheet.angle uses negative for valley on the original front.
    for(const {i,initial,facing} of hinges) {
      const angle=initial-facing*radians;
      if(Math.abs(angle)>epsilon) remember(i,angle,true);
    }
    if(commit) sheet.setShape(1);
    return sheet;
  }
  return {line,distance,fold};
}

// Merge only contiguous collinear crease segments of the same assignment.
// Crossing a flipped layer can switch M/V halfway down a straight line.
export function ridgeLines(sheet) {
  const groups=[];
  for(const edge of sheet.edges) {
    if(!edge.ridge||!edge.angle) continue;
    const type=edge.angle<0?'V':'M';
    const a=sheet.uv[edge.a],b=sheet.uv[edge.b],delta=sub(b,a);
    if(length(delta)<epsilon) continue;
    let group=groups.find(g=>g.type===type&&
      Math.abs(dot(g.normal,sub(a,g.origin)))<epsilon&&
      Math.abs(dot(g.normal,sub(b,g.origin)))<epsilon);
    if(!group) {
      const axis=unit(delta);
      group={type,axis,normal:[-axis[1],axis[0]],origin:a,intervals:[]};
      groups.push(group);
    }
    const u=dot(group.axis,a),v=dot(group.axis,b);
    group.intervals.push(u<v?[u,v,a,b]:[v,u,b,a]);
  }
  const lines=[];
  for(const {type,intervals} of groups) {
    intervals.sort((a,b)=>a[0]-b[0]);
    let end=-Infinity;
    for(const [u,v,a,b] of intervals) {
      if(u>end+epsilon) lines.push({a:a.slice(),b:b.slice(),type});
      else if(v>end) lines.at(-1).b=b.slice();
      end=Math.max(end,v);
    }
  }
  return lines;
}
