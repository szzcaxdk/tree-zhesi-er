// Distances are fractions of the original paper side. Never use the cursor's
// snap radius as a tolerance when deciding which creases actually meet.
const EPS = 1e-7;
const ANGLE_EPS = Math.PI / 1800; // allow 0.1° of coordinate rounding
const STEP = Math.PI / 8;
const clamp = x => Math.min(1, Math.max(0, x));
const clean = x => x < EPS ? 0 : x > 1-EPS ? 1 : x;
const valid = p => Array.isArray(p) && p.length === 2 && p.every(v =>
  Number.isFinite(v) && v >= -EPS && v <= 1+EPS);
const dist2 = (a,b) => (a[0]-b[0])**2 + (a[1]-b[1])**2;
const midpoint = (a,b) => [(a[0]+b[0])/2, (a[1]+b[1])/2];
const border = ([x,y]) => x === 0 || x === 1 || y === 0 || y === 1;
const onSide = (a,b) => a.some((v,k) => (v === 0 || v === 1) && v === b[k]);

function segment(a,b,type) {
  const dx = b[0]-a[0], dy = b[1]-a[1], len = Math.hypot(dx,dy);
  return {a,b,type,len,dx:dx/len,dy:dy/len};
}
function along(l,p) { return (p[0]-l.a[0])*l.dx + (p[1]-l.a[1])*l.dy; }
function at(l,t) { return [l.a[0]+l.dx*t,l.a[1]+l.dy*t]; }
function foot(l,p) { return at(l,Math.min(l.len,Math.max(0,along(l,p)))); }

// For collinear overlaps the relevant breakpoints are endpoints. Collect them
// explicitly in inspectPattern so a reversed or partly retraced line counts once.
function crossing(l,r) {
  // A pair of straight segments meeting at a shared endpoint cannot also
  // cross elsewhere. Re-solving near-collinear rounded coordinates can create
  // a second, spurious vertex. Overlaps still use endpoint projections below.
  if (l.b && r.b && (dist2(l.a,r.a) <= EPS*EPS || dist2(l.a,r.b) <= EPS*EPS ||
      dist2(l.b,r.a) <= EPS*EPS || dist2(l.b,r.b) <= EPS*EPS)) return;
  const den = l.dx*r.dy - l.dy*r.dx;
  if (Math.abs(den) < 1e-12) return;
  const x = r.a[0]-l.a[0], y = r.a[1]-l.a[1];
  const t = (x*r.dy-y*r.dx)/den, u = (x*l.dy-y*l.dx)/den;
  if (t >= -EPS && t <= l.len+EPS && u >= -EPS && u <= r.len+EPS)
    return at(l,t).map(clean);
}

