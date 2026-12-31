import {comparePatches} from './coating.js';

// Orthographic opaque triangle rendering. Interpolate camera depth at each
// sample so intersecting projections do not depend on face drawing order.
export function rasterize(faces, width, height, density, pixels, depths, owners) {
  pixels.fill(0);
  depths.fill(-Infinity);
  owners?.fill(-1);
  const bounds=[width,height,-1,-1];
  const lookup=[];
  if(faces[0]?.patch) {
    owners??=new Int32Array(width*height).fill(-1);
    for(const f of faces)lookup[f.i]=f.patch;
  }
  for (const {points, color, i:face, patch} of faces) {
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
        const order=patch&&owners[i]>=0?comparePatches(patch,lookup[owners[i]]):0;
        if(order<0||(!order&&depth<=depths[i]+1e-9))continue;
        depths[i]=depth;
        const j=i*4;
        pixels[j]=r;pixels[j+1]=g;pixels[j+2]=b;pixels[j+3]=255;
        if(owners) owners[i]=face;
      }
    }
  }
  return bounds;
}
