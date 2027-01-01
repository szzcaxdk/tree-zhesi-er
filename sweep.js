// Motion between two solver states is linear per vertex. A first contact
// between two non-coplanar triangles is either a vertex on a face or two
// edges meeting. In both cases four moving points must be coplanar.
const det=(x,y,z,u,v,w,a,b,c)=>x*(v*c-w*b)+y*(w*a-u*c)+z*(u*b-v*a);
const point=(p,d,t)=>[p[0]+d[0]*t,p[1]+d[1]*t,p[2]+d[2]*t];
const minus=(p,q)=>[p[0]-q[0],p[1]-q[1],p[2]-q[2]];
const cross=(u,v)=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
const dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];

// At a root solve A + s(B-A) + t(C-A) = D for a face, or
// A + s(B-A) = C + t(D-C) for a pair of edges.
function contained(a,b,c,d,edges,border=1e-8) {
  const u=minus(b,a),v=edges?minus(c,d):minus(c,a),w=minus(edges?c:d,a);
  const n=cross(u,v),den=dot(n,n);
  if(den<1e-30||den<1e-22*dot(u,u)*dot(v,v)) return false;
  const s=dot(cross(w,v),n)/den,t=dot(cross(u,w),n)/den;
  return s>=-border&&t>=-border&&(edges?s<=1+border&&t<=1+border:s+t<=1+border);
}

// Signed volume of four linearly moving points is cubic in time.
function volume(a,b,c,d,da,db,dc,dd,out) {
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
  const u=c[0]-a[0],v=c[1]-a[1],w=c[2]-a[2];
  const i=d[0]-a[0],j=d[1]-a[1],k=d[2]-a[2];
  const X=db[0]-da[0],Y=db[1]-da[1],Z=db[2]-da[2];
  const U=dc[0]-da[0],V=dc[1]-da[1],W=dc[2]-da[2];
  const I=dd[0]-da[0],J=dd[1]-da[1],K=dd[2]-da[2];
  out[0]=det(x,y,z,u,v,w,i,j,k);
  out[1]=det(X,Y,Z,u,v,w,i,j,k)+det(x,y,z,U,V,W,i,j,k)+det(x,y,z,u,v,w,I,J,K);
  out[2]=det(X,Y,Z,U,V,W,i,j,k)+det(X,Y,Z,u,v,w,I,J,K)+det(x,y,z,U,V,W,I,J,K);
  out[3]=det(X,Y,Z,U,V,W,I,J,K);
  out[4]=1e-16+1e-13*(Math.abs(out[0])+Math.abs(out[1])+Math.abs(out[2])+Math.abs(out[3]));
}

// Split at stationary points so that crossings inside the step survive
// even when both end signs agree.
function crossing(a,b,c,d,da,db,dc,dd,edges,limit,coeff) {
  // A polynomial with Bernstein coefficients all of one sign has no
  // transverse crossing. Suppress roundoff on a coplanar grid.
  const p=coeff[0],q=coeff[1],r=coeff[2],s=coeff[3],eps=coeff[4];
  const m=p+q/3,n=p+(2*q+r)/3,end=p+q+r+s;
  if(Math.min(p,m,n,end)>=-eps||Math.max(p,m,n,end)<=eps) return limit;
  const valid=t=>t>1e-12&&t<limit&&contained(point(a,da,t),point(b,db,t),point(c,dc,t),point(d,dd,t),edges);
  if(!r&&!s) {
    const t=-p/q;
    return valid(t)?t:limit;
  }
  const ends=[];
  const split=t=>{if(t>0&&t<limit) ends.push(t);};
  const disc=r*r-3*s*q;
  if(s&&disc>0) {
    const h=-r-(r<0?-1:1)*Math.sqrt(disc);
    split(h/(3*s));
    split(q/h);
    if(ends.length>1&&ends[0]>ends[1]) ends.reverse();
  } else if(!s&&r) split(-q/(2*r));
  ends.push(limit);
  const f=t=>p+t*(q+t*(r+t*s));
  let left=0,fl=Math.abs(p)<eps?0:p;
  for(const right of ends) {
    const fr=f(right);
    if(fl*fr<0) {
      let lo=left,hi=right;
      for(let pass=0;pass<44;pass++) {
        const mid=(lo+hi)/2;
        if(f(mid)*fl>0) lo=mid;
        else hi=mid;
      }
      const t=(lo+hi)/2;
      if(valid(t)) return t;
    }
    left=right;fl=fr;
  }
  return limit;
}

