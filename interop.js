import {Sheet, length, sub} from './engine.js';
import earcut from './vendor/earcut/earcut.js';
import {X} from './vendor/flat-folder/conversion.js';

const assignments = ['U','B','M','V','F'];
export const ink = {B:'#403d49', M:'#b04957', V:'#376c9e', U:'#766a83', F:'#aba3b3'};
const border = [[0,0],[1,0],[1,1],[0,1]].map((a,i,points) => ({a,b:points[(i+1)%4],type:'B'}));
const between = (a,b) => length(sub(a,b)) > 1e-7;

export function pattern(lines) {
  const input = [...border, ...lines].filter(({a,b}) => between(a,b));
  const [vertices, edges, parents] = X.L_2_V_EV_EL(input.map(({a,b}) => [a,b]));
  return {vertices, edges, types: parents.map(group =>
    group.map(i => input[i].type).find(type => type === 'B') || input[group.at(-1)].type)};
}

export function exportPattern(format, lines) {
  const {vertices,edges,types} = pattern(lines);
  const n = value => +value.toFixed(8);
  if (format === 'cp') {
    return edges.map(([a,b],i) => [assignments.indexOf(types[i]), ...[a,b].flatMap(index => {
      const [x,y] = vertices[index]; return [n(400*x-200),n(200-400*y)];
    })].join(' ')).join('\n')+'\n';
  }
  if (format === 'fold') return JSON.stringify({
    file_spec:1.2, file_creator:'tree-zhesi eR', file_classes:['singleModel'],
    frame_classes:['creasePattern'], frame_attributes:['2D'], vertices_coords:vertices,
    edges_vertices:edges, edges_assignment:types,
    edges_foldAngle:types.map(type => ({M:-180,V:180,U:null}[type] ?? (type === 'U' ? null : 0)))
  },null,2);
  const shapes = edges.map(([a,b],i) => {
    const [x1,y1] = vertices[a], [x2,y2] = vertices[b], type = types[i];
    const dash = type === 'V' ? ' stroke-dasharray="5 3"' : type === 'U' ? ' stroke-dasharray="2 3"' : '';
    return `  <line x1="${n(x1*400)}" y1="${n((1-y1)*400)}" x2="${n(x2*400)}" y2="${n((1-y2)*400)}" stroke="${ink[type]}"${dash}/>`;
  });
  return ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -5 410 410" width="410" height="410">',
    '<g stroke-width="1.5" fill="none">',...shapes,'</g>','</svg>'].join('\n');
}

function readFold(raw) {
  const frames = [raw, ...(raw.file_frames || [])];
  const resolve = (i, seen = new Set()) => {
    if (!frames[i] || seen.has(i)) throw new Error('FOLD 的帧引用无效。');
    const frame = frames[i];
    if (!frame.frame_inherit) return frame;
    return {...resolve(frame.frame_parent ?? 0, new Set([...seen,i])), ...frame};
  };
  const cp = frames.map((_,i) => resolve(i)).find(f =>
    f.vertices_coords?.every(p => p.length === 2) && !f.frame_classes?.includes('foldedForm'));
  if (!cp?.edges_vertices?.length) throw new Error('FOLD 需要含有二维方纸展开图和折线。');
  const folded = frames.map((_,i) => resolve(i)).find(f =>
    f.frame_classes?.includes('foldedForm') && f.vertices_coords?.length === cp.vertices_coords.length);
  const lines = cp.edges_vertices.map(([a,b],i) => ({
    a:cp.vertices_coords[a], b:cp.vertices_coords[b],
    type:cp.edges_assignment?.[i] || (cp.edges_foldAngle?.[i] < 0 ? 'M' : cp.edges_foldAngle?.[i] > 0 ? 'V' : 'U')
  }));
  return {lines, cp, folded};
}

function readCP(source) {
  const lines = source.replace(/^\uFEFF/,'').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  return {lines: lines.map(line => {
    const tokens = line.split(/\s+/).map(Number);
    const [type,x,y,u,v] = tokens;
    if (tokens.length !== 5 || !tokens.every(Number.isFinite) || !assignments[type]) {
      throw new Error('CP 每行应为「线型 x1 y1 x2 y2」，线型为 0–4。');
    }
    return {a:[x,-y],b:[u,-v], type:assignments[type]};
  })};
}

