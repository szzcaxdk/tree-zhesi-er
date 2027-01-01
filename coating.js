// A stretched mesh can cross itself. The nearest depth can then alternate
// dozens of times *inside* one overlap. Keep a consistent order between
// continuous pieces of paper, without painting over any pixels or moving UVs.
import {dot, length, sub} from './engine.js';

function regionsOf(sheet,faces) {
  const links=faces.map(()=>[]);
  for(const {face:i,other:j,ridge} of sheet.edges) {
    if(j===undefined||ridge||faces[i].side!==faces[j].side||faces[i].priority!==faces[j].priority)continue;
    links[i].push(j);links[j].push(i);
  }
  const group=[],parts=[];
  for(let i=0;i<faces.length;i++) if(!group[i]) {
    const part={id:parts.length,faces:[],priority:faces[i].priority,side:faces[i].side,
      border:0,ridge:0,distorted:0,area:0};
    parts.push(part);group[i]=part;part.faces.push(i);
    for(const j of part.faces) for(const k of links[j]) if(!group[k]){group[k]=part;part.faces.push(k);}
  }
  for(const e of sheet.edges) {
    const {face,other,a,b,rest,ridge}=e;
    if(other===undefined)group[face].border+=rest;
    if(ridge&&other!==undefined){group[face].ridge+=rest;group[other].ridge+=rest;}
    if(Math.abs(length(sub(sheet.pos[a],sheet.pos[b]))-rest)>rest*.10) {
      group[face].distorted++;
      if(other!==undefined)group[other].distorted++;
    }
  }
  return {parts,group};
}

// Only the overlap votes use a coarse, model-relative lattice. The final
// rasterizer still samples every original triangle at full display resolution.
function overlapVotes(faces,group) {
  const pairs=new Map();
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const f of faces) for(const [x,y] of f.points) {
    left=Math.min(x,left);right=Math.max(x,right);
    top=Math.min(y,top);bottom=Math.max(y,bottom);
  }
  const n=104,scale=(n-1)/Math.max(right-left,bottom-top,1e-7);
  const hits=Array(n*n);
  function vote(i,j,delta) {
    if(i===j)return;
    const key=i*group.length+j;
    let pair=pairs.get(key);
    if(!pair){pair={i,j,min:Infinity,max:-Infinity,balance:0,count:0};pairs.set(key,pair);}
    pair.min=Math.min(pair.min,delta);pair.max=Math.max(pair.max,delta);
    pair.balance+=Math.abs(delta)<1e-8?0:Math.sign(delta);pair.count++;
  }
  for(const {points:[a,b,c],i} of faces) {
    const region=group[i],id=region.id;
    const ax=(a[0]-left)*scale,ay=(a[1]-top)*scale;
    const bx=(b[0]-left)*scale,by=(b[1]-top)*scale;
    const cx=(c[0]-left)*scale,cy=(c[1]-top)*scale;
    const area=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    region.area+=Math.abs(area)/2;
    if(Math.abs(area)<1e-9) continue;
    const x0=Math.floor(Math.min(ax,bx,cx)),x1=Math.floor(Math.max(ax,bx,cx));
    const y0=Math.floor(Math.min(ay,by,cy)),y1=Math.floor(Math.max(ay,by,cy));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
      const dx=x+.43-ax,dy=y+.57-ay;
      const u=(dx*(cy-ay)-dy*(cx-ax))/area,v=((bx-ax)*dy-(by-ay)*dx)/area;
      if(u<0||v<0||u+v>1)continue;
      const z=a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]),idx=y*n+x;
      const stack=hits[idx]||=[];
      let seen=false;
      for(let k=0;k<stack.length;k+=2){
        const j=stack[k];
        if(j===id){seen=true;continue;}
        if(id<j)vote(id,j,z-stack[k+1]);else vote(j,id,stack[k+1]-z);
      }
      if(!seen)stack.push(id,z);
    }
  }
  return pairs.values();
}

