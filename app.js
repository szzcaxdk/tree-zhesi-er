import {Sheet, makeSheet, add, sub, dot, scale, rotate, mix, length, clamp, unit} from './engine.js';
import {importPattern, exportPattern, ink} from './interop.js';
import {rasterize, cleanColorIslands} from './raster.js';
import {prepareCrease} from './crease.js';

const $ = id => document.getElementById(id);
const model = $('model'), trace = $('trace'), status = $('status');
const storageKey = 'tree-zhesi-er/v1';
const cameraHome = {yaw:-.32, pitch:.49, zoom:1};
const camera = {...cameraHome};
const paperLayer = document.createElement('canvas');
const paperContext = paperLayer.getContext('2d');
let paperPixels, paperDepths, paperSides, paperQueue;
const hints = {
  grab:'捏住纸边或纸角向外拖可拉尖。Shift 抬高或下压，右键旋转。',
  pin:'点击固定一点。再点该点可解除。固定点在揉纸时保持原位。',
  pinch:'先点击第一个捏点，再从第二个点向第一个点拖动。轻点第二点可自动收拢。',
  press:'点击纸面后拖动，可把局部向下压。固定周围的点可以让压折更集中。',
  lift:'用下方「拾取层」选择纸层，再向上拖起选中的位置。',
  tuck:'先选要塞入的边或角，再点击另一张纸层下的目标。先挑开目标区域可留出空间。',
  twist:'抓住要扭转的部位并横向拖动。固定其他部位可集中扭转。',
  orbit:'拖动旋转视角。滚轮缩放。切回抓拉继续揉纸。',
  sharp:'靠近纸边会吸附。拖动拉出尖形，左侧可调宽窄。Shift 抬高或下压。',
  crease:'在纸面点两下，沿连线压出贯穿纸面的直棱。'
};
const names = {sample:'翻色示例',ridge:'锐棱示例',blank:'空白方纸',base:'对折基本形',soft:'揉软方纸'};
let sheet = makeSheet('sample'), name = names.sample, models = [], version = '';
let mode = 'grab', traceType = 'M', gesture, traceGesture, firstPick, hoveredLine, hoverEdge;
let creaseDraft;
let view, drawing, traceView;
let undoStack = [], redoStack = [], saveTimer, frame, dragFrame, traceDirty;
let loading = false;
let colors = {front:'#694cbb',back:'#ffbd85'};
let softness = .7, stretch = .05, tipWidth = .07, plasticity = 1;
const isPull = mode => mode === 'grab' || mode === 'sharp';

function state() { return {format:'tree-zhesi-er',version:1,name,sheet:sheet.data(),models:structuredClone(models),selected:version,colors:{...colors},softness,stretch,tipWidth,plasticity}; }

function validate(data) {
  const point=(p,size)=>Array.isArray(p)&&p.length===size&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<100);
  const validColors = value => ['front','back'].every(side=>/^#[a-f0-9]{6}$/i.test(value?.[side] || ''));
  const mesh = s => s?.uv?.length > 2 && s.uv.length < 5000 && s.pos?.length === s.uv.length &&
    s.uv.every(p=>point(p,2)) && s.pos.every(p=>point(p,3)) && s.tris?.length > 0 &&
    s.tris.every(t=>Array.isArray(t)&&t.length===3&&t.every(i=>Number.isInteger(i)&&i>=0&&i<s.uv.length)) &&
    (s.pins||[]).every(([i,p])=>Number.isInteger(i)&&i>=0&&i<s.uv.length&&point(p,3)) &&
    (s.memory||[]).every(([i,a,b])=>Number.isInteger(i)&&i>=0&&Number.isFinite(a)&&Number.isFinite(b)) &&
    (s.ridges||[]).every(i=>Number.isInteger(i)&&i>=0&&i<s.tris.length*3) &&
    (s.shape||[]).every(([i,a,b])=>Number.isInteger(i)&&i>=0&&Number.isFinite(a)&&a>0&&
      (b===null||(Number.isFinite(b)&&b>=0)));
  if (data?.format !== 'tree-zhesi-er' || data.version!==1 || !mesh(data.sheet) ||
    !Array.isArray(data.models) || data.models.length>30 || typeof data.name!=='string' ||
    !validColors(data.colors) ||
    !Number.isFinite(data.softness) || !data.models.every(v=>typeof v.id==='string'&&typeof v.name==='string'&&mesh(v.sheet)&&
      (!v.colors||validColors(v.colors))&&(v.softness===undefined||Number.isFinite(v.softness))&&
      v.lines?.every(l=>['M','V','U','F'].includes(l.type)&&point(l.a,2)&&point(l.b,2))&&
      v.candidates?.every(l=>point(l.a,2)&&point(l.b,2)&&Number.isFinite(l.angle)))) {
    throw new Error('无法读取此工程。请选择本工具生成的 .zhesi 文件。');
  }
}