function squareMap(lines) {
  if (lines.length < 4 || lines.length > 450) throw new Error('首版支持 4–450 条线的方纸基本形。');
  if (lines.some(({a,b,type}) => ![a,b].every(p => p?.length===2 && p.every(Number.isFinite)) || !assignments.includes(type))) {
    throw new Error('展开图的坐标或折线类型无效。');
  }
  const boundary = lines.filter(line => line.type === 'B');
  const points = boundary.length ? boundary.flatMap(line => [line.a,line.b]) : lines.flatMap(line => [line.a,line.b]);
  // An imported square can be rotated. Try each boundary direction before falling back to XY.
  const directions = [[1,0], ...boundary.map(({a,b}) => {
    const d=sub(b,a), l=length(d); return l > 0 ? d.map(v => v/l) : [1,0];
  })];
  for (const [u,v] of directions) {
    const project = ([x,y]) => [x*u+y*v,-x*v+y*u];
    const projected = points.map(project);
    const lo = [0,1].map(k => Math.min(...projected.map(p => p[k])));
    const hi = [0,1].map(k => Math.max(...projected.map(p => p[k])));
    const side = hi[0]-lo[0];
    if (side <= 1e-8 || Math.abs((hi[1]-lo[1])/side-1) > .002) continue;
    const map = p => project(p).map((x,i) => (x-lo[i])/side);
    const edge = p => p.map((x,i) => Math.abs(x)<.002 ? i*2 : Math.abs(x-1)<.002 ? i*2+1 : -1);
    if (boundary.some(({a,b}) => {
      const ea=edge(map(a)), eb=edge(map(b));
      return !ea.some((value,i) => value >= 0 && value === eb[i]);
    })) continue;
    if (lines.some(({a,b}) => [a,b].some(p => map(p).some(x => x<-.002 || x>1.002)))) continue;
    return {map,side};
  }
  throw new Error('请使用一张未裁切的正方形展开图。');
}

async function solve(cp) {
  const worker = new Worker(new URL('./vendor/flat-folder/compute.js',import.meta.url), {type:'module'});
  const request = (type,args = []) => new Promise((resolve,reject) => {
    const rejectSolve = () => reject(new Error('无法求得基本形。请检查折线是否闭合，以及山谷分配是否支持平折。'));
    const timer = setTimeout(rejectSolve,12000);
    worker.onmessage = ({data}) => {
      if (data.type === 'note') return;
      clearTimeout(timer);
      resolve(data.arg);
    };
    worker.onerror = () => { clearTimeout(timer); rejectSolve(); };
    worker.postMessage({type,args});
  });
  try {
    await request('setup');
    const fold = await request('doc_type_side_2_fold',[cp,'cp',false]);
    if (!fold?.FV?.length || fold.Vf.some(p => !p?.every(Number.isFinite))) throw new Error('展开图存在无法计算的面。');
    const moves = fold.Vf.some((p,i) => length(sub(p,fold.V[i])) > .001);
    if (!moves) return {...fold, ranks:fold.FV.map(() => 0)};
    await request('get_cell');
    await request('build_variables');
    await request('build_constraints');
    if ((await request('presolve'))?.[0] !== 'ok') throw new Error('山谷分配冲突，当前展图无法平折。');
    const [status, choices] = await request('solve',[1]);
    if (status !== 'success') throw new Error('求解器没有找到平折层序。');
    const [cells] = await request('Gi_2_CD_FO',[choices.map(() => 0)]);
    const below = fold.FV.map(() => new Set());
    for (const cell of cells) for (let i=1;i<cell.length;i++) below[cell[i]].add(cell[i-1]);
    return {...fold, ranks:layerRanks(below)};
  } finally { worker.terminate(); }
}

function layerRanks(below) {
  const ranks = below.map(() => 0);
  for (let pass=0;pass<below.length;pass++) {
    let changed = false;
    below.forEach((faces,i) => {
      const rank = Math.max(0,...[...faces].map(f => ranks[f]+1));
      if (rank !== ranks[i]) { ranks[i]=rank; changed=true; }
    });
    if (!changed) return ranks;
  }
  // A global height can fail for valid regional layer orders.
  return ranks.map((_,i) => below[i].size);
}

