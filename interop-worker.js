// Flat-Folder's geometry and constraint solver, working in the paper's own
// unit square (+Y up, +Z toward the viewer) for both CP and FOLD.
import {X} from './vendor/flat-folder/conversion.js';
import {M} from './vendor/flat-folder/math.js';
import {CON} from './vendor/flat-folder/constraints.js';
import {SOLVER} from './vendor/flat-folder/solver.js';
import {NOTE} from './vendor/flat-folder/note.js';

function layerRanks(faces, edges) {
  // Flat-Folder encodes each overlapping pair once, lower face first.
  const above=faces.map(()=>[]), count=faces.map(()=>0), ranks=faces.map(()=>0);
  for(const edge of edges) {
    const [b,a]=M.decode(edge);
    above[b].push(a);
    count[a]++;
  }
  const queue=ranks.flatMap((_,i)=>count[i]?[]:[i]);
  for(const b of queue) for(const a of above[b]) {
    ranks[a]=Math.max(ranks[a],ranks[b]+1);
    if(--count[a]===0) queue.push(a);
  }
  if(queue.length===faces.length) return {ranks};

  // Each remaining face has a remaining predecessor. Follow one per face
  // until the first repetition and discard any path leading into the cycle.
  const below=[];
  for(const [b,row] of above.entries()) if(count[b]) for(const a of row) below[a]=b;
  let a=count.findIndex(n=>n>0);
  const seen=new Map(), path=[];
  while(!seen.has(a)) {
    seen.set(a,path.length);
    path.push([below[a],a]);
    a=below[a];
  }
  return {cycle:path.slice(seen.get(a))};
}

function solveRanks(faces,initial,BI,BF,BT,FC,CF,CC) {
  // A locally consistent solution may have a cycle across separate overlap
  // regions. Any global order must reverse at least one pair in that cycle.
  // Partition by the first reversed free pair, keeping prior pairs fixed.
  const limit=64, branches=[[]];
  let truncated=false;
  for(const branch of branches) {
    // Both initial_assignment and solve mutate assignments in place.
    const seed=initial.slice(), counts={all:0,reduced:0};
    for(const [i,order] of branch) seed[i]=order;
    const BA=SOLVER.initial_assignment(seed,BF,BT,BI,FC,CF,CC,counts);
    // On conflict the solver returns [constraintType, faces, edges].
    if(Array.isArray(BA[1])) {
      if(!branch.length) throw new Error('山谷分配冲突，当前展开图无法平折。');
      continue;
    }
    const GB=SOLVER.get_components(BI,BF,BT,BA,FC,CF,CC,counts);
    const GA=SOLVER.solve(BI,BF,BT,BA.slice(),GB,FC,CF,CC,1);
    if(!Array.isArray(GA)) {
      if(!branch.length) throw new Error('未找到满足约束的平折层序。');
      continue;
    }
    const edges=X.BF_GB_GA_GI_2_edges(BF,GB,GA,GA.map(()=>0));
    const {ranks,cycle}=layerRanks(faces,edges);
    if(ranks) return ranks;
    const prefix=branch.slice();
    for(const [lower,upper] of cycle) {
      const i=BI.get(M.encode_order_pair([lower,upper]));
      if(BA[i]) continue; // includes all user orders and their implications
      if(branches.length>=limit) { truncated=true; break; }
      const order=lower<upper?1:2;
      branches.push([...prefix,[i,3-order]]);
      prefix.push([i,order]);
    }
  }
  if(truncated) throw new Error('已达层序搜索上限，尚未找到整面无循环的层序。请补充山谷方向后重试。');
  throw new Error('层序在不同区域形成循环，工作台暂时无法整面叠放。');
}