function sweptBoxes(tris,start,end) {
  const bounds=start.map((p,i)=>{
    const q=end[i];
    return [Math.min(p[0],q[0]),Math.min(p[1],q[1]),Math.min(p[2],q[2]),
      Math.max(p[0],q[0]),Math.max(p[1],q[1]),Math.max(p[2],q[2])];
  });
  const faces=tris.map(([i,j,k],index)=>{
    const a=bounds[i],b=bounds[j],c=bounds[k];
    const box=[Math.min(a[0],b[0],c[0]),Math.min(a[1],b[1],c[1]),Math.min(a[2],b[2],c[2]),
      Math.max(a[3],b[3],c[3]),Math.max(a[4],b[4],c[4]),Math.max(a[5],b[5],c[5])];
    box.index=index;
    return box;
  });
  faces.sort((a,b)=>a[0]-b[0]);
  return {faces,bounds};
}

const apart=(a,b)=>a[0]>b[3]||b[0]>a[3]||a[1]>b[4]||b[1]>a[4]||a[2]>b[5]||b[2]>a[5];

// A diagonal of the triangulation is still paper. Build its adjacency
// only when a crossing lies precisely on an edge. A genuine paper edge
// and a fold whose two wings lie on the same side are free to separate.
function neighbours(tris,size) {
  let map;
  const key=(a,b)=>Math.min(a,b)*size+Math.max(a,b);
  return (a,b,c)=>{
    if(!map) {
      map=new Map();
      for(const tri of tris) for(let k=0;k<3;k++) {
        const id=key(tri[k],tri[(k+1)%3]);
        if(!map.has(id)) map.set(id,[]);
        map.get(id).push(tri[(k+2)%3]);
      }
    }
    return map.get(key(a,b))?.find(v=>v!==c);
  };
}

// Look down the piercing edge p–q. At an internal seam the third
// vertices of the adjacent faces project to opposite sides of the seam.
function inside(a,b,c,p,q,side,adjacent) {
  const u=side(p,q,a,b),v=side(p,q,b,c),w=side(p,q,c,a);
  if(u&&u===v&&v===w) return true;
  function seam(i,j,k,s) {
    const x=adjacent(i,j,k);
    return x!==undefined&&side(p,q,j,x)===-s;
  }
  return (!u&&v&&v===w&&seam(a,b,c,v))||(!v&&w&&w===u&&seam(b,c,a,w))||
    (!w&&u&&u===v&&seam(c,a,b,u));
}

// Strictly straddling the face plane rules out single-vertex contacts,
// common crease edges and coplanar stacks. Test both directions: the
// clipped intersection segment may end on only one triangle's edges.
function piercing(pos,face,other,adjacent) {
  const a=pos[face[0]],b=pos[face[1]],c=pos[face[2]];
  const n=cross(minus(b,a),minus(c,a)),eps=Math.sqrt(dot(n,n))*1e-8;
  if(eps<1e-24) return;
  let from=other[2],p=pos[from],h=dot(n,minus(p,a));
  for(const i of other) {
    const q=pos[i],g=dot(n,minus(q,a));
    if((h>eps&&g< -eps)||(h< -eps&&g>eps)) {
      const t=h/(h-g);
      const hit=point(p,minus(q,p),t);
      if(contained(a,b,c,hit,false,-1e-8)) return {from,to:i,t};
      if(contained(a,b,c,hit,false)) {
        const side=(u,v,x,y)=>{
          const d=dot(cross(minus(pos[v],pos[u]),minus(pos[x],pos[u])),minus(pos[y],pos[u]));
          return Math.abs(d)<=Math.abs(h-g)*1e-8?0:Math.sign(d);
        };
        if(inside(face[0],face[1],face[2],from,i,side,adjacent)) return {from,to:i,t};
      }
    }
    from=i;p=q;h=g;
  }
}

function intersection(pos,a,b,adjacent) {
  return piercing(pos,a,b,adjacent)||piercing(pos,b,a,adjacent);
}

// Diagnose existing non-coplanar penetrations without assuming an up
// direction. A caller can restrict the check to pairs involving an edit.
export function inspectIntersections(sheet,pos=sheet.pos,edited) {
  const {faces}=sweptBoxes(sheet.tris,pos,pos);
  const adjacent=neighbours(sheet.tris,pos.length);
  const active=edited&&sheet.tris.map(edited);
  let crossed=0,first;
  for(let i=0;i<faces.length;i++) {
    const f=faces[i],a=sheet.tris[f.index];
    for(let j=i+1;j<faces.length;j++) {
      const g=faces[j];
      if(g[0]>f[3]) break;
      if(apart(f,g)||(active&&!active[f.index]&&!active[g.index])) continue;
      const b=sheet.tris[g.index];
      const hit=intersection(pos,a,b,adjacent);
      if(hit) {
        crossed++;
        first??=hit;
      }
    }
  }
  return {crossed,first};
}