export function stabilize(sheet,drawing,forward,focus=sheet.cover,normals) {
  if(!drawing.length)return drawing;
  const active=focus && dot(focus.forward,forward)>.2;
  // The two sides of a partially opened fold have different rank axes.
  // Signed priorities in these frames only break ties within a stack.
  // Comparing them across a hinge can hide the nearer flap completely.
  if(!active&&sheet.rankAxes) return drawing;
  const flat=sheet.pos.every(p=>Math.abs(p[2]-sheet.pos[0][2])<1e-9);
  if(!active&&flat&&sheet.ranks)return drawing;
  const faces=[];
  for(const face of drawing)faces[face.i]=face;
  const {parts,group}=regionsOf(sheet,faces);
  if(parts.length===1)return drawing;
  const chosen=active?group[focus.face]:null;
  if(sheet.rankAxes) {
    for(const part of parts) {
      part.bias=part===chosen?2:0;
      part.order=new Map();
    }
    return drawing.map(f=>({...f,patch:group[f.i]}));
  }
  const votes=overlapVotes(faces,group);
  // An unmarked, severely stretched island in the middle of a panel
  // has no material edge from which the opposite coating could emerge.
  for(const p of parts) {
    p.inverted=!p.ridge&&!p.border&&p.distorted>p.faces.length*.3;
    p.order=new Map();
  }
  function order(a,b,sign) {
    if(a===b||!sign)return;
    a.order.set(b.id,sign);b.order.set(a.id,-sign);
  }
  for(const {i,j,min,max,balance,count} of votes) {
    const a=parts[i],b=parts[j];
    const crossing=min<-1e-7&&max>1e-7;
    if(sheet.ranks&&a.priority!==b.priority&&(crossing||Math.max(Math.abs(min),Math.abs(max))<.015)) {
      order(a,b,Math.sign(a.priority-b.priority));
    } else if(crossing) {
      const sign=Math.abs(balance)>.05*count?Math.sign(balance):Math.sign(a.area-b.area);
      order(a,b,sign);
    }
  }
  // The two patches physically join at their hinge. Its bend tells which
  // side comes out on top, even if a dent covers most of the open paper.
  // Older sculpts may have no ridge tags, or even no stored bend angles.
  const hinges=new Map();
  for(const e of sheet.edges) {
    if(e.other===undefined)continue;
    const a=group[e.face],b=group[e.other];
    if(a.side===b.side)continue;
    if(sheet.ranks&&a.priority!==b.priority) {
      order(a,b,Math.sign(a.priority-b.priority));continue;
    }
    let bend=e.angle;
    if(!e.ridge) {
      normals??=sheet.normals();
      const current=sheet.angle(e,normals);
      if(Math.abs(current)<2.1)continue;
      if(!bend||Math.abs(bend)<2.1) bend=current;
    }
    if(!bend)continue;
    const i=Math.min(a.id,b.id),j=Math.max(a.id,b.id),key=i*parts.length+j;
    if(!hinges.has(key))hinges.set(key,{i,j,length:0,score:0,explicit:false});
    const hinge=hinges.get(key);
    hinge.length+=e.rest;
    hinge.score+=e.rest*Math.sign(bend)*(parts[i].side===1?1:-1);
    // At exact coincidence the cross product has no reliable sign. Only
    // a saved hinge direction can disambiguate an old, unranked flat fold.
    hinge.explicit||=e.ridge||(flat&&Math.abs(e.angle)>2.1);
  }
  for(const {i,j,length,score,explicit} of hinges.values()) {
    if(explicit||parts[i].order.has(j)&&length>.075&&Math.abs(score)>length*.6)
      order(parts[i],parts[j],Math.sign(score));
  }
  for(const p of parts) {
    p.bias=p===chosen?2:p.inverted?-1:0;
  }
  // The same comparison is used for the pixel owner and the layer picker.
  return drawing.map(f=>({...f,patch:group[f.i]}));
}

export function comparePatches(a,b) {
  if(!a||!b||a===b)return 0;
  return a.bias-b.bias||a.order.get(b.id)||0;
}