export function solveFlat({vertices:V, edges:EV, types:EA, faces, folded, orders=[]}) {
  NOTE.show=false;
  const FV=faces || X.V_EV_2_VV_FV(V,EV)[1];
  const [EF]=X.EV_FV_2_EF_FE(EV,FV);
  if(!FV.length || EF.some((f,i)=>f.length!==(EA[i]==='B'?1:2)||f.includes(undefined)))
    throw new Error('纸边或相邻折面没有完整接合。');
  const Vf=folded || X.V_FV_EV_EA_2_Vf_Ff(V,FV,EV,EA)[0];
  if(Vf.some(p=>!p?.every(Number.isFinite))) throw new Error('存在与纸面分离的折线。');
  const area=(face,points)=>M.polygon_area2(M.expand(face,points));
  const flipped=FV.map(face=>area(face,Vf)<0);
  for(const [i,[a,b]] of EV.entries()) {
    const [f,g]=EF[i];
    if(Math.abs(M.dist(V[a],V[b])-M.dist(Vf[a],Vf[b]))>1e-6 ||
       (g!==undefined && (flipped[f]===flipped[g])!==(EA[i]==='F')))
      throw new Error('相邻折面无法等距闭合，请检查折线角度和端点。');
  }
  // Using a tolerance tied to the shortest input line can erase narrow
  // slivers of real overlap between long, nearly coincident paper edges.
  const [P,SP,parents]=X.L_eps_2_V_EV_EL(EV.map(e=>M.expand(e,Vf)),1e-7);
  // The sweep merges adjacent collinear pieces. A crease split at a
  // construction point still touches the same pair of faces only once.
  const pair=e=>EF[e].length===1?EF[e][0]:M.encode_order_pair(EF[e]);
  const SE=parents.map(group=>[...new Map(group.map(e=>[pair(e),e])).values()]);
  const [,CP]=X.V_EV_2_VV_FV(P,SP);
  if(!CP.length) throw new Error('无法区分折后各层的边界。');
  const [SC]=X.EV_FV_2_EF_FE(SP,CP);
  const [CF,FC]=X.EF_FV_P_SP_SE_CP_SC_2_CF_FC(EF,FV,P,SP,SE,CP,SC);
  const areas=CP.map(cell=>area(cell,P));
  if(FC.some((cells,f)=>Math.abs(cells.reduce((s,c)=>s+areas[c],0)-area(FV[f],V))>2e-6))
    throw new Error('折后覆盖区域与原纸面积不符，请检查重叠的折线。');

  CON.build();
  const BF=X.EF_SP_SE_CP_CF_2_BF(EF,SP,SE,CP,CF);
  const BI=new Map(BF.map((key,i)=>[key,i]));
  const BT=X.BF_BI_EF_SE_CF_SC_2_BT(BF,BI,EF,SE,CF,SC);
  const CC=X.FC_BF_BI_BT_2_CC(FC,BF,BI,BT);
  const initial=SOLVER.EF_EA_Ff_BF_BI_2_BA0(EF,EA,flipped,BF,BI);
  for(const [a,b,sign] of orders) {
    if(![a,b].every(i=>Number.isInteger(i)&&FV[i]) || a===b || ![-1,1].includes(sign))
      throw new Error('FOLD 中的面序无效。');
    const i=BI.get(M.encode_order_pair([a,b]));
    if(i===undefined) continue;
    // FOLD faceOrders is relative to the second face's folded normal.
    const above=sign*(flipped[b]?-1:1)>0;
    const order=(a<b)===above?2:1;
    if(initial[i] && initial[i]!==order) throw new Error('FOLD 指定层序与山谷分配冲突。');
    initial[i]=order;
  }
  const ranks=solveRanks(FV,initial,BI,BF,BT,FC,CF,CC);
  for(const [i,[f,g]] of EF.entries()) {
    if(g===undefined || EA[i]==='F') continue;
    const type=(ranks[f]>ranks[g])!==flipped[f]?'M':'V';
    if(ranks[f]===ranks[g] || (EA[i]!=='U' && EA[i]!==type))
      throw new Error('折面层序与标记的山谷方向不符。');
  }
  return {V,Vf,FV,ranks,peakLayers:CF.reduce((n,c)=>Math.max(n,c.length),0)};
}

if(typeof WorkerGlobalScope!=='undefined') self.onmessage=({data})=>{
  try { self.postMessage(solveFlat(data)); }
  catch(error) { self.postMessage({error:error.constructor===Error?error.message:'平折求解失败，请检查折线和纸面连接。'}); }
};
