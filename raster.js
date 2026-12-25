// Orthographic opaque triangle rendering. Interpolate camera depth at each
// sample so intersecting projections do not depend on face drawing order.
export function rasterize(faces, width, height, density, pixels, depths, sides) {
  pixels.fill(0);
  depths.fill(-Infinity);
  sides?.fill(0);
  const bounds=[width,height,-1,-1];
  for (const {points, color, side} of faces) {
    const [[x0,y0,z0],[x1,y1,z1],[x2,y2,z2]] = points;
    const ax=x0*density, ay=y0*density;
    const bx=x1*density, by=y1*density;
    const cx=x2*density, cy=y2*density;
    const area=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    if (Math.abs(area)<1e-6) continue;
    const xMin=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5));
    const xMax=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)-.5));
    const yMin=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5));
    const yMax=Math.min(height-1,Math.floor(Math.max(ay,by,cy)-.5));
    if(xMin>xMax||yMin>yMax) continue;
    bounds[0]=Math.min(bounds[0],xMin);bounds[1]=Math.min(bounds[1],yMin);
    bounds[2]=Math.max(bounds[2],xMax);bounds[3]=Math.max(bounds[3],yMax);
    const uStep=(cy-ay)/area, vStep=(ay-by)/area;
    const [r,g,b]=color;
    for(let y=yMin;y<=yMax;y++) {
      const dx=xMin+.5-ax, dy=y+.5-ay;
      let u=(dx*(cy-ay)-dy*(cx-ax))/area;
      let v=((bx-ax)*dy-(by-ay)*dx)/area;
      for(let x=xMin;x<=xMax;x++,u+=uStep,v+=vStep) {
        if (u< -1e-8 || v< -1e-8 || u+v>1+1e-8) continue;
        const depth=z0+u*(z1-z0)+v*(z2-z0);
        const i=y*width+x;
        if (depth<=depths[i]) continue;
        depths[i]=depth;
        const j=i*4;
        pixels[j]=r;pixels[j+1]=g;pixels[j+2]=b;pixels[j+3]=255;
        if(sides) sides[i]=side;
      }
    }
  }
  return bounds;
}

// A badly kinked grid can expose an isolated reversed sliver. Only blend small
// islands fully surrounded by the other coating. Leave silhouette flips intact.
export function cleanColorIslands(pixels,sides,queue,width,height,bounds,limit) {
  const [left,top,right,bottom]=bounds;
  for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++) {
    const start=y*width+x,side=sides[start];
    if(side!==1&&side!==2) continue;
    queue[0]=start;sides[start]=side|4;
    let end=1, enclosed=true, r=0,g=0,b=0,count=0;
    for(let current=0;current<end;current++) {
      const i=queue[current], col=i%width;
      if(col===0||col===width-1||i<width||i>=width*(height-1)) enclosed=false;
      for(let k=0;k<4;k++) {
        if((k===0&&col===0)||(k===1&&col===width-1)) continue;
        const j=i+(k===0?-1:k===1?1:k===2?-width:width);
        const label=sides[j]&3;
        if(!label) {enclosed=false;continue;}
        if(label===side) {
          if(sides[j]===side) {sides[j]=side|4;queue[end++]=j;}
        } else if(enclosed&&end<=limit) {
          const p=j*4;
          r+=pixels[p];g+=pixels[p+1];b+=pixels[p+2];count++;
        }
      }
    }
    if(!enclosed||end>limit||!count) continue;
    for(let k=0;k<end;k++) {
      const p=queue[k]*4;
      pixels[p]=r/count;pixels[p+1]=g/count;pixels[p+2]=b/count;
    }
  }
}
