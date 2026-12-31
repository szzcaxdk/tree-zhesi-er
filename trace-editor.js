import {inspectPattern} from './cp-tools.js';

// All coordinates are normalized, +Y up. Return a replacement array only
// after an edit succeeds, so the caller can commit it as a single undo step.
const EPS = 1e-7;
const near = (a,b) => (a[0]-b[0])**2+(a[1]-b[1])**2 <= EPS*EPS;
const boundary = x => x <= EPS || x >= 1-EPS;
const clean = x => boundary(x) ? Number(x>.5) : x;
function point(p) {
  if (!Array.isArray(p) || p.length !== 2 || p.some(x => !Number.isFinite(x) || x < -EPS || x > 1+EPS))
    throw new Error('请选择方纸以内的位置。');
  return p.map(clean);
}
function selected(lines,index) {
  if (!Number.isInteger(index) || !lines[index]) throw new Error('请先选中一条折线。');
  return lines[index];
}

// Use the export arrangement to keep true crossings and T joints stable when
// moving a nearby node. Exclude corners belonging only to the paper outline.
const cache = new WeakMap();
function nodes(lines) {
  const old = cache.get(lines);
  if (old?.keys.length === lines.length && lines.every(({a,b},i) => {
    const k = old.keys[i];
    return a[0] === k[0] && a[1] === k[1] && b[0] === k[2] && b[1] === k[3];
  })) return old.nodes;
  const {vertices,edges,types} = inspectPattern(lines,{includeEdges:true});
  const ids = new Set();
  edges.forEach(([i,j],k) => {
    if (types[k] !== 'B') { ids.add(i); ids.add(j); }
  });
  const result = [...ids].map(i => vertices[i]);
  cache.set(lines,{nodes:result,keys:lines.map(({a,b}) => [...a,...b])});
  return result;
}

export function nearestNode(lines,p,tolerance=.02) {
  let best, limit = tolerance*tolerance;
  for (const q of nodes(lines)) {
    const d = (p[0]-q[0])**2+(p[1]-q[1])**2;
    if (d <= limit) { best = q; limit = d; }
  }
  return best?.slice();
}

function axis({a,b}) {
  const size = Math.hypot(b[0]-a[0],b[1]-a[1]);
  if (size <= EPS) throw new Error('两个端点重合了，请给折线保留长度。');
  const dx = (b[0]-a[0])/size, dy = (b[1]-a[1])/size;
  const along = p => (p[0]-a[0])*dx+(p[1]-a[1])*dy;
  const inline = p => Math.abs((p[0]-a[0])*dy-(p[1]-a[1])*dx) <= EPS;
  const contains = p => inline(p) && along(p) >= -EPS && along(p) <= size+EPS;
  const at = t => t <= EPS ? a : t >= size-EPS ? b : [a[0]+dx*t,a[1]+dy*t];
  return {size,along,inline,contains,at};
}

// Subtract collinear covered intervals; leave unrelated strokes unsplit.
// A different assignment must never silently replace the user's markings.
function append(out,line) {
  if (!['M','V','U','F'].includes(line.type)) throw new Error('请选择有效的折线类型。');
  const a = point(line.a), b = point(line.b);
  const {size,along,inline,at} = axis({a,b});
  if (a.some((v,i) => boundary(v) && b[i] === v)) throw new Error('纸边不能另画成折线。');
  const intervals = [];
  for (const other of out) {
    if (!inline(other.a) || !inline(other.b)) continue;
    const t = along(other.a), u = along(other.b);
    const lo = Math.max(0,Math.min(t,u)), hi = Math.min(size,Math.max(t,u));
    if (hi-lo <= EPS) continue;
    if (other.type !== line.type) throw new Error('重合处的线型不同，请先统一标记或擦除重叠段。');
    intervals.push([lo,hi]);
  }
  let start = 0;
  for (const [lo,hi] of intervals.sort((x,y) => x[0]-y[0])) {
    if (lo-start > EPS) out.push({...line,a:at(start),b:at(lo)});
    start = Math.max(start,hi);
  }
  if (size-start > EPS) out.push({...line,a:at(start),b});
}
export function addLine(lines,line) {
  const out = lines.slice();
  append(out,line);
  return out;
}

export function mirrorLines(lines,axis='x',index=null) {
  if (!['x','y'].includes(axis)) throw new Error('请选择左右或上下镜像。');
  const mirror = ([x,y]) => axis === 'x' ? [1-x,y] : [x,1-y];
  const out = lines.slice();
  for (const line of index == null ? lines : [selected(lines,index)]) {
    append(out,{...line,a:mirror(line.a),b:mirror(line.b)});
  }
  return out;
}

export function splitLine(lines,index,p) {
  const line = selected(lines,index);
  const {along,size,at} = axis(line);
  const t = p ? along(point(p)) : size/2;
  if (t <= EPS || t >= size-EPS) throw new Error('请在两个端点之间选择分割位置。');
  const out = lines.slice(), cut = at(t);
  out.splice(index,1,{...line,b:cut},{...line,a:cut.slice()});
  return out;
}

export function flipLine(lines,index) {
  const line = selected(lines,index);
  if (!['M','V'].includes(line.type)) throw new Error('请先给这条线标山折或谷折。');
  const out = [];
  lines.forEach((l,i) => append(out,i === index ? {...l,type:l.type === 'M' ? 'V' : 'M'} : l));
  return out;
}

export function moveNode(lines,from,to) {
  const start = point(from), end = point(to);
  // An edge point slides on its original side. At a corner either side works.
  const sides = [0,1].filter(i => boundary(start[i]));
  if (sides.length) {
    const k = sides.sort((i,j) => Math.abs(end[i]-start[i])-Math.abs(end[j]-start[j]))[0];
    end[k] = start[k];
  }
  if (near(start,end)) return lines.slice();
  const existing = nodes(lines), out = [];
  let moved = false;
  for (const line of lines) {
    const {contains,along} = axis(line);
    if (!contains(start)) { append(out,line); continue; }
    if (line.a.some((v,i) => boundary(v) && Math.abs(v-line.b[i]) <= EPS))
      throw new Error('这条描线与纸边重合，请先擦除它。');
    moved = true;
    // Anchor every other crossing so dragging this junction moves only
    // incident segments. Also allow creating a node inside a plain stroke.
    const cuts = existing.filter(p => contains(p) && !near(p,start));
    cuts.push(start);
    cuts.sort((a,b) => along(a)-along(b));
    const shift = p => p === start ? end : p;
    for (let i=1;i<cuts.length;i++) {
      append(out,{...line,a:shift(cuts[i-1]),b:shift(cuts[i])});
    }
  }
  if (!moved) throw new Error('请拖动折线端点或交点。');
  return out;
}
