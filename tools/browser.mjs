// Shared Chrome/Edge driver. The default build and profile are local.
// --published explicitly targets the public site, still in a fresh profile.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';

const roots=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean);
const binary=process.argv.slice(2).find(arg=>!arg.startsWith('--'))||process.env.CHROME_PATH||[
  ...roots.flatMap(root=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
    .map(file=>join(root,file))),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'
].find(path=>existsSync(path));
if(!binary) throw Error('请将 Chrome 或 Edge 的路径作为第一个参数传入，或设置 CHROME_PATH。');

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

// Read a known comparison revision without changing the working tree.
function checkout(work,revision) {
  const cwd=fileURLToPath(new URL('../',import.meta.url));
  const git=(...args)=>execFileSync('git',args,{cwd,windowsHide:true});
  const names=git('ls-tree','-r','--name-only',revision).toString().trim().split('\n');
  for(const name of names) {
    if(!/^(?:[\w-]+\.(?:js|html|css)|tools\/offline\.mjs|vendor\/[\w-]+\/(?:[\w-]+\.js|LICENSE))$/.test(name)) continue;
    const file=join(work,name);
    mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file,git('show',revision+':'+name));
  }
  return join(work,'tools','offline.mjs');
}

export async function withBrowser(exercise,revision) {
  const published=process.argv.includes('--published');
  if(published&&revision) throw Error('不能同时选择线上版与旧版。');
  const site=new URL('https://szzcaxdk.github.io/tree-zhesi-er/');
  if(published) {
    const cwd=fileURLToPath(new URL('../',import.meta.url));
    const commit=execFileSync('git',['rev-parse','HEAD'],{cwd,windowsHide:true,encoding:'utf8'}).trim();
    site.searchParams.set('build',commit);
  }
  const root=realpathSync(tmpdir());
  const work=mkdtempSync(join(root,'zhesi-stack-'));
  const html=join(work,'offline.html'),profile=join(work,'profile');
  let chrome,exited,client;
  try {
    if(!published) {
      const offline=revision?checkout(work,revision):fileURLToPath(new URL('./offline.mjs',import.meta.url));
      execFileSync(process.execPath,[offline,html],{windowsHide:true});
    }
    chrome=spawn(binary,[
      '--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking',
      '--disable-sync','--disable-component-update',
      ...(published?[]:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']),
      '--remote-debugging-port=0','--user-data-dir='+profile,'--disable-gpu','--window-size=1480,1024','about:blank'
    ],{stdio:'ignore',windowsHide:true});
    exited=once(chrome,'close');
    client=await connect(profile,exited);
    const {send,evaluate,wait}=client;
    await send('Runtime.enable');
    await send('Page.enable');
    if(published) console.log('正在检查 '+site.href);
    const navigation=await send('Page.navigate',{url:published?site.href:pathToFileURL(html).href});
    assert(!navigation.errorText,navigation.errorText);
    await wait("document.querySelector('#versions')?.value && !document.querySelector('#save-project')?.disabled");
    const frame=()=>evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
    const saved="localStorage.getItem('tree-zhesi-er/v1/savedAt')";
    const sheet=()=>evaluate("JSON.parse(localStorage.getItem('tree-zhesi-er/v1')).sheet");
    const click=id=>evaluate("document.getElementById('"+id+"').click()");
    const nextSave=async last=>wait(saved+' && '+saved+'!=='+JSON.stringify(last));
    await exercise({...client,frame,saved,sheet,click,nextSave,work});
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
}
