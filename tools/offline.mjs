// Pack only the application's static dependency graph. No project data,
// storage contents, or external requests are needed to open this HTML file.
import {readFileSync,writeFileSync} from 'node:fs';
import {posix} from 'node:path';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const files={};
const imports=/(\bfrom\s*['"])(\.[^'"]+\.js)(['"])/g;
const worker=/new URL\('(\.\/interop-worker\.js)(?:\?v=\d+)?',import\.meta\.url\)/g;
function include(name) {
  if(Object.hasOwn(files,name))return;
  const source=read(name);
  function ref(path) {
    const dependency=posix.join(posix.dirname(name),path);
    include(dependency);
    return '__module_'+dependency+'__';
  }
  // Dependency order lets the page assign blob URLs to ES modules and to
  // the solver's module worker before any importer is evaluated.
  files[name]=source.replace(imports,(_,a,path,b)=>a+ref(path)+b)
                    .replace(worker,(_,path)=>JSON.stringify(ref(path)));
}
include('app.js');
// A file:// module worker cannot import sibling blob URLs on some browsers.
// Flat-Folder exports one named object per dependency. Inline these for the
// worker only, in dependency order, keeping its 12 second timeout intact.
const workerModules=Object.keys(files).filter(name=>name.startsWith('vendor/flat-folder/')||name==='interop-worker.js');
const workerSource=workerModules.map(name=>{
  const source=files[name].replace(/^import .*;$/gm,'');
  if(name==='interop-worker.js') return source.replace(/^export /m,'');
  const [,id]=source.match(/^export (?:const|class) (\w+)/m);
  return 'const '+id+'=(()=>{\n'+source.replace(/^export /m,'')+'\nreturn '+id+';\n})();';
}).join('\n');
for(const path of workerModules) if(path!=='interop-worker.js') delete files[path];
files['interop-worker.js']=workerSource;
// In a file:// context the top-level blob has an opaque origin. Use a
// self-contained classic worker so module CORS checks are not required.
files['interop.js']=files['interop.js'].replace(",{type:'module'}", "");
const licenses=['flat-folder','earcut'].map(name=>read('vendor/'+name+'/LICENSE')).join('\n');
const bootstrap=[
  '<script type="module">',
  'const sources='+JSON.stringify(files).replaceAll('<','\\u003c')+';',
  'const urls=new Map();',
  'for(const [name,source] of Object.entries(sources)){',
  '  const code=source.replace(/__module_([\\w.\\/-]+)__/g,(_,key)=>urls.get(key));',
  '  urls.set(name,URL.createObjectURL(new Blob([code],{type:"text/javascript"})));',
  '}',
  'await import(urls.get("app.js"));',
  '</script>'
].join('\n');
const html=read('index.html').replace(/<link rel="stylesheet" href="\.\/([^"?]+)(?:\?v=\d+)?">/g,(_,href)=>'<style>\n'+read(href)+'\n</style>')
  .replace('<a class="brand" href="./"','<a class="brand" href="#"')
  .replace(/<script type="importmap">[\s\S]*?<\/script>/,'')
  .replace(/<script type="module" src="\.\/app\.js(?:\?v=\d+)?"><\/script>/,()=>'<!--\n'+licenses+'\n-->\n'+bootstrap);
if(!html.includes(bootstrap)) throw new Error('未找到工作台入口，取消生成离线文件。');
const target=process.argv[2]||'tree-zhesi-offline.html';
writeFileSync(target,html);
console.log(target,Object.keys(files).length+' modules, '+Buffer.byteLength(html)+' bytes');
