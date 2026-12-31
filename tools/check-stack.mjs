// Optional browser regression. Run with Node 24 from any directory:
//   node tools/check-stack.mjs [path/to/chrome-or-edge]
// Only the generated offline page and a fresh, isolated profile are used.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const roots=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean);
const binary=process.argv[2]||process.env.CHROME_PATH||[
  ...roots.flatMap(root=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
    .map(file=>join(root,file))),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'
].find(path=>existsSync(path));
if(!binary) throw Error('请将 Chrome 或 Edge 的路径作为第一个参数传入，或设置 CHROME_PATH。');

// Independent of the application's clipping and contact code. The extrema
// of the affine depth difference are at contained corners or edge crossings.
// Ignore zero-area contacts, including a shared hinge.
function checkOverlap({tris,pos,ranks}) {
  const area=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const faces=tris.map((tri,i)=>{
    const p=tri.map(j=>pos[j]),x=p.map(v=>v[0]),y=p.map(v=>v[1]);
    return {p,rank:ranks[i],left:Math.min(...x),right:Math.max(...x),top:Math.max(...y),bottom:Math.min(...y)};
  });
  const within=(p,t)=>t.every((v,i)=>area(v,t[(i+1)%3],p)*Math.sign(area(...t))>=-1e-13);
  const depth=(p,[a,b,c])=>(a[2]*area(b,c,p)+b[2]*area(c,a,p)+c[2]*area(a,b,p))/area(a,b,c);
  let minimum=Infinity,crossed=0,overlaps=0;
  for(const a of faces) for(const b of faces) {
    if(a.rank>=b.rank||a.right<=b.left+1e-11||b.right<=a.left+1e-11||
       a.bottom>=b.top-1e-11||b.bottom>=a.top-1e-11) continue;
    if(Math.min(Math.abs(area(...a.p)),Math.abs(area(...b.p)))<1e-13) continue;
    const points=[...a.p.filter(p=>within(p,b.p)),...b.p.filter(p=>within(p,a.p))];
    for(let i=0;i<3;i++) for(let j=0;j<3;j++) {
      const p=a.p[i],q=a.p[(i+1)%3],u=b.p[j],v=b.p[(j+1)%3];
      const ap=area(u,v,p),aq=area(u,v,q);
      if(ap*aq<0&&area(p,q,u)*area(p,q,v)<0) {
        const t=ap/(ap-aq);
        points.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);
      }
    }
    if(points.length<3||!points.some(p=>points.some(q=>Math.abs(area(points[0],p,q))>1e-13))) continue;
    const gap=Math.min(...points.map(p=>depth(p,b.p)-depth(p,a.p)));
    overlaps++;
    minimum=Math.min(minimum,gap);
    if(gap< -1e-7) crossed++;
  }
  return {overlaps,crossed,minimum};
}

// The DevTools endpoint belongs only to the browser just launched below.
async function connect(profile,exited) {
  const portFile=join(profile,'DevToolsActivePort');
  for(let i=0;i<150&&!existsSync(portFile);i++) {
    await Promise.race([delay(100),exited.then(()=>{throw Error('无头浏览器启动失败。');})]);
  }
  const port=Number(readFileSync(portFile,'utf8').split('\n')[0]);
  const response=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(5000)});
  const page=(await response.json()).find(t=>t.type==='page'&&t.url==='about:blank');
  assert(page,'无头浏览器没有空白页。');
  const socket=new WebSocket(page.webSocketDebuggerUrl);
  await once(socket,'open',{signal:AbortSignal.timeout(5000)});
  const pending=new Map(),errors=[];
  let seq=0;
  socket.addEventListener('message',event=>{
    const msg=JSON.parse(event.data);
    if(msg.method==='Runtime.exceptionThrown') {
      const info=msg.params.exceptionDetails;
      errors.push(info.exception?.description||info.text);
    }
    const request=pending.get(msg.id);
    if(!request) return;
    pending.delete(msg.id);
    clearTimeout(request.timer);
    if(msg.error) request.reject(Error(msg.error.message));
    else request.resolve(msg.result);
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>{ pending.delete(id);reject(Error(method+' 超时')); },12000);
    pending.set(id,{resolve,reject,timer});
    socket.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  };
  const wait=async expression=>{
    for(let i=0;i<100;i++) {
      if(errors.length) throw Error(errors.join('\n'));
      if(await evaluate(expression)) return;
      await delay(65);
    }
    throw Error('等待页面超时 '+expression+' '+await evaluate("document.querySelector('#status')?.textContent"));
  };
  return {socket,send,evaluate,wait,errors};
}