function meshFold({V,Vf,FV,ranks}) {
  const uv=[], pos=[], counts=[], tris=[], indexes=new Map();
  const xy = Vf.map(([x,y]) => [x,y]);
  const center = [0,1].map(k => (Math.max(...xy.map(p=>p[k]))+Math.min(...xy.map(p=>p[k])))/2);
  const maximumRank = Math.max(...ranks);
  const subdivisions = Math.max(2,Math.min(9,Math.floor(Math.sqrt(1400 / FV.reduce((s,f)=>s+f.length-2,0)))));
  function index(source, folded) {
    const key=source.map(x=>x.toFixed(7)).join(',');
    if (indexes.has(key)) {
      const i=indexes.get(key);
      pos[i][2]=(pos[i][2]*counts[i]+folded[2])/(counts[i]+1);
      counts[i]++;
      return i;
    }
    const i=uv.length;
    indexes.set(key,i);
    counts.push(1);
    uv.push(source);
    pos.push(folded);
    return i;
  }
  FV.forEach((face,fi) => {
    const polygon=face.map(i=>V[i]);
    const local=earcut(polygon.flat());
    for(let t=0;t<local.length;t+=3) {
      let triangle=local.slice(t,t+3).map(i=>face[i]);
      const [a,b,c]=triangle.map(i=>V[i]);
      if ((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]) < 0) triangle=triangle.reverse();
      const q=triangle.map(i=>V[i]), f=triangle.map(i=>Vf[i]);
      const iMap=new Map(), n=subdivisions;
      const interpolate=(points,k,i,j)=>points[0][k]*(1-(i+j)/n)+points[1][k]*i/n+points[2][k]*j/n;
      for(let i=0;i<=n;i++) for(let j=0;j<=n-i;j++) {
        const source=[0,1].map(k=>interpolate(q,k,i,j));
        const coords=[0,1].map(k=>interpolate(f,k,i,j)-center[k]);
        coords.push((f[0].length===3 ? interpolate(f,2,i,j) : 0) + (ranks[fi]-maximumRank/2)*.006);
        iMap.set(i+','+j,index(source,coords));
      }
      for(let i=0;i<n;i++) for(let j=0;j<n-i;j++) {
        const at=(x,y)=>iMap.get(x+','+y);
        tris.push([at(i,j),at(i+1,j),at(i,j+1)]);
        if(i+j<n-1) tris.push([at(i+1,j),at(i+1,j+1),at(i,j+1)]);
      }
    }
  });
  if (!tris.length) throw new Error('没有找到可模拟的纸面。');
  const sheet=new Sheet({uv,pos,tris});
  sheet.remember(.15,true);
  return sheet;
}

export async function importPattern(source, extension) {
  const {lines,cp,folded} = extension === 'fold' ? readFold(JSON.parse(source)) : readCP(source);
  const {map,side}=squareMap(lines);
  const traces=lines.filter(line=>line.type!=='B')
    .map(line=>({...line,a:map(line.a),b:map(line.b)}));
  if (folded && cp.faces_vertices?.length && folded.vertices_coords.every(p=>p.length>=2 && p.every(Number.isFinite))) {
    const faceCount=cp.faces_vertices.length;
    const below=cp.faces_vertices.map(()=>new Set());
    for (const [a,b,sign] of folded.faceOrders || []) {
      if (a<0||b<0||a>=faceCount||b>=faceCount) continue;
      if (sign>0) below[a].add(b); else if(sign<0) below[b].add(a);
    }
    return {sheet:meshFold({V:cp.vertices_coords.map(map),Vf:folded.vertices_coords.map(p=>p.map(x=>x/side)),
      FV:cp.faces_vertices,ranks:layerRanks(below)}),traces};
  }
  // Flat-Folder's CP entry point also splits intersections for edge-only FOLD files.
  const result=await solve(exportPattern('cp',traces));
  const minX=Math.min(...result.V.map(p=>p[0])), minY=Math.min(...result.V.map(p=>p[1]));
  const size=Math.max(...result.V.map(p=>p[0]))-minX;
  const normalize=([x,y])=>[(x-minX)/size,(y-minY)/size];
  return {sheet:meshFold({...result,V:result.V.map(normalize),Vf:result.Vf.map(normalize)}),traces};
}