// Touching at t=1 is allowed. Initial contacts can separate. Persistent
// coplanar overlaps are handled by the flat stack solver, not here.
export function firstContact(sheet,before,after,include) {
  const {tris}=sheet,delta=after.map((p,i)=>minus(p,before[i]));
  const moving=delta.map(d=>dot(d,d)>1e-24);
  if(!moving.some(Boolean)) return;
  const {faces,bounds}=sweptBoxes(tris,before,after);
  const adjacent=neighbours(tris,before.length);
  for(const f of faces) {
    const [a,b,c]=tris[f.index];
    f.moving=moving[a]||moving[b]||moving[c];
  }
  let time=1,hit,touching;
  const coeff=new Float64Array(5);
  function calculate(a,b,c,d) {
    volume(before[a],before[b],before[c],before[d],delta[a],delta[b],delta[c],delta[d],coeff);
  }
  function check(a,b,c,d,edges) {
    calculate(a,b,c,d);
    if(!touching&&Math.abs(coeff[0])<=coeff[4]&&
       Math.max(Math.abs(coeff[1]),Math.abs(coeff[2]),Math.abs(coeff[3]))>coeff[4]) {
      touching=contained(before[a],before[b],before[c],before[d],edges);
    }
    time=crossing(before[a],before[b],before[c],before[d],
      delta[a],delta[b],delta[c],delta[d],edges,time,coeff);
  }
  // A step can start exactly on a face, triangulation diagonal, vertex or
  // edge. The first nonzero coefficient gives the sign just after t=0,
  // regardless of drag speed. Only stop if an edge is entering a face.
  function side(a,b,c,d) {
    if(a===c||a===d||b===c||b===d) return 0;
    calculate(a,b,c,d);
    for(let k=0;k<4;k++) if(Math.abs(coeff[k])>coeff[4]) return Math.sign(coeff[k]);
    return 0;
  }
  function entering([a,b,c],other) {
    let p=other[2],h=side(a,b,c,p);
    for(const q of other) {
      const g=side(a,b,c,q);
      if(h*g<0&&inside(a,b,c,p,q,side,adjacent)) return true;
      p=q;h=g;
    }
    return false;
  }
  for(let i=0;i<faces.length;i++) {
    const f=faces[i],a=tris[f.index];
    for(let j=i+1;j<faces.length;j++) {
      const g=faces[j];
      if(g[0]>f[3]) break;
      if(!(f.moving||g.moving)||apart(f,g)) continue;
      const b=tris[g.index];
      // Ordinary bending about a common edge cannot be a new contact.
      const shared=Number(a.includes(b[0]))+Number(a.includes(b[1]))+Number(a.includes(b[2]));
      if(shared>=2||(include&&!include(f.index,g.index))) continue;
      const old=time;
      touching=false;
      for(let k=0;k<3;k++) {
        const v=a[k],w=b[k];
        if(!apart(bounds[v],g)&&!b.includes(v)) check(b[0],b[1],b[2],v,false);
        if(!apart(bounds[w],f)&&!a.includes(w)) check(a[0],a[1],a[2],w,false);
        const u=a[(k+1)%3];
        for(let m=0;m<3;m++) {
          const p=b[m],q=b[(m+1)%3];
          if(v===p||v===q||u===p||u===q) continue;
          const va=bounds[v],ua=bounds[u],pb=bounds[p],qb=bounds[q];
          let axis=0;
          for(;axis<3;axis++) {
            if(Math.min(va[axis],ua[axis])>Math.max(pb[axis+3],qb[axis+3])||
               Math.min(pb[axis],qb[axis])>Math.max(va[axis+3],ua[axis+3])) break;
          }
          if(axis===3) check(v,u,p,q,true);
        }
      }
      if(touching&&(entering(a,b)||entering(b,a))) time=0;
      if(time<old) {
        // Do not trap a user trying to withdraw an existing penetration.
        if(intersection(before,a,b,adjacent)) time=old;
        else {
          hit={time,faces:[Math.min(f.index,g.index),Math.max(f.index,g.index)]};
          if(!time) return hit;
        }
      }
    }
  }
  return hit;
}

// Leave a very small gap on the approaching side, so another drag toward
// the same barrier cannot tunnel through from a rounded t=0 contact.
export function limitMotion(sheet,previous,include) {
  // A single sheet starting flat has no separated layers. Its in-plane
  // inversions are handled by the material-frame foldover limiter.
  if(!sheet.rankAxes&&previous.every(p=>Math.abs(p[2]-previous[0][2])<1e-10)) return;
  const hit=firstContact(sheet,previous,sheet.pos,include);
  if(!hit) return;
  let travel=0;
  for(const face of hit.faces) for(const i of sheet.tris[face]) {
    const d=minus(sheet.pos[i],previous[i]);
    travel=Math.max(travel,Math.sqrt(dot(d,d)));
  }
  const t=Math.max(0,hit.time-1e-6/Math.max(travel,1e-12));
  sheet.pos=previous.map((p,i)=>point(p,minus(sheet.pos[i],p),t));
  return 'stopped';
}
