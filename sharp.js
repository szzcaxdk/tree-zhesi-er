import {Sheet,clamp,length,mix,sub,unit} from './engine.js';

const epsilon=1e-9;
const key=(i,j)=>i<j?i+':'+j:j+':'+i;
const area=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
const distance=(a,b)=>length(sub(a,b));
const projection=(a,b,p)=>((b[0]-a[0])*(p[0]-a[0])+(b[1]-a[1])*(p[1]-a[1]))/
  ((b[0]-a[0])**2+(b[1]-a[1])**2);

// Insert a finite segment into a material mesh. First insert its endpoints,
// then split each crossed edge exactly once in *both* incident triangles.
// Two crossed edges in the same triangle are joined by the second split.
function refinement(source) {
  const uv=source.uv.map(p=>p.slice()),pos=source.pos.map(p=>p.slice());
  let faces=source.tris.map((t,i)=>({t:t.slice(),i}));
  const edges=new Map(source.edges.map(e=>[key(e.a,e.b),e]));
  function append(point,world) {
    if(uv.length>=4999) throw new Error('纸面网格已达到此工程的编辑上限。');
    uv.push(point);
    pos.push(world);
    return uv.length-1;
  }
  function splitAt(a,b,t) {
    const v=append(mix(uv[a],uv[b],t),mix(pos[a],pos[b],t));
    const prior=edges.get(key(a,b));
    if(prior) {
      edges.set(key(a,v),prior);
      edges.set(key(v,b),prior);
    }
    return v;
  }
  function split(cuts) {
    if(!cuts.size) return;
    const next=[];
    function visit(t,i) {
      for(let j=0;j<3;j++) {
        const a=t[j],b=t[(j+1)%3],c=t[(j+2)%3],v=cuts.get(key(a,b));
        if(v===undefined) continue;
        visit([a,v,c],i);
        visit([v,b,c],i);
        return;
      }
      next.push({t,i});
    }
    for(const {t,i} of faces) visit(t,i);
    faces=next;
  }
  function insert(point) {
    const found=uv.findIndex(p=>distance(p,point)<epsilon);
    if(found>=0) return found;
    for(const [index,{t,i}] of faces.entries()) {
      const [a,b,c]=t.map(v=>uv[v]);
      const determinant=area(a,b,c);
      if(!determinant) continue;
      const weights=[area(b,c,point),area(c,a,point),area(a,b,point)].map(v=>v/determinant);
      if(weights.some(w=>w< -epsilon)) continue;
      const edge=weights.findIndex(w=>w<epsilon);
      if(edge>=0) {
        const u=t[(edge+1)%3],v=t[(edge+2)%3];
        const pivot=splitAt(u,v,projection(uv[u],uv[v],point));
        split(new Map([[key(u,v),pivot]]));
        return pivot;
      }
      const position=[0,1,2].map(k=>t.reduce((s,v,j)=>s+weights[j]*pos[v][k],0));
      const pivot=append(point,position);
      faces.splice(index,1,...t.map((v,j)=>({t:[v,t[(j+1)%3],pivot],i})));
      return pivot;
    }
    throw new Error('找不到连续的原纸面，请换一个纸边位置。');
  }
  function connect(start,end) {
    const p=uv[start],q=uv[end],len=distance(p,q);
    const sides=uv.map(v=>area(p,q,v)/len);
    const cuts=new Map();
    for(const {t} of faces) for(let j=0;j<3;j++) {
      const a=t[j],b=t[(j+1)%3],u=sides[a],v=sides[b];
      if(Math.abs(u)<epsilon||Math.abs(v)<epsilon||u*v>=0||cuts.has(key(a,b))) continue;
      const fraction=u/(u-v);
      const along=projection(p,q,mix(uv[a],uv[b],fraction));
      if(along>0&&along<1) cuts.set(key(a,b),splitAt(a,b,fraction));
    }
    split(cuts);
  }
  function finish() {
    const sheet=new Sheet({uv,pos,tris:faces.map(f=>f.t),pins:structuredClone([...source.pins]),
      ranks:source.ranks&&faces.map(f=>source.ranks[f.i]),
      rankAxes:source.rankAxes&&faces.map(f=>source.rankAxes[f.i].slice())});
    for(const edge of sheet.edges) {
      const {a,b,c,d}=edge,old=edges.get(key(a,b));
      // Recompute diagonal rest distances when either adjoining triangle
      // changed. Carry old plastic data exactly on the untouched mesh.
      const same=old&&((c===old.c&&d===old.d)||(c===old.d&&d===old.c));
      if(old?.ridge) edge.ridge=true;
      if(old?.angle!==undefined) {
        edge.angle=old.angle;
        edge.plastic=same?old.plastic:distance(pos[c],pos[d]);
      }
      if(old?.shapeLength!==undefined) {
        edge.shapeLength=old.shapeLength*(edge.rest/old.rest);
        if(d!==undefined) edge.shapeBend=same?old.shapeBend:distance(pos[c],pos[d]);
      } else if(!old) {
        const len=distance(pos[a],pos[b]),bend=d===undefined?undefined:distance(pos[c],pos[d]);
        if(Math.abs(len-edge.rest)>epsilon||(bend!==undefined&&Math.abs(bend-edge.bend)>epsilon)) {
          edge.shapeLength=Math.max(1e-5,len);
          edge.shapeBend=bend;
        }
      }
    }
    return sheet;
  }
  return {insert,connect,finish};
}

// The tip is a pair of triangles sharing the segment from the paper edge
// to a stationary interior root. Its displacement is affine on each panel.
export function prepareTip(source,vertexIndex,width=.07) {
  const point=source.uv[vertexIndex];
  if(!point||!Number.isFinite(width)) throw new Error('请选择一个有效的纸边位置。');
  width=clamp(width,.04,.20);
  const inward=point.map(v=>Math.abs(v)<epsilon?1:Math.abs(v-1)<epsilon?-1:0);
  if(!inward.some(Boolean)) throw new Error('拉尖需要从原纸的外边或纸角开始。');
  const axis=unit(inward),reach=.27+width*.65;
  const pivot=point.map((v,i)=>v+axis[i]*reach);
  const corner=inward.every(Boolean);
  const ends=[0,1].map(k=>point.map((v,i)=>{
    if(corner) return i===k?v+width*inward[i]:v;
    return inward[i]?v:clamp(v+(k?width:-width),0,1);
  }));
  const mesh=refinement(source);
  const root=mesh.insert(pivot),tips=ends.map(mesh.insert);
  for(const v of [vertexIndex,...tips]) mesh.connect(v,root);
  const sheet=mesh.finish();
  const denominators=ends.map(end=>area(end,pivot,point));
  const group=[];
  for(const [i,p] of sheet.uv.entries()) {
    const weight=Math.min(...ends.map((end,j)=>area(end,pivot,p)/denominators[j]));
    if(weight<=epsilon) continue;
    if(sheet.pins.has(i)) throw new Error('拉尖区域有固定点，请缩小宽度或解除固定。');
    group.push([i,Math.min(1,weight)]);
  }
  const onRidge=p=>{
    const t=projection(point,pivot,p);
    return t>=-epsilon&&t<=1+epsilon&&Math.abs(area(point,pivot,p))<=epsilon*reach;
  };
  return {sheet,group,onRidge};
}
