import {Sheet, sub, dot, length, mix, unit, rotate, clamp} from './engine.js';

const epsilon=1e-7;
const edgeKey=(a,b)=>a<b?a+':'+b:b+':'+a;

export function prepareCrease(source, start, end) {
  const separation=length(sub(end,start));
  if(separation<.045) throw new Error('两个折线点离得太近，请拉开一些。');
  const axis=unit(sub(end,start)), across=[-axis[1],axis[0]];
  const distance=point=>dot(sub(point,start),across);
  const along=point=>dot(sub(point,start),axis);
  const uv=source.uv.slice(), pos=source.pos.map(p=>p.slice());
  const side=uv.map(p=>{
    const value=distance(p);
    return Math.abs(value)<epsilon?0:value;
  });
  if(!side.some(value=>value>.012)||!side.some(value=>value<-.012)) {
    throw new Error('折线需要穿过纸面。请把至少一个点移到纸里面。');
  }
  const origin=uv.map((_,i)=>[i]), intersections=new Map(), tris=[];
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
  for(const triangle of source.tris) {
    const values=triangle.map(i=>side[i]);
    if(values.some(x=>x>0)&&values.some(x=>x<0)) {
      half(triangle,1);half(triangle,-1);
    } else tris.push(triangle);
  }
  if(uv.length>=5000) throw new Error('纸面网格已达到此工程的编辑上限。');
  const spine=uv.flatMap((p,i)=>side[i]===0?[{i,t:along(p)}]:[]).sort((a,b)=>a.t-b.t);
  if(spine.length<2) throw new Error('没有可用的折线，请换个位置。');
  const line=[uv[spine[0].i],uv[spine.at(-1).i]];
  const prior=new Map(source.edges.map(edge=>[edgeKey(edge.a,edge.b),edge]));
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
      const parents=[...new Set([...origin[edge.a],...origin[edge.b]])];
      const previous=parents.length===2?prior.get(edgeKey(...parents)):undefined;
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