function restore(data) {
  sheet = new Sheet(data.sheet);
  name=data.name;
  models=structuredClone(data.models);
  version=models.some(v=>v.id===data.selected)?data.selected:models.at(-1)?.id || '';
  colors={...data.colors}; softness=clamp(data.softness,.05,.98);
  stretch=Number.isFinite(data.stretch)?clamp(data.stretch,0,.12):.05;
  tipWidth=Number.isFinite(data.tipWidth)?clamp(data.tipWidth,.04,.20):.07;
  plasticity=Number.isFinite(data.plasticity)?clamp(data.plasticity,0,1):1;
  firstPick=undefined; hoverEdge=undefined; gesture=undefined; traceGesture=undefined; creaseDraft=undefined;
  updateControls();
  render();
}

function persist() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(storageKey,JSON.stringify(state())); }
  catch { status.textContent='浏览器存储空间已满。请下载工程保留当前进度。'; }
}
function change(before, message) {
  undoStack.push(before);
  if (undoStack.length>20) undoStack.shift();
  redoStack=[];
  updateControls();
  render();
  if (message) status.textContent=message;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(persist,250);
}
function history(source,destination) {
  if (!source.length || gesture || loading) return;
  destination.push(state());
  restore(source.pop());
  persist();
}
function chosen() { return models.find(item=>item.id===version); }

function snapshot(lines=[]) {
  const index=models.length+1;
  if (models.length>=30) { status.textContent='工程最多保存 30 个副本。请先下载工程。'; return; }
  const item={id:Date.now().toString(36)+Math.random().toString(36).slice(2,7),name:'副本 '+index,
    sheet:sheet.data(),colors:{...colors},softness,stretch,plasticity,candidates:sheet.candidates(),lines:structuredClone(lines)};
  models.push(item);
  version=item.id;
  return item;
}

function updateControls() {
  $('undo').disabled=!undoStack.length;
  $('redo').disabled=!redoStack.length;
  $('clear-pins').disabled=!sheet.pins.size;
  $('front').value=colors.front;
  $('back').value=colors.back;
  $('softness').value=Math.round(softness*100);
  $('soft-value').value=Math.round(softness*100)+'%';
  $('stretch').value=Math.round(stretch*100);
  $('stretch-value').value=Math.round(stretch*100)+'%';
  $('tip-width').value=Math.round(tipWidth*100);
  $('tip-width-value').value=Math.round(tipWidth*100)+'%';
  $('plasticity').value=Math.round(plasticity*100);
  $('plasticity-value').value=Math.round(plasticity*100)+'%';
  $('model-label').textContent=name;
  $('trace-count').textContent=(chosen()?.lines.length || 0)+' 条描线';
  $('restore-model').disabled=!chosen();
  $('trace-empty').hidden=Boolean(chosen());
  $('versions').replaceChildren(...(models.length?models.map(v=>new Option(v.name,v.id)):[new Option('尚无副本','')]));
  $('versions').value=version;
  updateCreaseControls();
}

function setup(canvas) {
  const {width,height}=canvas.getBoundingClientRect();
  const density=Math.min(2,Math.max(canvas===model?1.5:1,window.devicePixelRatio||1));
  const w=Math.max(1,Math.round(width*density)),h=Math.max(1,Math.round(height*density));
  if(canvas.width!==w || canvas.height!==h) { canvas.width=w;canvas.height=h; }
  const ctx=canvas.getContext('2d');
  ctx.setTransform(density,0,0,density,0,0);
  ctx.clearRect(0,0,width,height);
  return {ctx,width,height,density};
}

