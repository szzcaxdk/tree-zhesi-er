// Optional browser regression for non-flat folds:
//   node tools/check-motion.mjs [path/to/chrome-or-edge] [--raw] [--baseline | --published]
// --raw disables the colour override. --baseline runs the same raw checks
// on the original code at 2cb44e1 in an isolated directory.
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {withBrowser} from './browser.mjs';

const baseline=process.argv.includes('--baseline');
const raw=baseline||process.argv.includes('--raw');
const sub=(p,q)=>p.map((v,k)=>v-q[k]);
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
const normalize=v=>v.map(x=>x/(Math.hypot(...v)||1));
const eps=1e-8;

// Independent 3-D check. Slice each triangle by the other's plane and
// compare the two resulting intervals along the line of intersection.
// A mere touch, coplanar contact or shared hinge is not a penetration.
function intersections({pos,tris}) {
  const faces=tris.map(tri=>{
    const points=tri.map(i=>pos[i]),[a,b,c]=points;
    return {points,normal:normalize(cross(sub(b,a),sub(c,a))),
      lo:a.map((v,k)=>Math.min(v,b[k],c[k])),hi:a.map((v,k)=>Math.max(v,b[k],c[k]))};
  }).sort((a,b)=>a.lo[0]-b.lo[0]);
  function section(a,b,axis) {
    const h=a.points.map(p=>dot(sub(p,b.points[0]),b.normal));
    if(Math.min(...h)>=-eps||Math.max(...h)<=eps) return;
    const ends=[];
    for(let i=0;i<3;i++) {
      const j=(i+1)%3;
      if(h[i]===0) ends.push(dot(axis,a.points[i]));
      if(h[i]*h[j]<0) {
        const u=dot(axis,a.points[i]),v=dot(axis,a.points[j]);
        ends.push(u+(v-u)*h[i]/(h[i]-h[j]));
      }
    }
    return [Math.min(...ends),Math.max(...ends)];
  }
  let count=0;
  for(let i=0;i<faces.length;i++) for(let j=i+1;j<faces.length;j++) {
    const a=faces[i],b=faces[j];
    if(a.hi[0]<b.lo[0]-eps) break;
    if(a.hi[1]<b.lo[1]-eps||a.lo[1]>b.hi[1]+eps||a.hi[2]<b.lo[2]-eps||a.lo[2]>b.hi[2]+eps) continue;
    const axis=normalize(cross(a.normal,b.normal));
    const p=section(a,b,axis),q=p&&section(b,a,axis);
    if(q&&Math.min(p[1],q[1])-Math.max(p[0],q[0])>eps) count++;
  }
  return count;
}

const tests=[
  ['base','grab',.24],['base','press',.27],['base','sharp',.2],['base','grab',-.14],
  [135,'grab',.30],[160,'grab',.22],[-160,'grab',.22],[160,'press',.28],
  [-160,'sharp',.22],[160,'grab',-.14],[160,'grab',.23,30]
];

await withBrowser(async ({send,evaluate,wait,frame,saved,sheet,click,nextSave,errors,work})=>{
  const results=[],failures=[];
  assert(await evaluate("document.querySelector('#stabilize').checked"));
  if(raw) await click('stabilize');
  for(const [angle,mode,travel,plasticity=100] of tests) {
    const name=[angle,mode,travel,plasticity].join('/');
    const check=(ok,message)=>{if(!ok) failures.push(name+' '+message);};
    const last=await evaluate(saved);
    await evaluate(`
      document.querySelector('#start').value='${angle==='base'?'base':'blank'}';
      document.querySelector('#new-sheet').click();
      document.querySelector('#plasticity').value=${plasticity};
      document.querySelector('#plasticity').dispatchEvent(new Event('input'));
      document.querySelector('#plasticity').dispatchEvent(new Event('change'));
    `);
    if(angle!=='base') {
      await frame();
      await evaluate(`
        document.querySelector('#presets').value='y2';
        document.querySelector('#presets').dispatchEvent(new Event('change'));
        document.querySelector('#crease-side').click();
        document.querySelector('#crease-angle').value=${angle};
        document.querySelector('#crease-angle').dispatchEvent(new Event('input'));
        document.querySelector('#crease-apply').click();
      `);
    }
    const side=angle<0?-1:1;
    await click(side<0?'back-view':'plan-view');
    await evaluate(`document.querySelector('[data-mode=${mode}]').click()`);
    await nextSave(last);
    await frame();
    const before=await sheet(),stamp=await evaluate(saved);
    const vertex=15*21+(mode==='sharp'?20:10),origin=before.pos[vertex];
    const height=.25*Math.sin(angle==='base'?2.86:angle*Math.PI/180);
    assert(Math.abs(height-origin[2])<1e-8,'未得到指定折角 '+name);
    assert.equal(intersections(before),0,'起始纸样已有穿插');
    const box=await evaluate("document.querySelector('#model').getBoundingClientRect().toJSON()");
    const scale=.67*1.16*Math.min(box.width,box.height);
    const x=box.x+box.width*.51+side*(scale*origin[0]-(mode==='sharp'?1:0));
    const y=box.y+box.height*.51-scale*(origin[1]+.25);
    const mouse=(type,dy)=>send('Input.dispatchMouseEvent',{
      type,x,y:y+scale*dy,button:'left',buttons:type==='mouseReleased'?0:1,
      modifiers:mode==='press'?0:8,clickCount:type==='mouseMoved'?0:1
    });
    const downloadPath=join(work,'preview-'+results.length);
    mkdirSync(downloadPath);
    await send('Page.setDownloadBehavior',{behavior:'allow',downloadPath});
    await mouse('mousePressed',0);
    await mouse('mouseMoved',travel);
    await frame();
    // Capture the actual .zhesi preview before the pointer is released.
    await click('save-project');
    const file=join(downloadPath,'tree-zhesi.zhesi');
    for(let i=0;i<100&&!existsSync(file);i++) await delay(25);
    const preview=JSON.parse(readFileSync(file,'utf8')).sheet;
    await mouse('mouseReleased',travel);
    await nextSave(stamp);
    const after=await sheet();
    const displacement=(origin[2]-after.pos[vertex][2])*side;
    const during=intersections(preview),released=intersections(after);
    if(travel>0) check(displacement>.5*Math.abs(height),'抓点未有效移动');
    else check(Math.abs(displacement-travel)<.002,'向外拉开受到不合理阻挡');
    if(plasticity===100) check(isDeepStrictEqual(preview.pos,after.pos),'满塑性下松手改变了几何');
    if(!baseline||travel<0) check(during===0&&released===0,'出现穿插');
    await click('undo');
    check(isDeepStrictEqual(await sheet(),before),'撤销后网格不同');
    await click('redo');
    check(isDeepStrictEqual(await sheet(),after),'重做后网格不同');
    results.push({name,during,released,displacement:displacement.toFixed(5)});
  }
  console.table(results);
  const failed=results.filter(r=>r.during||r.released).length;
  console.log((baseline?'2cb44e1':'当前版本')+(raw?' 关闭防穿色':' 开启防穿色')+'，共 '+results.length+' 个手势，检测到穿插 '+failed+' 个。');
  if(baseline) assert(failed>0,'未复现旧版穿插');
  assert.equal(errors.length,0,errors.join('\n'));
  assert.equal(failures.length,0,failures.join('\n'));
},baseline?'2cb44e1':undefined);
