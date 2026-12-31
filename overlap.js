const area=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
const depth=(face,w)=>w.reduce((s,x,i)=>s+face.points[i][2]*x,0);

export function weights([x,y],[a,b,c]) {
  const den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
  if (Math.abs(den)<1e-13) return;
  const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/den;
  const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/den;
  const w=1-u-v;
  if (Math.min(u,v,w)>=-1e-7) return [u,v,w];
}

export function projectedFace(triangle,i,coords,priority) {
  const points=triangle.map(v=>coords[v]);
  const [a,b,c]=points;
  return {triangle,i,points,priority,
    left:Math.min(a[0],b[0],c[0]),right:Math.max(a[0],b[0],c[0]),
    bottom:Math.min(a[1],b[1],c[1]),top:Math.max(a[1],b[1],c[1])};
}

// Clip two projected triangles. Depth and displacement are affine within
// each triangle. Comparing at all overlap vertices also catches a narrow
// strip that would be missed by checking either mesh's vertices alone.
export function overlaps(a,b,epsilon=1e-8) {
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
      if(from*to<0) {
        const t=from/(from-to);
        next.push([u[0]+(v[0]-u[0])*t,u[1]+(v[1]-u[1])*t]);
      }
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