function paintModel() {
  const {ctx,width,height,density}=setup(model);
  const cy=Math.cos(camera.yaw),sy=Math.sin(camera.yaw),cp=Math.cos(camera.pitch),sp=Math.sin(camera.pitch);
  const right=[cy,sy,0], up=[-sy*cp,cy*cp,sp], forward=[sy*sp,-cy*sp,cp];
  const size=Math.min(width,height)*.67*camera.zoom;
  const mid=[width*.51,height*.51];
  const project=p=>[mid[0]+dot(right,p)*size,mid[1]-dot(up,p)*size,dot(forward,p)];
  view={project,right,up,forward,size};
  const surface=creaseDraft?.preview || sheet;
  const pts=surface.pos.map(project);
  const normals=surface.normals();
  const rgb = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const front=rgb(colors.front), back=rgb(colors.back);
  drawing=surface.tris.map((triangle,i)=>{
    const n=normals[i];
    const facing=dot(n,forward)>=0;
    const light=dot(facing?n:scale(n,-1),[-.40,.17,.86]);
    const tone=.83+light*.19;
    const color=(facing?front:back).map(c=>Math.round(clamp(c*tone+9,0,255)));
    return {triangle,i,points:triangle.map(j=>pts[j]),color,side:facing?1:2};
  });
  if (!paperPixels || paperLayer.width!==model.width || paperLayer.height!==model.height) {
    paperLayer.width=model.width;
    paperLayer.height=model.height;
    paperPixels=paperContext.createImageData(model.width,model.height);
    paperDepths=new Float64Array(model.width*model.height);
    paperSides=new Uint8Array(model.width*model.height);
    paperQueue=new Int32Array(model.width*model.height);
  }
  const bounds=rasterize(drawing,model.width,model.height,density,paperPixels.data,paperDepths,paperSides);
  if(colors.front!==colors.back) cleanColorIslands(paperPixels.data,paperSides,paperQueue,model.width,model.height,
    bounds,Math.min(2500,Math.round((size*density)**2*.004)));
  paperContext.putImageData(paperPixels,0,0);
  ctx.save();
  ctx.shadowColor='#36204b45';ctx.shadowBlur=17;ctx.shadowOffsetY=13;ctx.shadowOffsetX=7;
  ctx.drawImage(paperLayer,0,0,model.width/density,model.height/density);
  ctx.restore();
  for(const edge of surface.edges) {
    if(!edge.ridge) continue;
    const a=pts[edge.a],b=pts[edge.b];
    const parts=Math.max(1,Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/5));
    for(let j=0;j<parts;j++) {
      const [x,y,z]=mix(a,b,(j+.5)/parts);
      const px=Math.floor(x*density),py=Math.floor(y*density);
      if(px<0||py<0||px>=model.width||py>=model.height) continue;
      if(z<paperDepths[py*model.width+px]-.008) continue;
      drawLine(ctx,mix(a,b,j/parts).slice(0,2),mix(a,b,(j+1)/parts).slice(0,2),
        '#312443',creaseDraft?.preview?1.6:.9,[],creaseDraft?.preview ? .72 : .42);
    }
  }
  if (gesture && isPull(gesture.mode) && gesture.moved) {
    const from=project(gesture.original[gesture.center]).slice(0,2);
    const to=pts[gesture.center].slice(0,2);
    drawLine(ctx,from,to,'#533b78',1.4,[3,4],.8);
    marker(ctx,to,'#fff6ff','#5a369d');
  }
  if (mode==='sharp' && !gesture && hoverEdge!==undefined && pts[hoverEdge]) {
    marker(ctx,pts[hoverEdge],'#ffddaa','#6e4087');
  }
  for (const i of sheet.pins.keys()) marker(ctx,pts[i],'#fff6ff','#5a369d');
  if (firstPick !== undefined && pts[firstPick]) marker(ctx,pts[firstPick],'#ffdfb4','#723f44');
  if (creaseDraft?.first!==undefined && pts[creaseDraft.first]) marker(ctx,pts[creaseDraft.first],'#ffdfb4','#723f44');
}

function marker(ctx,[x,y],fill,edge) {
  ctx.beginPath();ctx.arc(x,y,5,0,2*Math.PI);ctx.fillStyle=fill;ctx.fill();
  ctx.lineWidth=1.5;ctx.strokeStyle=edge;ctx.stroke();
}

function paintTrace() {
  const {ctx,width,height}=setup(trace);
  const size=Math.min(width,height)*.79;
  const x=(width-size)/2, y=(height-size)/2;
  const at=([u,v])=>[x+u*size,y+(1-v)*size];
  traceView={size,x,y,at};
  ctx.save();
  ctx.fillStyle='#fffdf7';ctx.shadowColor='#432f2630';ctx.shadowBlur=10;ctx.shadowOffsetY=4;
  ctx.fillRect(x,y,size,size);ctx.restore();
  if (['grid','both'].includes($('snap').value)) {
    const grid=+$('grid').value;
    for(let i=1;i<grid;i++) {
      const k=i/grid;
      drawLine(ctx,at([k,0]),at([k,1]),'#e5dfe7',.7);
      drawLine(ctx,at([0,k]),at([1,k]),'#e5dfe7',.7);
    }
  }
  const doc=chosen();
  if (doc && $('show-candidates').checked) for (const item of doc.candidates) {
    drawLine(ctx,at(item.a),at(item.b),'#897895',.75+Math.abs(item.angle)*.27,
      [],Math.min(.77,.14+Math.abs(item.angle)*.32));
  }
  if (doc) doc.lines.forEach((line,i)=>paintInk(ctx,at,line,(traceType==='erase'&&i===hoveredLine)?3.4:1.6));
  if(creaseDraft?.prepared) {
    const [a,b]=creaseDraft.prepared.line;
    drawLine(ctx,at(a),at(b),'#6242aa',1.4,[5,4],.85);
  }
  if(traceGesture && traceGesture.b) paintInk(ctx,at,{...traceGesture,type:traceType},1.7,.75);
  ctx.strokeStyle='#6d566f';ctx.lineWidth=1.15;ctx.strokeRect(x,y,size,size);
  for (const u of [0,1]) for (const v of [0,1]) {
    const [a,b]=at([u,v]);ctx.fillStyle='#806a8c';ctx.fillRect(a-2,b-2,4,4);
  }
}