// Test necessary flat-fold conditions on *rays*, not on input line counts.
// Passing these tests says nothing about global layer order or reachability.
export function inspectPattern(lines,{includeEdges=false}={}) {
  const issues = [], vertices = [], segments = [], folds = [];
  const report = (kind,point,message) => issues.push({kind,point,message});
  const bins = new Map();
  function node(p) {
    const x = Math.floor(p[0]/EPS), y = Math.floor(p[1]/EPS);
    const key = (i,j) => i*(Math.ceil(1/EPS)+3)+j;
    for (let i=x-1;i<=x+1;i++) for (let j=y-1;j<=y+1;j++) {
      const ids = bins.get(key(i,j));
      if (ids) for (const id of ids) if (dist2(p,vertices[id]) <= EPS*EPS) return id;
    }
    const id = vertices.push(p)-1, k = key(x,y);
    if (!bins.has(k)) bins.set(k,[]);
    bins.get(k).push(id);
    return id;
  }
  // Export uses this same arrangement, adding the whole square and auxiliary
  // strokes so a dangling line keeps its actual endpoint in the saved file.
  const input = includeEdges ? [...edges,...lines] : lines;
  for (const {a,b,type} of input) {
    if (!includeEdges && (type === 'F' || type === 'B')) continue;
    if (!valid(a) || !valid(b) || !['M','V','U','F','B'].includes(type) || dist2(a,b) <= EPS*EPS) {
      report('invalid',valid(a) ? a.slice() : [.5,.5],'检查折线的长度、坐标和线型。');
      continue;
    }
    const l = segment(a.map(clean),b.map(clean),type);
    if (l.len <= EPS) continue;
    if (onSide(l.a,l.b)) {
      if (!includeEdges) continue;
      l.type = 'B';
    } else if (type === 'B') {
      report('invalid',midpoint(a,b),'纸边应位于原纸的四条边上。');
      continue;
    }
    l.cuts = new Set([node(l.a),node(l.b)]);
    folds.push(l);
  }
  for (let i=0;i<folds.length;i++) {
    const l = folds[i];
    for (let j=0;j<i;j++) {
      const r = folds[j], p = crossing(l,r);
      if (p) {
        const id = node(p);
        l.cuts.add(id);
        r.cuts.add(id);
      } else {
        // Include T joints displaced by tiny rounding errors as well as overlaps.
        for (const q of [l.a,l.b]) if (dist2(q,foot(r,q)) <= EPS*EPS) r.cuts.add(node(q));
        for (const q of [r.a,r.b]) if (dist2(q,foot(l,q)) <= EPS*EPS) l.cuts.add(node(q));
      }
    }
  }
  const pieces = new Map();
  for (const l of folds) {
    const ids = [...l.cuts].sort((i,j) => along(l,vertices[i])-along(l,vertices[j]));
    for (let k=1;k<ids.length;k++) {
      const i = ids[k-1], j = ids[k];
      const key = Math.min(i,j)*vertices.length+Math.max(i,j);
      if (!pieces.has(key)) pieces.set(key,{i,j,types:new Set()});
      pieces.get(key).types.add(l.type);
    }
  }
  const rays = vertices.map(() => []);
  const graph = includeEdges ? {edges:[],types:[]} : {};
  // Keys encode the two sorted vertex indices, giving stable lexical order.
  const keys = includeEdges ? [...pieces.keys()].sort((a,b) => a-b) : pieces.keys();
  for (const key of keys) {
    const {i,j,types} = pieces.get(key);
    const a = vertices[i], b = vertices[j];
    const conflict = types.has('M') && types.has('V');
    const type = types.has('B') ? 'B' : conflict || types.has('U') ? 'U' :
      types.has('M') ? 'M' : types.has('V') ? 'V' : 'F';
    if (includeEdges) {
      graph.edges.push(i<j ? [i,j] : [j,i]);
      graph.types.push(type);
    }
    if (type === 'B' || type === 'F') continue;
    if (conflict) report('conflict',midpoint(a,b),'同一段折线同时标了山折和谷折。');
    else if (type === 'U') report('unassigned',midpoint(a,b),'这段折线的山谷方向待定。');
    segments.push({a,b,type});
    rays[i].push({angle:Math.atan2(b[1]-a[1],b[0]-a[0]),type});
    rays[j].push({angle:Math.atan2(a[1]-b[1],a[0]-b[0]),type});
  }
  rays.forEach((star,i) => {
    const point = vertices[i], n = star.length;
    if (!n || border(point)) return;
    if (n === 1) return report('dangling',point,'折线在纸内中断，请接到其他折线或纸边。');
    if (n%2) return report('odd',point,`内点有 ${n} 条折痕，平折需要偶数条。`);
    star.sort((a,b) => a.angle-b.angle);
    let sum = 0, mountains = 0, valleys = 0;
    for (let k=0;k<n;k++) {
      if (k%2) sum += star[k].angle-star[k-1].angle;
      if (star[k].type === 'M') mountains++;
      if (star[k].type === 'V') valleys++;
    }
    if (Math.abs(sum-Math.PI) > ANGLE_EPS)
      report('kawasaki',point,`川崎条件要求交替扇角之和为 180°，此处为 ${(sum*180/Math.PI).toFixed(2)}°。`);
    const unknown = n-mountains-valleys;
    if (Math.abs(Math.abs(mountains-valleys)-2) > unknown)
      report('maekawa',point,`前川条件要求山谷数相差 2，此处有 ${mountains} 山 ${valleys} 谷${unknown ? '、'+unknown+' 条待定' : ''}。`);
  });
  return {issues,vertices,segments,...graph};
}