const common=[
  {mode:'press',dy:39},
  {mode:'grab',dy:48,shift:true},
  {mode:'grab',dy:48,shift:true,back:true},
  {mode:'grab',dy:-48,shift:true,inner:true},
  {mode:'twist',dx:31},
  {mode:'press',dy:87,steps:5}
];
const doubleOnly=[
  {mode:'press',dy:39,back:true},
  {mode:'grab',dy:-48,shift:true},
  {mode:'lift',dy:-48,inner:true},
  {mode:'sharp',dx:80},
  {mode:'sharp',dy:45,shift:true},
  {mode:'sharp',dy:-45,shift:true,inner:true},
  {mode:'grab',dy:60,shift:true,steps:2,plasticity:20},
  {mode:'grab',dx:39,dy:-5}
];

async function exercise({send,evaluate,wait,errors},html) {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate',{url:pathToFileURL(html).href});
  await wait("document.querySelector('#versions')?.value && !document.querySelector('#save-project')?.disabled");
  const frame=()=>evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
  const saved="localStorage.getItem('tree-zhesi-er/v1/savedAt')";
  const sheet=()=>evaluate("JSON.parse(localStorage.getItem('tree-zhesi-er/v1')).sheet");
  const click=id=>evaluate("document.getElementById('"+id+"').click()");
  const nextSave=async last=>wait(saved+' && '+saved+'!=='+JSON.stringify(last));
  const results=[],failures=[];
  for(const count of [2,4]) for(const test of count===2?[...common,...doubleOnly]:common) {
    const {mode,dx=0,dy=0,shift,back,inner,steps=1,plasticity=100}=test;
    const name=[count,mode,back?'back':'front',inner?'inner':'outer',dx,dy,plasticity].join('/');
    const previous=await evaluate(saved);
    await evaluate(`
      document.querySelector('#start').value='stack';
      document.querySelector('#new-sheet').click();
      document.querySelector('#plasticity').value=${plasticity};
      document.querySelector('#plasticity').dispatchEvent(new Event('input'));
      document.querySelector('#plasticity').dispatchEvent(new Event('change'));
      document.querySelector('#plan-view').click();
    `);
    await frame();
    if(count===4) {
      await evaluate("document.querySelector('#presets').value='x2';document.querySelector('#presets').dispatchEvent(new Event('change'))");
      await click('crease-apply');
    }
    await click(back?'back-view':'plan-view');
    await evaluate(`document.querySelector('#layer').value=${inner?count-1:0};document.querySelector('[data-mode=${mode}]').click()`);
    await nextSave(previous);
    await wait("new Set(JSON.parse(localStorage.getItem('tree-zhesi-er/v1')).sheet.ranks).size==="+count);
    await frame();
    const before=await sheet(),start=await evaluate(saved);
    // In plan view the centre is the middle of the folded bounding box.
    // For a sharp tip grab one pixel inside its right edge.
    const box=await evaluate("document.querySelector('#model').getBoundingClientRect().toJSON()");
    const edge=mode==='sharp'?.5*.67*1.16*Math.min(box.width,box.height)-1:0;
    const x=Math.round(box.x+box.width*.51+edge),y=Math.round(box.y+box.height*.51);
    const mouse=(type,t)=>send('Input.dispatchMouseEvent',{
      type,x:x+dx*t,y:y+dy*t,button:'left',buttons:type==='mouseReleased'?0:1,
      modifiers:shift?8:0,clickCount:type==='mouseMoved'?0:1
    });
    await mouse('mousePressed',0);
    for(let step=1;step<=steps;step++) {
      await mouse('mouseMoved',step/steps);
      await frame();
    }
    await mouse('mouseReleased',1);
    await nextSave(start);
    const after=await sheet();
    const {overlaps,crossed,minimum}=checkOverlap(after);
    // These 21 x 21 material grid indices are stable through tip refinement.
    const upper=count===4?110:15*21+(mode==='sharp'?20:10);
    const lower=count===4?120:5*21+(mode==='sharp'?20:10);
    const top=after.pos[upper],bottom=after.pos[lower];
    const check=(ok,message)=>{if(!ok) failures.push(name+' '+message);};
    check(overlaps>0&&Number.isFinite(minimum)&&crossed===0,'层序错误，最小间隙 '+minimum);
    if(back||inner) check(bottom[2]>.005&&top[2]>.005,'下层未带动上层');
    else if(mode==='press'||(shift&&dy>0)) check(top[2]<-.005&&bottom[2]<-.005,'上层未带动下层');
    else if(dx&&mode!=='twist') check(top[0]-before.pos[upper][0]>.05,'纸边或抓点未移动');
    else check(top[2]>.005,'选中的纸未抬起');
    await click('undo');
    check(isDeepStrictEqual(await sheet(),before),'撤销后网格不同');
    await click('redo');
    check(isDeepStrictEqual(await sheet(),after),'重做后网格不同');
    results.push({name,overlaps,crossed,minimum:minimum.toExponential(2),topZ:top[2].toFixed(5),bottomZ:bottom[2].toFixed(5)});
  }
  console.table(results);
  assert.equal(errors.length,0,errors.join('\n'));
  assert.equal(failures.length,0,failures.join('\n'));
  console.log(results.length+' 项通过，已核对网格位移、层序、撤销和重做。');

  // Open an old project containing a buried vertex. Inspecting must be
  // read-only, and repair must work independently of the colour preview.
  const status="document.querySelector('#status').textContent";
  const last=await evaluate(saved);
  await evaluate(`{
    const old=JSON.parse(localStorage.getItem('tree-zhesi-er/v1'));
    old.sheet.pos[110][2]=-.5;
    old.name='旧版穿层样本';
    const input=document.querySelector('#file'), data=new DataTransfer();
    data.items.add(new File([JSON.stringify(old)],'test.zhesi'));
    input.files=data.files;
    input.dispatchEvent(new Event('change'));
  }`);
  await wait(status+".includes('已载入工程')");
  await nextSave(last);
  const damaged=await sheet();
  assert(checkOverlap(damaged).crossed>0);
  await click('stabilize');
  await evaluate("document.querySelector('[data-mode=inspect]').click()");
  await click('stack-check');
  assert(await evaluate("!document.querySelector('#stack-repair').hidden"));
  assert.deepEqual(await sheet(),damaged);
  const checked=await evaluate(saved);
  await click('stack-repair');
  await nextSave(checked);
  const fixed=await sheet();
  assert.equal(checkOverlap(fixed).crossed,0);
  assert.deepEqual(fixed.pos.map(p=>p.slice(0,2)),damaged.pos.map(p=>p.slice(0,2)));
  await click('stack-check');
  assert(await evaluate("document.querySelector('#stack-repair').hidden"));
  await click('undo');
  assert.deepEqual(await sheet(),damaged);
  await click('redo');
  assert.deepEqual(await sheet(),fixed);
  console.log('旧工程检查、修复与撤销重做通过。');

  // Run the actual bundled solver worker on a cyclic first solution.
  await evaluate("document.querySelector('#start').value='blank'");
  await click('new-sheet');
  for(const key of ['x2','fall','x2','x2']) {
    await evaluate("document.querySelector('#presets').value='"+key+"';document.querySelector('#presets').dispatchEvent(new Event('change'))");
    await click('crease-apply');
  }
  await click('solve');
  await wait("!document.querySelector('#save-project').disabled");
  assert.match(await evaluate(status),/最厚处 10 层/);
  assert.equal(errors.length,0,errors.join('\n'));
  console.log('离线求解器已找到十层静态解。');
}

const root=realpathSync(tmpdir());
const work=mkdtempSync(join(root,'zhesi-stack-'));
const html=join(work,'offline.html'),profile=join(work,'profile');
let chrome,exited,client;
try {
  execFileSync(process.execPath,[fileURLToPath(new URL('./offline.mjs',import.meta.url)),html],{windowsHide:true});
  chrome=spawn(binary,[
    '--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-sync','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    '--remote-debugging-port=0','--user-data-dir='+profile,'--disable-gpu','--window-size=1480,1024','about:blank'
  ],{stdio:'ignore',windowsHide:true});
  exited=once(chrome,'close');
  client=await connect(profile,exited);
  await exercise(client,html);
} finally {
  if(client) {
    client.socket.send(JSON.stringify({id:0,method:'Browser.close'}));
    client.socket.close();
  }
  if(chrome?.pid) {
    const closed=await Promise.race([exited.then(()=>true),delay(2500,false,{ref:false})]);
    if(!closed) { chrome.kill();await exited; }
  }
  const target=realpathSync(work);
  assert(target===work&&dirname(target)===root&&/^zhesi-stack-[a-zA-Z0-9]{6}$/.test(basename(target)));
  rmSync(target,{recursive:true,maxRetries:6,retryDelay:120});
}