function drawLine(ctx,a,b,color,width,dash=[],alpha=1) {
  ctx.save();ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.strokeStyle=color;
  ctx.lineWidth=width;ctx.lineCap='round';ctx.setLineDash(dash);ctx.globalAlpha=alpha;
  ctx.stroke();ctx.restore();
}
function paintInk(ctx,at,{a,b,type},width,alpha=1) {
  drawLine(ctx,at(a),at(b),ink[type]||ink.U,width,type==='V'?[6,4]:type==='U'?[2,4]:[],alpha);
}
function render() {
  traceDirty=true;
  renderModel();
}
function renderModel() {
  if(frame) return;
  frame=requestAnimationFrame(()=>{
    frame=0;
    paintModel();
    if(traceDirty){traceDirty=false;paintTrace();}
  });
}
function local(event,canvas) {
  const bounds=canvas.getBoundingClientRect();
  return [event.clientX-bounds.left,event.clientY-bounds.top];
}
function surfaceHits([x,y]) {
  const found=[];
  if (!drawing?.length) return found;
  for(const {points,triangle,i} of drawing) {
    const [a,b,c]=points;
    const den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
    if (Math.abs(den)<1e-5) continue;
    const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/den;
    const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/den;
    const w=1-u-v;
    if(Math.min(u,v,w)<-.01) continue;
    const z=u*a[2]+v*b[2]+w*c[2], weights=[u,v,w];
    found.push({i,vertex:triangle[weights.indexOf(Math.max(...weights))],z});
  }
  found.sort((a,b)=>b.z-a.z);
  return found.filter((item,i)=>i===0||Math.abs(item.z-found[i-1].z)>.002);
}
function hit([x,y], depth) {
  const distinct=surfaceHits([x,y]);
  if (distinct[depth]) return distinct[depth].vertex;
  if (depth>0) return;
  let best, distance=13;
  const surface=creaseDraft?.preview || sheet;
  surface.pos.forEach((point,i)=>{
    const p=view.project(point),d=Math.hypot(x-p[0],y-p[1]);
    if(d<distance) {distance=d;best=i;}
  });
  return best;
}

function pickEdge(position, layer) {
  let best, limit=25;
  for(const edge of sheet.edges) {
    if(edge.other!==undefined) continue;
    const a=view.project(sheet.pos[edge.a]), b=view.project(sheet.pos[edge.b]);
    const delta=[b[0]-a[0],b[1]-a[1]];
    const offset=[position[0]-a[0],position[1]-a[1]];
    const t=clamp(dot(offset,delta)/(dot(delta,delta)||1),0,1);
    const [x,y,z]=mix(a,b,t);
    const distance=Math.hypot(position[0]-x,position[1]-y);
    if(distance>=limit) continue;
    const surfaces=surfaceHits([x,y]);
    const above=surfaces.filter(hit=>hit.z>z+.0015).length;
    if(above!==layer) continue;
    best=t<=.5?edge.a:edge.b;
    limit=distance;
  }
  return best;
}

function updateCreaseControls() {
  $('crease-options').hidden=mode!=='crease';
  const ready=Boolean(creaseDraft?.prepared);
  $('crease-apply').disabled=!ready||Math.abs(Number($('crease-angle').value))<1;
  $('crease-side').disabled=!ready;
  $('crease-cancel').disabled=!creaseDraft;
  $('crease-value').value=$('crease-angle').value+'°';
  if(mode==='crease') $('tool-hint').textContent=ready?
    '调整折角，点击「定折」。可点击另一侧纸面换边，也可用左栏「换边」。':
    creaseDraft?'再点一个位置确定折线。两点越远，越容易控制方向。':hints.crease;
}

function previewCrease() {
  if(creaseDraft?.prepared) creaseDraft.preview=creaseDraft.prepared.fold(Number($('crease-angle').value),creaseDraft.sign);
  updateCreaseControls();
  render();
}

function chooseCreasePoint(index) {
  if(creaseDraft?.prepared) {
    const side=creaseDraft.prepared.distance(creaseDraft.preview.uv[index]);
    if(Math.abs(side)>.006){creaseDraft.sign=Math.sign(side);previewCrease();}
    return;
  }
  if(!creaseDraft) {
    creaseDraft={first:index,sign:1};
    previewCrease();
    return;
  }
  try {
    creaseDraft.prepared=prepareCrease(sheet,sheet.uv[creaseDraft.first],sheet.uv[index]);
    status.textContent='已生成锐折预览。确认角度和折向后点「定折」。';
    previewCrease();
  } catch (error) { status.textContent=error.message; }
}

function tipProfile(point,width) {
  const inset=point.map(v=>Math.min(v,1-v));
  const closest=Math.min(...inset);
  const inward=unit(point.map((v,i)=>inset[i]<.022||inset[i]===closest?(v<.5?1:-1):0));
  const across=[-inward[1],inward[0]];
  const reach=.27+width*.65;
  const offsets=uv=>{
    const d=sub(uv,point);
    return [dot(d,inward),Math.abs(dot(d,across))];
  };
  return {
    weight:uv=>{
      const [depth,span]=offsets(uv);
      if(depth< -1e-7) return 0;
      return Math.max(0,1-depth/reach-span/width);
    },
    onRidge:uv=>{
      const [depth,span]=offsets(uv);
      return depth>=-1e-7&&depth<=reach&&span<.009;
    }
  };
}

