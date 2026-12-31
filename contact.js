import {add,sub,scale,mix,dot,cross,unit,length} from './engine.js';
import {layerPriority,layersAt,weights} from './paper.js';

const epsilon=1e-8;
const clearance=.009; // same nominal point/face separation as Sheet.contact
const area=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
const depth=(face,w)=>w.reduce((s,x,i)=>s+face.points[i][2]*x,0);

function projectSheet(sheet,view) {
  const forward=view.forward;
  const right=view.right||unit(cross(Math.abs(forward[1])<.9?[0,1,0]:[1,0,0],forward));
  const up=view.up||cross(forward,right);
  const project=p=>[dot(p,right),dot(p,up),dot(p,forward)];
  const vertices=sheet.pos.map(project);
  const face=(triangle,i,coords=vertices)=>{
    const points=triangle.map(v=>coords[v]);
    const x=points.map(p=>p[0]),y=points.map(p=>p[1]);
    return {triangle,i,points,priority:layerPriority(sheet,i,forward),
      left:Math.min(...x),right:Math.max(...x),bottom:Math.min(...y),top:Math.max(...y)};
  };
  const faces=sheet.tris.map((t,i)=>face(t,i));
  return {vertices,faces,face,project,forward};
}

// Clip two projected triangles. Depth and displacement are affine within
// each triangle. Comparing at all overlap vertices also catches a narrow
// strip that would be missed by checking either mesh's vertices alone.
function overlaps(a,b) {
  if(a.left>=b.right-epsilon||b.left>=a.right-epsilon||
     a.bottom>=b.top-epsilon||b.bottom>=a.top-epsilon) return;
  const orientation=Math.sign(area(...b.points));
  if(!orientation) return;
  let polygon=a.points;
  for(let i=0;i<3;i++) {
    const p=b.points[i],q=b.points[(i+1)%3];
    const side=v=>area(p,q,v)*orientation;
    const next=[];
    for(let j=0;j<polygon.length;j++) {
      const u=polygon[j],v=polygon[(j+1)%polygon.length];
      const from=side(u),to=side(v);
      if(from>=0) next.push(u);
      if(from*to<0) next.push(mix(u,v,from/(from-to)));
    }
    if(next.length<3) return;
    polygon=next;
  }
  if(!polygon.some((p,j)=>j>1&&Math.abs(area(polygon[0],polygon[j-1],p))>1e-13)) return;
  const pairs=[];
  for(const p of polygon) {
    const wa=weights(p,a.points),wb=weights(p,b.points);
    if(wa&&wb) pairs.push({wa,wb,gap:depth(b,wb)-depth(a,wa)});
  }
  if(pairs.length) return pairs;
}

function lift(sheet,group,{faces,forward}) {
  // Only move along the view ray. This leaves the overlap polygons fixed
  // throughout the drag, including at partial overlap and dissimilar meshes.
  const incident=sheet.pos.map(()=>[]);
  for(const face of faces) for(const v of face.triangle) incident[v].push(face);
  const pending=new Set(),motion=new Map(),cache=new Map();
  function push(i,w) {
    if(w<=(motion.get(i)||0)+epsilon) return;
    if(sheet.pins.has(i)) throw new Error('盖在上方的纸层有固定点，请先解除固定或换个位置。');
    motion.set(i,Math.min(1,w));
    for(const face of incident[i]) pending.add(face);
  }
  for(const [i,w] of group) push(i,w);
  let stacked=false,carried=false;
  function covers(a) {
    if(cache.has(a)) return cache.get(a);
    const above=[];
    for(const b of faces) {
      if(b===a) continue;
      const polygon=overlaps(a,b);
      if(!polygon) continue;
      stacked=true;
      const gaps=polygon.map(p=>p.gap);
      if(Math.min(...gaps)<-epsilon&&Math.max(...gaps)>epsilon) {
        throw new Error('这里的纸层已有交叉，请换到没有交叉的位置挑起。');
      }
      if(Math.min(...gaps)<-epsilon) continue;
      if(Math.max(...gaps)<=epsilon) {
        if(b.priority===a.priority) throw new Error('重合纸面的层序不清，请先换个位置。');
        if(b.priority<a.priority) continue;
      }
      above.push({b,polygon});
    }
    cache.set(a,above);
    return above;
  }
  const amount=(face,w)=>w.reduce((s,v,k)=>s+v*(motion.get(face.triangle[k])||0),0);
  // Propagate the displacement through every covering layer. For different
  // triangulations the upper patch may need to move a little more, never less.
  let visits=0;
  while(pending.size) {
    if(++visits>faces.length*16) throw new Error('层间牵连太多，请先从外侧逐层挑开。');
    const a=pending.values().next().value;
    pending.delete(a);
    for(const {b,polygon} of covers(a)) for(const {wa,wb} of polygon) {
      const need=amount(a,wa);
      if(need<=amount(b,wb)+epsilon) continue;
      for(let j=0;j<3;j++) if(wb[j]>epsilon) push(b.triangle[j],need);
      carried=true;
    }
  }
  if(!stacked) return;
  const initial=sheet.pos.slice();
  return {
    message:carried?'已连同上方纸层一起挑起。旋转视角可查看层间位置。':'已挑起所选纸层。旋转视角可查看间隙。',
    apply(delta) {
      const height=Math.max(0,dot(delta,forward));
      for(const [i,w] of motion) sheet.pos[i]=add(initial[i],scale(forward,height*w));
    }
  };
}