const corners = [[0,0],[1,0],[1,1],[0,1]];
const edges = corners.map((p,i) => segment(p,corners[(i+1)%4],'B'));
const landmarks = [...corners,[.5,.5],...edges.map(l => midpoint(l.a,l.b))];
const cache = new WeakMap();
const empty = [];

function references(lines) {
  // Edits can splice, replace or mutate a line in place. Coordinates, unlike
  // array identity or line count, invalidate every affected intersection.
  const saved = cache.get(lines);
  if (saved && saved.coords.length === lines.length && lines.every(({a,b},i) => {
    const xy = saved.coords[i];
    return a[0] === xy[0] && a[1] === xy[1] && b[0] === xy[2] && b[1] === xy[3];
  })) return saved;
  const coords = lines.map(({a,b}) => [...a,...b]);
  const points = [...landmarks], strokes = [];
  for (const {a,b} of lines) {
    if (!valid(a) || !valid(b) || dist2(a,b) <= EPS*EPS) continue;
    const l = segment(a.map(clean),b.map(clean));
    points.push(l.a,l.b);
    for (const r of strokes) {
      const p = crossing(l,r);
      if (p) points.push(p);
    }
    strokes.push(l);
  }
  points.sort((a,b) => a[0]-b[0]);
  const result = {coords,points,strokes:[...strokes,...edges]};
  cache.set(lines,result);
  return result;
}

function nearest(points,p,tol) {
  let lo = 0, hi = points.length;
  while (lo < hi) {
    const mid = (lo+hi) >>> 1;
    if (points[mid][0] < p[0]-tol) lo = mid+1;
    else hi = mid;
  }
  let best, limit = tol*tol;
  for (let i=lo;i<points.length && points[i][0]<=p[0]+tol;i++) {
    const d = dist2(points[i],p);
    if (d <= limit) { best = points[i]; limit = d; }
  }
  return best?.slice();
}

function ray(origin,p) {
  const theta = STEP*Math.round(Math.atan2(p[1]-origin[1],p[0]-origin[0])/STEP);
  const dx = Math.cos(theta), dy = Math.sin(theta);
  const reach = (x,d) => Math.abs(d)<EPS ? Infinity : d>0 ? (1-x)/d : -x/d;
  const len = Math.min(reach(origin[0],dx),reach(origin[1],dy));
  return {a:origin,dx,dy,len};
}

// The explicit grid/angle modes are constraints. Smart mode works only near
// references, leaving the cursor free to draw arbitrary off-grid creases.
export function snapPoint(point,origin,lines=empty,{mode='smart',div=8,tolerance=.02}={}) {
  const p = point.map(clamp), n = Math.max(1,Math.round(div));
  const grid = p.map(x => Math.round(x*n)/n);
  if (mode === 'grid' || (mode === 'both' && !origin)) return grid;
  if (mode === 'angle' || mode === 'both') {
    if (!origin) return p;
    const q = mode === 'both' ? grid : p, l = ray(origin,q);
    const end = at(l,l.len);
    return (dist2(end,q) <= tolerance*tolerance ? end : foot(l,q)).map(clean);
  }
  if (mode !== 'smart') return p;
  const {points,strokes} = references(lines);
  const landmark = nearest(points,p,tolerance);
  if (landmark) return landmark;
  const l = origin && ray(origin,p), projected = l && foot(l,p);
  const angular = projected && dist2(projected,p) <= tolerance*tolerance;
  let joint, base, jointD = tolerance*tolerance, baseD = jointD;
  for (const s of strokes) {
    const q = angular && crossing(l,s);
    if (q && dist2(p,q) <= jointD) { jointD = dist2(p,q); joint = q; }
    const f = foot(s,p), d = dist2(p,f);
    if (d <= baseD) { baseD = d; base = f; }
  }
  if (joint) return joint;
  if (base) return base.map(clean);
  // An off-axis grid point would silently bend an exact angle. Offer the grid
  // only if the same point lies on the selected ray, or no angle was acquired.
  if (dist2(p,grid) <= tolerance*tolerance && (!angular || dist2(foot(l,grid),grid) <= EPS*EPS)) return grid;
  return angular ? projected.map(clean) : p;
}