function startGesture(event) {
  if (!view || loading || gesture || (event.button!==0 && event.button!==2)) return;
  const position=local(event,model);
  if (mode==='orbit'||event.button===2||event.altKey) {
    gesture={position, camera:{...camera}, mode:'orbit'};
    model.setPointerCapture(event.pointerId);
    return;
  }
  const layer=+$('layer').value;
  const i=mode==='sharp'?pickEdge(position,layer):hit(position,layer);
  if(i===undefined) {
    status.textContent=mode==='sharp'?'请靠近所选纸层的纸边或纸角。':
      layer?'这里没有所选层。换回最上层或换一个重叠处。':'请从纸面上开始操作。';
    return;
  }
  if(mode==='crease'){chooseCreasePoint(i);return;}
  const before=state();
  if (mode==='pin') {
    if(sheet.pins.has(i)) sheet.pins.delete(i);
    else sheet.pins.set(i,sheet.pos[i].slice());
    change(before,sheet.pins.has(i)?'已固定这个点。':'已解除这个固定点。');
    return;
  }
  if (sheet.pins.has(i)&&mode!=='tuck') { status.textContent='这个点已固定。请选另一个点，或先解除固定。'; return; }
  if ((mode==='pinch'||mode==='tuck')&&firstPick===undefined) {
    if(sheet.pins.has(i)) { status.textContent='请选择未固定的纸面或边角。';return; }
    firstPick=i; render();
    status.textContent=mode==='pinch'?'已选第一个捏点，请选第二个点。':'已选要塞入的纸边，请点击想塞到它下方的纸层。';
    return;
  }
  if ((mode==='pinch'||mode==='tuck')&&firstPick===i) {firstPick=undefined;render();return;}
  const center=mode==='tuck'?firstPick:i;
  const [u,v]=sheet.uv[center];
  const tip=mode==='sharp'||(mode==='grab'&&Math.min(u,1-u,v,1-v)<.025);
  const wedge=mode==='sharp'?tipProfile(sheet.uv[center],tipWidth):undefined;
  const radius=mode==='grab'?.18+.11*plasticity:
    mode==='twist'?.24:mode==='press'?.185:mode==='tuck'?.12:.15;
  const group=[];
  sheet.uv.forEach((uv,j)=>{
    if(sheet.pins.has(j)) return;
    if(wedge) {
      const weight=wedge.weight(uv);
      if(weight>0) group.push([j,weight]);
      return;
    }
    const d=length(sub(uv,sheet.uv[center]));
    if(d>=radius) return;
    const t=1-d/radius, shoulder=t*t*(3-2*t);
    const core=Math.max(0,1-d/.10);
    group.push([j,tip?.65*core*core+.35*shoulder:shoulder]);
  });
  const target=mode==='pinch'||mode==='tuck'?firstPick:undefined;
  const anchors = new Map();
  if (target !== undefined && mode==='pinch') anchors.set(target,sheet.pos[target].slice());
  if (!sheet.pins.size) {
    // Hold a distant material point as the other hand so dragging changes the shape.
    const sorted=sheet.uv.map((uv,j)=>[j,length(sub(uv,sheet.uv[center]))]).sort((a,b)=>b[1]-a[1]);
    const anchor=sorted.find(([j])=>j!==i&&j!==target)?.[0];
    if(anchor!==undefined) anchors.set(anchor,sheet.pos[anchor].slice());
  }
  if (mode==='tuck') {
    anchors.set(i,sheet.pos[i].slice());
  }
  gesture={mode,position,before,center,i,target,tip,wedge,group,anchors,targets:new Map(),original:sheet.pos.map(p=>p.slice()),moved:false};
  model.setPointerCapture(event.pointerId);
}

function dragGesture(event, force=false) {
  const g=gesture;
  if (!g) return;
  const current=local(event,model),dx=current[0]-g.position[0],dy=current[1]-g.position[1];
  if(g.mode==='orbit') {
    camera.yaw=g.camera.yaw+dx*.008;
    camera.pitch=clamp(g.camera.pitch+dy*.008,-2.9,2.9);
    renderModel();
    return;
  }
  if (!force && Math.hypot(dx,dy)<3 && !g.moved) return;
  if (!force&&g.last?.[0]===dx&&g.last[1]===dy&&g.last[2]===event.shiftKey) return;
  g.last=[dx,dy,event.shiftKey];
  g.moved=true;
  const plane=add(scale(view.right,dx/view.size),scale(view.up,-dy/view.size));
  let delta=plane;
  let spin=0;
  const origin=g.original[g.center];
  if (isPull(g.mode)) {
    if (event.shiftKey) {
      delta=add(scale(view.right,dx/view.size),scale(view.forward,-dy/view.size));
    } else if (g.tip) {
      // A small lift lets a pulled edge form a 3D tip instead of only sliding on its plane.
      const lift=g.mode==='sharp'?.40:.23;
      delta=add(plane,scale(view.forward,Math.min(length(plane)*lift,g.mode==='sharp'?.23:.11)));
    }
    const travel=length(delta);
    const maxTravel=(g.mode==='sharp'?.79:.63)+.35*plasticity;
    if (travel>maxTravel) delta=scale(delta,maxTravel/travel);
  }
  if (g.mode==='press') delta=add(scale(plane,.24),scale(view.forward,-clamp((Math.abs(dy)+Math.abs(dx)*.6+11)/view.size,.04,.42)));
  if (g.mode==='lift') delta=add(scale(plane,.26),scale(view.forward,clamp((Math.abs(dy)+Math.abs(dx)*.3+12)/view.size,.04,.53)));
  if (g.mode==='pinch') {
    const close=sub(g.original[g.target],origin);
    delta=add(scale(close,clamp(.18+Math.hypot(dx,dy)/150,.18,.77)),scale(view.forward,.055));
  }
  if (g.mode==='tuck') delta=sub(add(g.original[g.i],scale(view.forward,-.025)),origin);
  if (g.mode==='twist') { spin=clamp(dx/51,-2.2,2.2);delta=scale(view.forward,.045); }
  const handles = new Map(g.anchors);
  for (const [index,weight] of g.group) {
    const old=g.original[index];
    const turned=spin?rotate(old,origin,view.forward,spin*weight):old;
    const goal=add(turned,scale(delta,weight));
    let follow=g.mode==='tuck'?.38:.61;
    if(isPull(g.mode)) follow=g.wedge||index===g.center?1:.83;
    if (!handles.has(index)) handles.set(index,mix(sheet.pos[index],goal,follow));
  }
  // Subdivide large pointer jumps so contact can react between positions.
  const distance=Math.max(0,...g.group.map(([i])=>length(sub(handles.get(i),g.targets.get(i)||g.original[i]))));
  const steps=clamp(Math.ceil(distance/.095),1,5);
  for(let step=1;step<=steps;step++) {
    const staged=new Map(g.anchors);
    for(const [i,target] of handles) staged.set(i,mix(g.targets.get(i)||g.original[i],target,step/steps));
    const iterations=step===steps?(g.tip?12:8):4;
    sheet.relax(staged,iterations,softness,true,stretch,plasticity);
  }
  g.targets=handles;
  renderModel();
}