// Mark the stationary sheet below a pocket, stopping at folded edges.
function lowerPatch(sheet,hits) {
  const links=sheet.tris.map(()=>[]);
  const normals=sheet.normals();
  for(const {face:a,other:b,ridge} of sheet.edges) {
    if(b===undefined||ridge||sheet.ranks?.[a]!==sheet.ranks?.[b]||dot(normals[a],normals[b])<0) continue;
    links[a].push(b);
    links[b].push(a);
  }
  const patch=new Set(hits.map(hit=>hit.i));
  for(const i of patch) for(const v of links[i]) patch.add(v);
  return patch;
}

function tuck(sheet,center,i,group,{vertices,faces,face,project,forward}) {
  const hits=layersAt(vertices[i],faces,sheet);
  if(hits.length<2) return;
  const target=hits.findIndex(h=>length(sub(h.uv,sheet.uv[i]))<epsilon);
  if(target<0||target===hits.length-1) throw new Error('目标下方没有可见夹层，请选择夹层上方的纸面。');
  const gap=hits[target].z-hits[target+1].z;
  if(gap<2*clearance-epsilon) throw new Error('夹层贴得太紧，请先用「挑层」挑开目标纸面，再塞入纸边。');
  const guard=lowerPatch(sheet,hits.slice(target+1));
  const fixed=new Set([i,...sheet.pins.keys()]);
  for(const j of guard) for(const v of sheet.tris[j]) fixed.add(v);
  if(fixed.has(center)) throw new Error('选中的点与夹层底面相连，请改选一条外露的纸边。');
  const moving=new Map();
  const goal=hits[target].z-Math.min(.025,gap/2);
  const slide=sub(sheet.pos[i],sheet.pos[center]);
  const planar=sub(slide,scale(forward,dot(slide,forward)));
  const updated=vertices.slice();
  for(const [j,w] of group) {
    if(fixed.has(j)) continue;
    const offset=add(planar,scale(forward,goal-vertices[j][2]));
    const p=add(sheet.pos[j],scale(offset,w));
    moving.set(j,p);
    updated[j]=project(p);
  }
  // Reject the entire move before changing the sheet if even part of the
  // inserted patch would protrude through the lower sheet at its destination.
  for(const [j,t] of sheet.tris.entries()) {
    if(!t.some(v=>moving.has(v))) continue;
    const moved=face(t,j,updated);
    for(const k of guard) {
      if(overlaps(moved,faces[k])?.some(p=>p.gap>epsilon)) {
        throw new Error('附近的纸会碰到夹层底面，请先挑开更宽的间隙。');
      }
    }
  }
  return {
    message:'纸边已放入目标纸面和下一层之间。旋转视角可检查位置。',
    apply() { for(const [j,p] of moving) sheet.pos[j]=p.slice(); }
  };
}

// Called once at pointer-down. Single-sheet manipulations retain the free
// sculpting solver. Stack edits use absolute targets, independent of frame rate.
export function prepareContact(sheet,{mode,center,i,group,view}) {
  if(mode!=='lift'&&mode!=='tuck') return;
  const scene=projectSheet(sheet,view);
  return mode==='lift'?lift(sheet,group,scene):tuck(sheet,center,i,group,scene);
}
