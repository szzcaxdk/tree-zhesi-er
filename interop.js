import {Sheet, length, sub} from './engine.js';
import earcut from './vendor/earcut/earcut.js';
import {inspectPattern} from './cp-tools.js';

const assignments = ['U','B','M','V','F'];
export const ink = {B:'#403d49', M:'#b04957', V:'#376c9e', U:'#766a83', F:'#aba3b3'};

export function pattern(lines, requireFlat=false) {
  const {vertices,edges,types,issues}=inspectPattern(lines,{includeEdges:true});
  const issue=issues.find(({kind})=>kind==='invalid'||kind==='conflict'||(requireFlat&&kind!=='unassigned'));
  if(issue) throw new Error(issue.message);
  return {vertices,edges,types};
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
    type:cp.edges_assignment?.[i] || (cp.edges_foldAngle?.[i] < 0 ? 'M' : cp.edges_foldAngle?.[i] > 0 ? 'V' :
      cp.edges_foldAngle?.[i]===0?'F':'U')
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
  if (lines.length < 4 || lines.length > 450) throw new Error('请使用含 4–450 条线的方纸展开图。');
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

async function solve(input) {
  const worker=new Worker(new URL('./interop-worker.js?v=3',import.meta.url),{type:'module'});
  let timeout;
  try {
    return await new Promise((resolve,reject)=>{
      timeout=setTimeout(()=>reject(new Error('平折求解超时，请减少折线或指定更多山谷方向。')),12000);
      worker.onmessage=({data})=>data.error?reject(new Error(data.error)):resolve(data);
      worker.onerror=()=>reject(new Error('无法运行平折求解器，请通过网站或本地服务器打开工作台。'));
      worker.postMessage(input);
    });
  } finally { clearTimeout(timeout); worker.terminate(); }
}

const atBorder=(a,b)=>a.some((v,k)=>(Math.abs(v)<1e-7||Math.abs(1-v)<1e-7)&&Math.abs(b[k]-v)<1e-7);
const twiceArea=(points,[a,b,c])=>(points[b][0]-points[a][0])*(points[c][1]-points[a][1])-
  (points[c][0]-points[a][0])*(points[b][1]-points[a][1]);

function meshFold({V,Vf,FV,ranks}) {
  const uv=[], pos=[], tris=[], triangleRanks=[], indexes=new Map();
  const xy = Vf.map(([x,y]) => [x,y]);
  const center = [0,1].map(k => (Math.max(...xy.map(p=>p[k]))+Math.min(...xy.map(p=>p[k])))/2);
  const subdivisions = Math.max(2,Math.min(9,Math.floor(Math.sqrt(1400 / FV.reduce((s,f)=>s+f.length-2,0)))));
  // Shared edges have identical integer barycentric coordinates even when
  // interpolating in opposite directions produces a different last digit.
  function index(triangle, weights, source, folded) {
    const key=triangle.flatMap((v,k)=>weights[k]?[v+':'+weights[k]]:[]).sort().join(',');
    if (indexes.has(key)) return indexes.get(key);
    const i=uv.length;
    indexes.set(key,i);
    uv.push(source);
    pos.push(folded);
    return i;
  }
  FV.forEach((face,fi) => {
    const polygon=face.map(i=>V[i]);
    const local=earcut(polygon.flat());
    for(let t=0;t<local.length;t+=3) {
      let triangle=local.slice(t,t+3).map(i=>face[i]);
      if (twiceArea(V,triangle)<0) triangle.reverse();
      const q=triangle.map(i=>V[i]), f=triangle.map(i=>Vf[i]);
      const iMap=new Map(), n=subdivisions;
      const interpolate=(points,k,i,j)=>points[0][k]*(1-(i+j)/n)+points[1][k]*i/n+points[2][k]*j/n;
      for(let i=0;i<=n;i++) for(let j=0;j<=n-i;j++) {
        const source=[0,1].map(k=>interpolate(q,k,i,j));
        const coords=[0,1].map(k=>interpolate(f,k,i,j)-center[k]);
        coords.push(f[0].length===3 ? interpolate(f,2,i,j) : 0);
        iMap.set(i+','+j,index(triangle,[n-i-j,i,j],source,coords));
      }
      for(let i=0;i<n;i++) for(let j=0;j<n-i;j++) {
        const at=(x,y)=>iMap.get(x+','+y);
        tris.push([at(i,j),at(i+1,j),at(i,j+1)]);
        if(i+j<n-1) tris.push([at(i+1,j),at(i+1,j+1),at(i,j+1)]);
      }
    }
    if(ranks) while(triangleRanks.length<tris.length) triangleRanks.push(ranks[fi]);
  });
  if (!tris.length || uv.length>=5000) throw new Error('纸面网格为空或超出编辑上限。');
  if(Math.abs(tris.reduce((sum,t)=>sum+twiceArea(uv,t),0)-2)>1e-6)
    throw new Error('折面不能完整覆盖一张方纸。');
  const sheet=new Sheet({uv,pos,tris,ranks:ranks?triangleRanks:undefined});
  sheet.remember(.15,true);
  let perimeter=0;
  for(const e of sheet.edges) {
    if(ranks && Math.abs(e.rest-length(sub(pos[e.a],pos[e.b])))>1e-6)
      throw new Error('折后纸面有拉伸，无法等距平折。');
    if(e.d===undefined) {
      if(!atBorder(uv[e.a],uv[e.b])) throw new Error('折面之间出现未接合的内边，无法作为单张纸导入。');
      perimeter+=e.rest;
      continue;
    }
    if(e.angle===undefined) continue;
    e.ridge=true;
    // atan2(±0, -1) cannot distinguish mountain and valley at a half-turn.
    if(ranks) {
      const front=twiceArea(pos,tris[e.face])>0;
      e.angle=(front===(triangleRanks[e.face]>triangleRanks[e.other])?1:-1)*Math.PI;
    }
  }
  if(Math.abs(perimeter-4)>1e-6 || uv.length-sheet.edges.length+tris.length!==1)
    throw new Error('折面连接不完整，请检查是否为单张方纸。');
  return sheet;
}

function foldedFrame(cp,folded,map,side,lines) {
  const V=cp.vertices_coords.map(map),FV=cp.faces_vertices;
  const Vf=folded.vertices_coords.map(p=>p.map(x=>x/side));
  if(Vf.some(p=>![2,3].includes(p.length)||!p.every(Number.isFinite)||p.length!==Vf[0].length) ||
    FV.some(f=>f.length<3||f.some(i=>!Number.isInteger(i)||!V[i]))) throw new Error('FOLD 的折面或坐标无效。');
  if(Vf[0].length===3 && Vf.some(p=>Math.abs(p[2]-Vf[0][2])>1e-9))
    return {V,Vf,FV}; // preserve actual 3D heights
  const faces=FV.map(f=>f.slice());
  const reversed=faces.map(face=>face.reduce((sum,i,j)=>{
    const k=face[(j+1)%face.length];
    return sum+V[i][0]*V[k][1]-V[k][0]*V[i][1];
  },0)<0);
  faces.forEach((f,i)=>{if(reversed[i]) f.reverse();});
  const orders=(folded.faceOrders||[]).map(([a,b,s])=>[a,b,reversed[b]?-s:s]);
  const edges=cp.edges_vertices.map(([a,b])=>a<b?[a,b]:[b,a]);
  const types=edges.map(([a,b],i)=>atBorder(V[a],V[b])?'B':lines[i].type);
  return solve({vertices:V,edges,types,faces,folded:Vf.map(p=>p.slice(0,2)),orders});
}

export async function foldPattern(traces) {
  const result=await solve(pattern(traces.filter(l=>l.type!=='F'),true));
  return {sheet:meshFold(result),traces,peakLayers:result.peakLayers};
}

export function readPattern(source, extension) {
  const {lines,cp,folded} = extension === 'fold' ? readFold(JSON.parse(source)) : readCP(source);
  const {map,side}=squareMap(lines);
  const traces=lines.filter(line=>line.type!=='B')
    .map(line=>({...line,a:map(line.a),b:map(line.b)})).filter(l=>!atBorder(l.a,l.b));
  return {lines,cp,folded,map,side,traces};
}

export async function importPattern(source, extension) {
  const {lines,cp,folded,map,side,traces}=readPattern(source,extension);
  if (!folded || !cp.faces_vertices?.length) return foldPattern(traces);
  const result=await foldedFrame(cp,folded,map,side,lines);
  return {sheet:meshFold(result),traces,peakLayers:result.peakLayers};
}