function finishGesture(event) {
  const g=gesture;
  if (!g) return;
  cancelAnimationFrame(dragFrame);
  dragFrame=0;
  if(event.type==='pointercancel') {
    if(g.before) restore(g.before);
    gesture=undefined;render();return;
  }
  if(g.mode==='tuck') for(let step=0;step<8;step++) dragGesture(event,true);
  else {
    dragGesture(event);
    if(!g.moved&&['press','lift','pinch'].includes(g.mode)) for(let step=0;step<4;step++) dragGesture(event,true);
  }
  if (g.before&&g.moved) {
    sheet.setShape(plasticity,g.original);
    const rebound=Math.round(14*(1-plasticity));
    if(rebound) sheet.relax(g.anchors,rebound,softness,true,stretch);
    sheet.remember(.29-softness*.12);
    if(g.wedge) for(const e of sheet.edges) {
      if(Math.abs(e.angle||0)>.40&&g.wedge.onRidge(sheet.uv[e.a])&&g.wedge.onRidge(sheet.uv[e.b])) e.ridge=true;
    }
    if (g.mode==='tuck'||g.mode==='pinch') firstPick=undefined;
    change(g.before,g.mode==='sharp'?'尖形已定形。可继续拉尖，或复制并展开。':'已定形。可以继续揉纸，或复制并展开查看痕迹。');
  }
  gesture=undefined;
  render();
}

function tracePoint(event, origin) {
  const [x,y]=local(event,trace),{size,x:left,y:top}=traceView;
  const snap=$('snap').value;
  const div=+$('grid').value;
  let point=[clamp((x-left)/size,0,1),clamp(1-(y-top)/size,0,1)];
  if (snap==='grid'||snap==='both') point=point.map(v=>Math.round(v*div)/div);
  if (origin&&(snap==='angle'||snap==='both')) {
    const [dx,dy]=sub(point,origin), angle=Math.round(Math.atan2(dy,dx)/(Math.PI/8))*Math.PI/8;
    const [u,v]=[Math.cos(angle),Math.sin(angle)];
    const max=(o,d)=>d>1e-8?(1-o)/d:d< -1e-8?-o/d:Infinity;
    const dist=Math.min(Math.hypot(dx,dy),max(origin[0],u),max(origin[1],v));
    point=[clamp(origin[0]+u*dist,0,1),clamp(origin[1]+v*dist,0,1)];
  }
  return point;
}

function nearestTrace(event) {
  const doc=chosen();
  if(!doc) return undefined;
  const point=local(event,trace);
  let choice,threshold=10;
  for(const [i,l] of doc.lines.entries()) {
    const a=traceView.at(l.a), b=traceView.at(l.b), ab=sub(b,a), ap=sub(point,a);
    const t=clamp(dot(ap,ab)/(dot(ab,ab)||1),0,1), d=length(sub(point,mix(a,b,t)));
    if(d<threshold) {threshold=d;choice=i;}
  }
  return choice;
}

trace.addEventListener('pointerdown',event=>{
  if (!chosen()||!traceView||event.button!==0) return;
  const [x,y]=local(event,trace),v=traceView;
  if(x<v.x-7||x>v.x+v.size+7||y<v.y-7||y>v.y+v.size+7) return;
  if(traceType==='erase') {
    const index=nearestTrace(event);
    if(index!==undefined){const before=state();chosen().lines.splice(index,1);change(before,'已擦除描线。');}
    return;
  }
  traceGesture={a:tracePoint(event)};trace.setPointerCapture(event.pointerId);
});
trace.addEventListener('pointermove',event=>{
  if(traceGesture) traceGesture.b=tracePoint(event,traceGesture.a);
  if(traceType==='erase') hoveredLine=nearestTrace(event);
  if(traceGesture||traceType==='erase') render();
});
trace.addEventListener('pointerup',event=>{
  if(!traceGesture||!chosen()) return;
  const a=traceGesture.a,b=tracePoint(event,a);
  traceGesture=undefined;
  if(length(sub(a,b))>.009) { const before=state();chosen().lines.push({a,b,type:traceType});change(before,'已添加折痕。'); }
  render();
});
trace.addEventListener('pointercancel',()=>{traceGesture=undefined;render();});
trace.addEventListener('pointerleave',()=>{hoveredLine=undefined;render();});

model.addEventListener('pointerdown',startGesture);
model.addEventListener('pointermove',event=>{
  if (!gesture && (mode!=='sharp'||!view)) return;
  cancelAnimationFrame(dragFrame);
  dragFrame=requestAnimationFrame(()=>{
    dragFrame=0;
    if(gesture) dragGesture(event);
    else if(mode==='sharp'&&view) {
      const next=pickEdge(local(event,model),+$('layer').value);
      if(next!==hoverEdge){hoverEdge=next;renderModel();}
    }
  });
});
model.addEventListener('pointerleave',()=>{
  if(!gesture){cancelAnimationFrame(dragFrame);dragFrame=0;hoverEdge=undefined;renderModel();}
});
model.addEventListener('pointerup',finishGesture);
model.addEventListener('pointercancel',finishGesture);
model.addEventListener('contextmenu',event=>event.preventDefault());
model.addEventListener('wheel',event=>{
  event.preventDefault(); zoom(Math.exp(-event.deltaY*.0013));
},{passive:false});

function zoom(amount) { camera.zoom=clamp(camera.zoom*amount,.48,3.4);hoverEdge=undefined;renderModel(); }
$('zoom-out').onclick=()=>zoom(1/1.18);
$('zoom-in').onclick=()=>zoom(1.18);
$('reset-camera').onclick=()=>{Object.assign(camera,cameraHome);hoverEdge=undefined;renderModel();};
$('layer').onchange=()=>{hoverEdge=undefined;renderModel();};
$('snapshot').onclick=()=>{
  if(loading||gesture)return;
  if(creaseDraft?.prepared){status.textContent='请先定折，再复制并展开。';return;}
  const before=state();
  if(snapshot()) change(before,'展开副本已保留。左侧仍可继续揉纸，右侧可描折痕。');
};
$('versions').onchange=event=>{
  version=event.target.value;traceGesture=undefined;
  updateControls();render();persist();
};
$('restore-model').onclick=()=>{
  const item=chosen();
  if(!item||loading||gesture)return;
  const before=state();
  sheet=new Sheet(structuredClone(item.sheet));
  creaseDraft=undefined;
  name=item.name;
  if(item.colors) colors={...item.colors};
  if(item.softness!==undefined) softness=clamp(item.softness,.05,.98);
  if(Number.isFinite(item.stretch)) stretch=clamp(item.stretch,0,.12);
  if(Number.isFinite(item.plasticity)) plasticity=clamp(item.plasticity,0,1);
  firstPick=undefined;
  change(before,'已恢复这个副本的立体试作。');
};
$('clear-pins').onclick=()=>{
  const before=state();sheet.pins.clear();creaseDraft=undefined;change(before,'已解除全部固定点。');
};
$('new-sheet').onclick=()=>{
  if(loading||gesture)return;
  const before=state(), kind=$('start').value;
  sheet=makeSheet(kind);
  if(kind==='ridge') {
    sheet=prepareCrease(sheet,[.18,0],[.70,1]).fold(104,1,true);
    sheet=prepareCrease(sheet,[.56,0],[1,.53]).fold(-66,-1,true);
  }
  name=names[kind];firstPick=undefined;hoverEdge=undefined;creaseDraft=undefined;
  if(kind==='soft') sheet.soften(1.6);
  if(kind==='ridge') snapshot();
  change(before,'已换纸。此前的展开副本仍可切换查看。');
};
$('soften').onclick=()=>{
  if(loading||gesture)return;
  creaseDraft=undefined;
  const before=state();sheet.soften(softness*1.85);
  sheet.setShape(plasticity,before.sheet.pos);
  change(before,'已揉软纸张。可在展开副本中关闭或查看这些细痕。');
};
$('undo').onclick=()=>history(undoStack,redoStack);
$('redo').onclick=()=>history(redoStack,undoStack);
for(const side of ['front','back']) {
  let before;
  $(side).addEventListener('input',event=>{before ||= state();colors[side]=event.target.value;render();});
  $(side).addEventListener('change',event=>{before ||= state();colors[side]=event.target.value;change(before);before=undefined;});
}
let beforeSoftness;
$('softness').oninput=event=>{
  beforeSoftness ||= state();softness=Number(event.target.value)/100;$('soft-value').value=event.target.value+'%';
};
$('softness').onchange=()=>{if(beforeSoftness)change(beforeSoftness);beforeSoftness=undefined;};
let beforeStretch;
$('stretch').oninput=event=>{
  beforeStretch ||= state();stretch=Number(event.target.value)/100;$('stretch-value').value=event.target.value+'%';
};
$('stretch').onchange=()=>{if(beforeStretch)change(beforeStretch);beforeStretch=undefined;};
let beforePlasticity;
$('plasticity').oninput=event=>{
  beforePlasticity ||= state();plasticity=Number(event.target.value)/100;$('plasticity-value').value=event.target.value+'%';
};
$('plasticity').onchange=()=>{if(beforePlasticity)change(beforePlasticity);beforePlasticity=undefined;};
let beforeTipWidth;
$('tip-width').oninput=event=>{
  beforeTipWidth ||= state();tipWidth=Number(event.target.value)/100;$('tip-width-value').value=event.target.value+'%';
};
$('tip-width').onchange=()=>{if(beforeTipWidth)change(beforeTipWidth);beforeTipWidth=undefined;};
for(const key of ['snap','grid','show-candidates']) $(key).onchange=render;
function setMode(which) {
  if(!which||gesture)return;
  if(which!==mode) creaseDraft=undefined;
  mode=which;firstPick=undefined;hoverEdge=undefined;
  document.querySelectorAll('[data-mode]').forEach(button=>button.setAttribute('aria-pressed',button.dataset.mode===mode));
  $('tip-options').hidden=mode!=='sharp';
  $('tool-hint').textContent=hints[mode];render();
  updateCreaseControls();
}
$('crease-angle').oninput=previewCrease;
$('crease-side').onclick=()=>{
  if(creaseDraft?.prepared){creaseDraft.sign*=-1;previewCrease();}
};
$('crease-cancel').onclick=()=>{creaseDraft=undefined;previewCrease();};
$('crease-apply').onclick=()=>{
  if(!creaseDraft?.prepared||loading||gesture)return;
  const before=state();
  sheet=creaseDraft.prepared.fold(Number($('crease-angle').value),creaseDraft.sign,true);
  creaseDraft=undefined;
  change(before,'已定折。复制并展开后可沿直棱描线。');
};
$('tools').onclick=event=>setMode(event.target.closest('[data-mode]')?.dataset.mode);
$('crease-tool').onclick=()=>setMode(mode==='crease'?'grab':'crease');
$('trace-tools').onclick=event=>{
  const button=event.target.closest('[data-type]');
  if(!button)return;
  traceType=button.dataset.type;hoveredLine=undefined;
  document.querySelectorAll('[data-type]').forEach(item=>item.setAttribute('aria-pressed',item===button));
  render();
};
document.addEventListener('keydown',event=>{
  if(event.target.matches('input,select,textarea'))return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();event.shiftKey?$('redo').click():$('undo').click();return;}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='y'){event.preventDefault();$('redo').click();return;}
  if(event.key==='Escape'){firstPick=undefined;traceGesture=undefined;creaseDraft=undefined;updateCreaseControls();render();}
  if(event.key==='0') setMode('crease');
  if(/^[1-9]$/.test(event.key)) setMode(Object.keys(hints)[Number(event.key)-1]);
});
function download(content,filename,type) {
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement('a');a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}
$('save-project').onclick=()=>download(JSON.stringify(state()),'tree-zhesi.zhesi','application/json');
document.querySelector('.export-menu').onclick=event=>{
  const format=event.target.closest('[data-export]')?.dataset.export;
  if(!format)return;
  const doc=chosen();
  document.querySelector('.export').open=false;
  if(!doc){status.textContent='请先复制并展开一份纸样。';return;}
  try {
    download(exportPattern(format,doc.lines),'tree-zhesi-'+doc.name.replace(/[^\d]/g,'')+'.'+format,
      format==='svg'?'image/svg+xml':format==='fold'?'application/json':'text/plain');
    status.textContent='已导出 '+format.toUpperCase()+'。';
  } catch {status.textContent='导出失败。请检查是否有极短的描线，再试一次。';}
};
$('open-file').onclick=()=>$('file').click();
$('file').onchange=async event=>{
  const [file]=event.target.files;
  event.target.value='';
  if(!file||loading||gesture)return;
  if(file.size>24_000_000){status.textContent='文件超过 24 MB。';return;}
  const before=state();
  loading=true;$('open-file').disabled=true;
  status.textContent='正在读取 '+file.name;
  try {
    const text=await file.text(), extension=file.name.split('.').at(-1).toLowerCase();
    if(extension==='cp'||extension==='fold') {
      if(models.length>=30) throw new Error('当前工程已有 30 个副本。请先下载工程，在新会话中导入。');
      const imported=await importPattern(text,extension);
      sheet=imported.sheet;name=file.name;firstPick=undefined;creaseDraft=undefined;
      snapshot(imported.traces);
      change(before,'已导入基本形。可以在左侧继续揉纸，右侧保留原始折线。');
    } else {
      const data=JSON.parse(text);validate(data);restore(data);change(before,'已载入工程。');
    }
  } catch (error) { status.textContent=error.message || '导入失败。'; }
  finally { loading=false;$('open-file').disabled=false; }
};

new ResizeObserver(render).observe(model);
new ResizeObserver(render).observe(trace);
window.addEventListener('pagehide',()=>{if(saveTimer)persist();});
try {
  const saved=localStorage.getItem(storageKey);
  if(saved){const data=JSON.parse(saved);validate(data);restore(data);}
  else snapshot();
} catch { if(!models.length)snapshot(); }
updateControls();
render();
