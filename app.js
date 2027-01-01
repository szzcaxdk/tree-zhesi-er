import {Sheet, makeSheet, add, sub, dot, scale, rotate, mix, length, clamp} from './engine.js';
import {importPattern, readPattern, foldPattern, exportPattern, ink} from './interop.js';
import {rasterize} from './raster.js';
import {stabilize} from './coating.js';
import {repairFoldovers, limitFoldovers} from './anti-foldover.js';
import {prepareCrease, prepareStackFold, isStackFlat, ridgeLines} from './crease.js';
import {prepareTip} from './sharp.js';
import {prepareContact} from './contact.js';
import {orderedStack,resolveStack,inspectStack,guardMotion} from './stack-contact.js';
import {inspectIntersections} from './sweep.js';
import {createProjectLibrary} from './projects.js';
import {moveNode,nearestNode,addLine,mirrorLines,flipLine,splitLine} from './trace-editor.js';
import {snapPoint, inspectPattern} from './cp-tools.js';
import {layerPriority, layersAt, locateMaterial, patchEdges, distortion, interpolate,
  unprojectFlat, bisector, foldReferences, snapFold} from './paper.js';

const $ = id => document.getElementById(id);
const model = $('model'), trace = $('trace'), status = $('status');
const library=createProjectLibrary({
  state,validate,download,
  canOpen:()=>!loading&&!gesture&&!creaseDraft?.prepared,
  notify:message=>status.textContent=message,
  restore:data=>{
    const before=state();restore(data,{newProject:true});change(before,'已打开工程。');zoomTrace(0);
    if(flat) planView();else Object.assign(camera,cameraHome);
    setMode(flat?'fold':'grab');
  }
});
const cameraHome = {yaw:-.32, pitch:.49, zoom:1, center:[0,0,0]};
const camera = {...cameraHome};
const paperLayer = document.createElement('canvas');
const paperContext = paperLayer.getContext('2d');
let paperPixels, paperDepths, paperOwners;
const hints = {
  grab:'捏住纸边或纸角向外拖可拉尖。Shift 抬高或下压，右键旋转。',
  pin:'点击固定一点。再点该点可解除。固定点在揉纸时保持原位。',
  pinch:'先点击第一个捏点，再从第二个点向第一个点拖动。轻点第二点可自动收拢。',
  press:'点击纸面后拖动，可把局部向下压。固定周围的点可以让压折更集中。',
  lift:'用下方「拾取层」选择纸层，再向上拖起选中的位置。',
  tuck:'先选纸边或纸角，再点夹层上方的纸面。入口太窄时先挑开，沿途有遮挡时可换个近一点的落点。',
  twist:'抓住要扭转的部位并横向拖动。固定其他部位可集中扭转。',
  orbit:'拖动旋转视角。滚轮缩放。切回抓拉继续揉纸。',
  sharp:'靠近纸边会吸附。拖动拉出尖形，左侧可调宽窄。Shift 抬高或下压。',
  crease:'点两处确定折轴，调节折角后定折。正角向上，负角向下。按 Esc 取消。',
  fold:'把一个纸角拖到另一点，松手即折平。按住 Shift 可暂时关闭吸附。右键旋转。',
  inspect:'点左图逐层查纸源，或点右图查原纸折到了哪里。再次点「查纸层」退出。'
};
const names = {wings:'双帆船',stack:'双层对折',sample:'翻色示例',ridge:'锐棱示例',blank:'空白方纸',base:'半开对折',soft:'揉软方纸'};

function example(kind) {
  let paper=makeSheet(kind);
  const fold=(a,b,sign,angle=180)=>{paper=prepareStackFold(paper,a,b).fold(angle,sign,true);};
  if(kind==='stack') fold([-.5,0],[.5,0],1);
  if(kind==='wings') {
    fold([0,.5],[-.5,.0625],-1);
    fold([0,.5],[.5,.0625],1);
    fold([-.5,-.25],[.5,-.25],-1,-180);
    fold([-.25,-.25],[-.5,0],1,-180);
    fold([.25,-.25],[.5,0],-1,-180);
  }
  if(kind==='ridge') {
    paper=prepareCrease(paper,[.18,0],[.70,1]).fold(104,1,true);
    paper=prepareCrease(paper,[.56,0],[1,.53]).fold(-66,-1,true);
  }
  if(kind==='soft') paper.soften(1.6);
  return paper;
}

let sheet = example('wings'), name = names.wings, models = [], version = '';
let mode = 'fold', traceType = 'M', gesture, traceGesture, firstPick, hoveredLine, hoverEdge;
let creaseDraft, inspection, traceCursor, foldCursor, checks, issueIndex=0;
let references, surfaceDrawn, current;
const currentId='@paper';
let flat=true;
const isLive=()=>mode==='inspect'||Boolean(creaseDraft?.preview);
const panel=document.querySelector('.trace-panel');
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
    (!s.cover||(Number.isInteger(s.cover.face)&&s.cover.face>=0&&s.cover.face<s.tris?.length&&point(s.cover.forward,3))) &&
    (!s.ranks||(Array.isArray(s.ranks)&&s.ranks.length===s.tris?.length&&s.ranks.every(Number.isSafeInteger))) &&
    (!s.rankAxes||(Array.isArray(s.rankAxes)&&s.rankAxes.length===s.tris?.length&&s.rankAxes.every(p=>point(p,3)))) &&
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

function clearTransient() {
  inspection=undefined;checks=undefined;traceCursor=undefined;foldCursor=undefined;
  $('depth-picker').hidden=true;current=undefined;
  references=undefined;hoverEdge=undefined;firstPick=undefined;traceGesture=undefined;
}
function restore(data,{newProject=false}={}) {
  sheet = new Sheet(data.sheet);
  name=data.name;
  models=structuredClone(data.models);
  version=data.selected===currentId||models.some(v=>v.id===data.selected)?data.selected:models.at(-1)?.id||currentId;
  colors={...data.colors}; softness=clamp(data.softness,.05,.98);
  stretch=Number.isFinite(data.stretch)?clamp(data.stretch,0,.12):.05;
  tipWidth=Number.isFinite(data.tipWidth)?clamp(data.tipWidth,.04,.20):.07;
  plasticity=Number.isFinite(data.plasticity)?clamp(data.plasticity,0,1):1;
  clearTransient();gesture=undefined;creaseDraft=undefined;
  if(newProject) {
    $('layer').value='0';
    $('position-info').textContent='';
  }
  updateControls();
  render();
}

function persist() {
  clearTimeout(saveTimer);saveTimer=0;
  void library.save();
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
  if (!source.length || gesture || loading||traceGesture) return;
  destination.push(state());
  restore(source.pop());
  fitIfClipped();persist();
  status.textContent=source===undoStack?'已撤销。':'已重做。';
}
function useCurrent() {
  version=currentId;
  current=undefined;checks=undefined;traceGesture=undefined;traceCursor=undefined;
}
function chosen() {
  if(version!==currentId) return models.find(item=>item.id===version);
  return current||={name:'当前纸样',id:currentId,lines:distortion(sheet)<1e-5?ridgeLines(sheet):[],candidates:sheet.candidates()};
}
// A manual edit to the live pattern starts a separate copy. Subsequent
// changes to the paper never overwrite edited crease assignments.
function editable() {
  if(version===currentId) return snapshot(chosen().lines);
  return chosen();
}

function snapshot(lines) {
  // Only mechanically defined creases get assignments. Deformed freehand
  // traces stay as candidates until the designer marks them.
  lines ??= distortion(sheet)<1e-5 ? ridgeLines(sheet) : [];
  let index=models.length+1;
  while(models.some(v=>v.name==='副本 '+index)) index++;
  if (models.length>=30) { status.textContent='已达 30 个副本。请在副本旁的「•••」移除不需要的副本。'; return; }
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
  const error=distortion(sheet);
  flat=isStackFlat(sheet)&&error<1e-5;
  references=undefined;foldCursor=undefined;
  $('geometry').textContent=error>=1e-5?'网格边长偏差 '+(error*100).toFixed(1)+'%':flat?'等距平折':'等距折面';
  $('geometry').title='当前网格相对原纸的最大边长偏差，不能单独判断实折可行性';
  if(!flat&&mode==='fold') setMode('grab');
  $('versions').replaceChildren(new Option('当前纸样',currentId),...models.map(v=>new Option(v.name,v.id)));
  $('versions').value=version;
  updateCreaseControls();
}

function updateTraceState() {
  const live=isLive();
  panel.toggleAttribute('data-live',live);
  panel.querySelector('.trace-settings').inert=live;
  $('trace-label').textContent=mode==='inspect'?'查纸层 · 当前原纸':live?'折叠预览 · 未保存':'方纸坐标';
  $('trace-title').textContent=live||version===currentId?'当前原纸':'展开副本';
  $('trace-count').textContent=live?'实时联查':(chosen()?.lines.length||0)+' 条描线';
  $('trace-empty').hidden=live||Boolean(chosen());
  $('versions').disabled=live||loading;
  $('manage-copy').disabled=live||loading||!chosen()||version===currentId;
  $('restore-model').disabled=$('manage-copy').disabled||Boolean(chosen()?.unfoldedOnly);
  $('check').disabled=$('solve').disabled=live||loading||!chosen()?.lines.length;
  $('issue').hidden=live||!checks?.issues.length;
  if(!$('issue').hidden) $('issue').textContent=(issueIndex+1)+' / '+checks.issues.length+'　'+checks.issues[issueIndex].message+' ›';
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
  const project=p=>{
    const v=sub(p,camera.center);
    return [mid[0]+dot(right,v)*size,mid[1]-dot(up,v)*size,dot(forward,v)];
  };
  view={project,right,up,forward,size,mid,center:camera.center};
  const surface=creaseDraft?.preview || sheet;
  surfaceDrawn=surface;
  const pts=surface.pos.map(project);
  const normals=surface.normals();
  const rgb = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const front=rgb(colors.front), back=rgb(colors.back);
  const planar=isStackFlat(surface);
  drawing=surface.tris.map((triangle,i)=>{
    const n=normals[i];
    const facing=dot(n,forward)>=0;
    const light=dot(facing?n:scale(n,-1),[-.40,.17,.86]);
    const tone=.83+light*.19;
    const base=facing?front:back;
    const color=planar?base:base.map(c=>Math.round(clamp(c*tone+5,0,255)));
    return {triangle,i,points:triangle.map(j=>pts[j]),color,side:facing?1:2,priority:layerPriority(surface,i,forward)};
  });
  if(surface.ranks) drawing.sort((a,b)=>b.priority-a.priority);
  if($('stabilize').checked&&(!planar||surface.cover||
     (!surface.ranks&&drawing.some(f=>f.side!==drawing[0].side))))
    drawing=stabilize(surface,drawing,forward,surface.cover,normals);
  if (!paperPixels || paperLayer.width!==model.width || paperLayer.height!==model.height) {
    paperLayer.width=model.width;
    paperLayer.height=model.height;
    paperPixels=paperContext.createImageData(model.width,model.height);
    paperDepths=new Float64Array(model.width*model.height);
    paperOwners=new Int32Array(model.width*model.height);
  }
  rasterize(drawing,model.width,model.height,density,paperPixels.data,paperDepths,paperOwners);
  paperContext.putImageData(paperPixels,0,0);
  ctx.save();
  ctx.shadowColor='#36204b45';ctx.shadowBlur=17;ctx.shadowOffsetY=13;ctx.shadowOffsetX=7;
  ctx.drawImage(paperLayer,0,0,model.width/density,model.height/density);
  ctx.restore();
  // Draw only edges adjacent to a visible triangle. Depth alone cannot
  // tell a buried ridge from a visible one on a zero-thickness stack.
  for(const edge of surface.edges) {
    if(!edge.ridge&&edge.other!==undefined) continue;
    const a=pts[edge.a],b=pts[edge.b];
    const parts=Math.max(1,Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/2));
    let start;
    for(let j=0;j<=parts;j++) {
      const [x,y]=mix(a,b,(j+.5)/parts);
      const px=Math.floor(x*density),py=Math.floor(y*density);
      let visible=false;
      if(j<parts) for(let dy=-1;dy<=1&&!visible;dy++) for(let dx=-1;dx<=1;dx++) {
        const u=px+dx,v=py+dy;
        if(u<0||v<0||u>=model.width||v>=model.height) continue;
        const face=paperOwners[v*model.width+u];
        if(face===edge.face||face===edge.other){visible=true;break;}
      }
      if(visible&&start===undefined) start=j;
      if(!visible&&start!==undefined) {
        drawLine(ctx,mix(a,b,start/parts),mix(a,b,j/parts),'#291c39',edge.ridge?1:.85,[],edge.ridge?.45:.60);
        start=undefined;
      }
    }
  }
  const xy=p=>project([p[0],p[1],sheet.pos[0][2]]);
  if(creaseDraft?.world && creaseDraft.prepared) {
    const [a,b]=creaseDraft.prepared.line;
    drawLine(ctx,xy(a),xy(b),'#fff',2.4,[],.85);
    drawLine(ctx,xy(a),xy(b),'#352246',1.4,[4,4]);
    if(creaseDraft.from) {
      drawLine(ctx,xy(creaseDraft.from),xy(creaseDraft.to),'#40296d',1.2,[3,4]);
      marker(ctx,xy(creaseDraft.to),'#fff','#42247f');
    }
  }
  if(creaseDraft?.anchor) {
    if(foldCursor) drawLine(ctx,xy(creaseDraft.anchor),xy(foldCursor),'#352246',1.5,[4,4]);
    marker(ctx,xy(creaseDraft.anchor),'#ffdfb4','#723f44');
  }
  if(foldCursor&&!creaseDraft?.prepared) marker(ctx,xy(foldCursor),'#ffedc2','#633b8f');
  if(inspection) {
    for(const [a,b] of inspection.outline) drawLine(ctx,pts[a],pts[b],'#12d5be',2.3,[],.96);
    marker(ctx,project(inspection.pos),'#fff','#126559');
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

let traceZoom=1,offsetX=0,offsetY=0;
function paintTrace() {
  const {ctx,width,height}=setup(trace);
  const size=Math.min(width,height)*.79*traceZoom;
  const limitX=Math.max(0,(size-width*.79)/2),limitY=Math.max(0,(size-height*.79)/2);
  offsetX=clamp(offsetX,-limitX,limitX);offsetY=clamp(offsetY,-limitY,limitY);
  const x=(width-size)/2+offsetX, y=(height-size)/2+offsetY;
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
  const doc=chosen(), live=isLive();
  if(!live&&doc&&$('show-candidates').checked) for (const item of doc.candidates) {
    drawLine(ctx,at(item.a),at(item.b),'#897895',.75+Math.abs(item.angle)*.27,
      [],Math.min(.77,.14+Math.abs(item.angle)*.32));
  }
  if (live) {
    const current=creaseDraft?.preview||sheet;
    if(!flat) for(const line of current.candidates()) drawLine(ctx,at(line.a),at(line.b),'#897895',1);
    for(const line of ridgeLines(current)) paintInk(ctx,at,line,1.8);
  } else if(doc) {
    const lines=traceGesture?.preview||doc.lines;
    lines.forEach((line,i)=>paintInk(ctx,at,line,i===hoveredLine?3.4:1.6));
  }
  if(inspection) {
    for(const [a,b] of inspection.outline) drawLine(ctx,at(sheet.uv[a]),at(sheet.uv[b]),'#099886',2.6);
    marker(ctx,at(inspection.uv),'#e2fff8','#126559');
  }
  if(!live&&checks?.issues.length) {
    for(const {point} of checks.issues.slice(0,100)) marker(ctx,at(point),'#ffdec0','#c85435');
    marker(ctx,at(checks.issues[issueIndex].point),'#d13b0d','#7e210a');
  }
  let reading='';
  if(!live&&traceCursor&&traceType!=='erase') {
    const point=traceCursor.map(v=>+(v*100).toFixed(2)+'%');
    reading='X '+point[0]+'　Y '+point[1];
    if(traceGesture?.b&&drawTypes.includes(traceType)) {
      paintInk(ctx,at,{...traceGesture,type:traceType},1.7,.75);
      const delta=sub(traceGesture.b,traceGesture.a);
      const angle=(Math.atan2(delta[1],delta[0])*180/Math.PI+180)%180;
      reading=+angle.toFixed(2)+'°　长度 '+(100*length(delta)).toFixed(2)+'%';
    }
    marker(ctx,at(traceCursor),'#fff',ink[traceType]||'#1a755f');
  }
  $('measure').textContent=reading;
  ctx.strokeStyle='#6d566f';ctx.lineWidth=1.15;ctx.strokeRect(x,y,size,size);
  for (const u of [0,1]) for (const v of [0,1]) {
    const [a,b]=at([u,v]);ctx.fillStyle='#806a8c';ctx.fillRect(a-2,b-2,4,4);
  }
}

function drawLine(ctx,a,b,color,width,dash=[],alpha=1) {
  ctx.save();ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.strokeStyle=color;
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
function surfaceHits(position) {
  return drawing?layersAt(position,drawing,surfaceDrawn):[];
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
    const uv=mix(sheet.uv[edge.a],sheet.uv[edge.b],t);
    const depth=surfaces.findIndex(h=>length(sub(uv,h.uv))<1e-5);
    if((depth<0?surfaces.filter(hit=>hit.z>z+.0015).length:depth)!==layer) continue;
    best=t<=.5?edge.a:edge.b;
    limit=distance;
  }
  return best;
}

function updateCreaseControls() {
  $('crease-options').hidden=mode!=='crease';
  $('fold-options').hidden=!(flat && (mode==='crease'||mode==='fold'));
  $('direction').hidden=mode!=='fold';
  $('scope').disabled=Boolean(creaseDraft);
  $('presets').disabled=!flat;
  $('cover-options').hidden=mode!=='inspect'&&!sheet.cover;
  $('cover-set').hidden=mode!=='inspect';
  $('cover-set').disabled=!inspection;
  $('cover-clear').hidden=!sheet.cover;
  $('stack-check').hidden=mode!=='inspect'||(!orderedStack(sheet)&&isStackFlat(sheet));
  $('stack-repair').hidden=true;
  const ready=Boolean(creaseDraft?.prepared);
  $('crease-apply').disabled=!ready||!creaseDraft?.preview||Math.abs(Number($('crease-angle').value))<1;
  $('crease-side').disabled=!ready;
  $('crease-reverse').disabled=!ready;
  $('crease-cancel').disabled=!creaseDraft;
  $('crease-value').value=$('crease-angle').value+'°';
  if(mode==='crease') $('tool-hint').textContent=ready?
    '调整折角，换边或定折。±180° 可折平后继续叠折。':
    creaseDraft?'再点一处定轴。按 Esc 可以取消。':
    flat?hints.crease:'当前纸面不平。将沿原纸坐标弯折，可能拉伸，请先预览。';
  if(mode==='fold') $('tool-hint').textContent=$('scope').value==='flap'?
    '先选拾取层，再拖动这一瓣。与它相连的纸会一起翻动，有遮挡时请先翻开外层。':hints.fold;
  updateTraceState();
}

function previewCrease() {
  if(creaseDraft?.prepared) {
    try {
      creaseDraft.preview=creaseDraft.prepared.fold(Number($('crease-angle').value),creaseDraft.sign);
      status.textContent='正在预览。按 Enter 定折，按 Esc 取消。';
    } catch(error) { creaseDraft.preview=undefined;status.textContent=error.message; }
  }
  updateCreaseControls();
  render();
}

function worldPoint(position,origin,free=false) {
  const p=unprojectFlat(position,view,sheet.pos[0][2]);
  if(!$('magnet').checked||free) return p;
  references ||= foldReferences(sheet);
  return snapFold(p,references,Math.min(.055,10/view.size),origin,+$('grid').value);
}

function chooseCreasePoint(position,index,layer,free) {
  if(creaseDraft?.prepared) {
    const preview=creaseDraft.preview||sheet;
    const p=creaseDraft.world?preview.pos[index]:preview.uv[index];
    if(!p) return;
    const side=creaseDraft.prepared.distance(p);
    if(Math.abs(side)>.006){creaseDraft.sign=Math.sign(side);previewCrease();}
    return;
  }
  try {
    const anchor=flat?worldPoint(position,creaseDraft?.anchor,free):undefined;
    if(!creaseDraft) {
      const seedFace=flat&&$('scope').value==='flap'?surfaceHits(position)[layer]?.i:undefined;
      if(flat&&$('scope').value==='flap'&&seedFace===undefined) throw new Error('请从要翻动的纸瓣内侧选点。');
      creaseDraft={world:flat,anchor,seedFace,first:flat?undefined:index,sign:1};
    } else if(flat) {
      const {seedFace}=creaseDraft;
      creaseDraft.prepared=prepareStackFold(sheet,creaseDraft.anchor,anchor,{seedFace});
      if(seedFace!==undefined) {
        const seed=sheet.tris[seedFace].map(j=>creaseDraft.prepared.distance(sheet.pos[j]));
        if(seed.every(d=>d<=1e-9)) creaseDraft.sign=-1;
      }
    } else creaseDraft.prepared=prepareCrease(sheet,sheet.uv[creaseDraft.first],sheet.uv[index]);
    previewCrease();
  } catch (error) { status.textContent=error.message; }
}

function beginFold(position,layer,event) {
  try {
    if(!flat) throw new Error('对点折需要平纸。可新建空白方纸，或试平折右边的折痕图。');
    const from=worldPoint(position,undefined,event.shiftKey);
    const anchor=view.project([...from,sheet.pos[0][2]]);
    const hit=surfaceHits(anchor)[layer]||surfaceHits(position)[layer];
    if(!hit) throw new Error('请从所选层的纸面、纸边或纸角起拖。');
    // An attraction point can be over empty space on a concave model.
    const start=length(sub(hit.pos.slice(0,2),from))<1e-6?from:hit.pos.slice(0,2);
    const seedFace=$('scope').value==='flap'?hit.i:undefined;
    gesture={mode:'fold',position,from:start,seedFace,angle:180*Number($('direction').value)*Math.sign(view.forward[2])};
    model.setPointerCapture(event.pointerId);
  } catch(error) { status.textContent=error.message; }
}

function dragFold(event,commit) {
  const g=gesture;
  const p=local(event,model);
  creaseDraft=undefined;foldCursor=undefined;
  try {
    if(length(sub(p,g.position))<4) {
      if(commit) status.textContent='按住纸角，拖到想对齐的位置再松手。';
      return;
    }
    const to=worldPoint(p,g.from,event.shiftKey);
    const [a,b]=bisector(g.from,to);
    const prepared=prepareStackFold(sheet,a,b,{seedFace:g.seedFace});
    const result=prepared.fold(g.angle,1,commit);
    if(commit) {
      const before=state();sheet=result;useCurrent();
      $('layer').value='0';
      change(before,'已折平。右侧已同步山谷，点「复制并展开」可保留这个版本。');
    } else {
      creaseDraft={world:true,from:g.from,to,prepared,preview:result};
      status.textContent='松手折平，按 Esc 放弃。右图显示预览折线。';
    }
  } catch(error) { status.textContent=error.message; }
  finally { updateCreaseControls();render(); }
}

function showSource(position,depth,sourceUV) {
  const hits=surfaceHits(position);
  if(sourceUV) {
    const i=hits.findIndex(h=>length(sub(h.uv,sourceUV))<1e-5);
    if(i<0) {status.textContent='这里接近侧立的纸面，请转动视角再查。';return;}
    depth=i;
  }
  const pick=hits[depth];
  if(!pick) {
    status.textContent=hits.length?'这里有 '+hits.length+' 层，请切换拾取层。':'请点击纸面或展开图。';
    return;
  }
  while($('layer').options.length<hits.length) {
    const n=$('layer').options.length;
    $('layer').add(new Option('第 '+(n+1)+' 层',String(n)));
  }
  $('layer').value=String(depth);
  $('depth-picker').hidden=false;
  $('cover-set').disabled=false;
  $('above').disabled=!depth;$('below').disabled=depth===hits.length-1;
  $('face-dot').style.background=pick.side===1?colors.front:colors.back;
  inspection={...pick,outline:patchEdges(sheet,pick.i)};
  const coords=pick.uv.map(v=>(v*100).toFixed(1)+'%').join('，');
  $('position-info').textContent='第 '+(depth+1)+' / '+hits.length+' 层 · '+(pick.side===1?'正面':'背面');
  status.textContent='原纸坐标（从左下量） '+coords+'。'+(depth?'该点被上方 '+depth+' 层遮住。':'该点在最外层。');
  render();
  return true;
}

function startGesture(event) {
  if (!view || loading || gesture || event.button>2) return;
  const position=local(event,model);
  if(event.button===1||(event.button===2&&event.ctrlKey)) {
    gesture={position,camera:{...camera},mode:'pan'};
    model.setPointerCapture(event.pointerId);event.preventDefault();return;
  }
  if (mode==='orbit'||event.button===2||event.altKey) {
    gesture={position, camera:{...camera}, mode:'orbit'};
    model.setPointerCapture(event.pointerId);
    return;
  }
  const layer=+$('layer').value;
  if(surfaceDrawn!==(creaseDraft?.preview||sheet)) paintModel();
  if(mode==='fold'){beginFold(position,layer,event);return;}
  if(mode==='inspect'){showSource(position,layer);return;}
  const i=mode==='sharp'?pickEdge(position,layer):hit(position,layer);
  if(i===undefined) {
    status.textContent=mode==='sharp'?'请靠近所选纸层的纸边或纸角。':
      layer?'这里没有所选层。换回最上层或换一个重叠处。':'请从纸面上开始操作。';
    return;
  }
  if(mode==='crease'){chooseCreasePoint(position,i,layer,event.shiftKey);return;}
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
  let wedge;
  if(mode==='sharp') {
    try {wedge=prepareTip(sheet,center,tipWidth);sheet=wedge.sheet;}
    catch(error){status.textContent=error.message;return;}
  }
  const radius=mode==='grab'?.18+.11*plasticity:
    mode==='twist'?.24:mode==='press'?.185:mode==='tuck'?.12:.15;
  const group=wedge?.group||[];
  if(!wedge) sheet.uv.forEach((uv,j)=>{
    if(sheet.pins.has(j)) return;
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
  let contact;
  try {contact=prepareContact(sheet,{mode,center,i,group,view});}
  catch(error){status.textContent=error.message;return;}
  gesture={mode,position,before,center,i,target,tip,wedge,group,anchors,contact,targets:new Map(),
    original:sheet.pos.map(p=>p.slice()),moved:false};
  model.setPointerCapture(event.pointerId);
}

function dragGesture(event, force=false) {
  const g=gesture;
  if (!g) return;
  if(g.mode==='fold'){dragFold(event,false);return;}
  const current=local(event,model),dx=current[0]-g.position[0],dy=current[1]-g.position[1];
  if(g.mode==='pan') {
    camera.center=add(g.camera.center,add(scale(view.right,-dx/view.size),scale(view.up,dy/view.size)));
    renderModel();return;
  }
  if(g.mode==='orbit') {
    camera.yaw=g.camera.yaw+dx*.008;
    camera.pitch=clamp(g.camera.pitch+dy*.008,-Math.PI,Math.PI);
    renderModel();
    return;
  }
  if (!force && Math.hypot(dx,dy)<3 && !g.moved) return;
  if (!force&&g.last?.[0]===dx&&g.last[1]===dy&&g.last[2]===event.shiftKey) return;
  g.last=[dx,dy,event.shiftKey];
  g.moved=true;
  if(g.stackResult==='stopped'||g.stackResult==='blocked') {
    g.stackResult=undefined;
    status.textContent=hints[g.mode];
  }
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
  if (g.mode==='twist') { spin=clamp(dx/51,-2.2,2.2);delta=scale(view.forward,.045); }
  if(g.contact){g.contact.apply(delta);renderModel();return;}
  const handles = new Map(g.anchors);
  for (const [index,weight] of g.group) {
    const old=g.original[index];
    const turned=spin?rotate(old,origin,view.forward,spin*weight):old;
    const goal=add(turned,scale(delta,weight));
    let follow=.61;
    if(isPull(g.mode)) follow=g.wedge||index===g.center?1:.83;
    if (!handles.has(index)) handles.set(index,mix(sheet.pos[index],goal,follow));
  }
  g.stackResult=undefined;
  if(g.wedge&&plasticity===1) {
    // Drive only the two tip panels. Recompute passive layers from the
    // drag origin so reversing direction leaves no preview dents.
    const previous=sheet.pos;
    sheet.pos=g.original.slice();
    for(const [i,target] of handles) sheet.pos[i]=target;
    g.stackResult=guardMotion(sheet,previous,handles,g.anchors);
    if(g.stackResult==='stopped') status.textContent='纸面已接触。向回拖动可以重新拉开。';
    renderModel();return;
  }
  // Subdivide large pointer jumps so contact can react between positions.
  const distance=Math.max(0,...g.group.map(([i])=>length(sub(handles.get(i),g.targets.get(i)||g.original[i]))));
  const steps=clamp(Math.ceil(distance/.095),1,5);
  for(let step=1;step<=steps;step++) {
    const staged=new Map(g.anchors);
    for(const [i,target] of handles) staged.set(i,mix(g.targets.get(i)||g.original[i],target,step/steps));
    const iterations=step===steps?(g.tip?12:8):4;
    const result=sheet.relax(staged,iterations,softness,true,stretch,plasticity,g.anchors);
    if(result) g.stackResult=result;
    if(result==='blocked'||result==='stopped') break;
  }
  if(!g.wedge&&['grab','press','pinch','lift'].includes(g.mode)) {
    const beforeRepair=sheet.pos.slice();
    const repaired=repairFoldovers(sheet,{reference:g.original,locked:[g.center,...g.anchors.keys()]});
    if(g.mode==='grab'&&!g.tip) {
      g.limited=repaired.remaining>0&&limitFoldovers(sheet,g.original,g.lastSafe);
    }
    // Changing XY changes the overlap polygons, even if all heights
    // survive the local foldover correction unchanged.
    if(repaired.moved||g.limited) {
      const result=guardMotion(sheet,beforeRepair,handles,g.anchors);
      if(result) g.stackResult=result;
    }
    if(g.mode==='grab'&&!g.tip) g.lastSafe=sheet.pos.map(p=>p.slice());
  }
  g.targets=new Map([...handles.keys()].map(i=>[i,sheet.pos[i].slice()]));
  if(g.stackResult==='stopped') status.textContent='纸面已接触。向回拖动可以重新拉开。';
  renderModel();
}

function finishGesture(event) {
  const g=gesture;
  if (!g) return;
  cancelAnimationFrame(dragFrame);
  dragFrame=0;
  if(g.mode==='fold') {
    if(event.type!=='pointercancel') dragFold(event,true);
    gesture=undefined;creaseDraft=undefined;updateCreaseControls();render();return;
  }
  if(event.type==='pointercancel') {
    if(g.before) restore(g.before);
    gesture=undefined;render();return;
  }
  if(g.mode==='tuck') dragGesture(event,true);
  else {
    dragGesture(event);
    if(!g.moved&&['press','lift','pinch'].includes(g.mode)) for(let step=0;step<4;step++) dragGesture(event,true);
  }
  if(g.mode==='orbit'&&inspection) {
    const p=inspection.pos,uv=inspection.uv;
    paintModel();showSource(view.project(p),0,uv);
  }
  // An entirely blocked drag must not record bend memory, commit the
  // temporary tip mesh or consume an undo step.
  if(g.moved&&(g.stackResult==='stopped'||g.stackResult==='blocked')&&
      sheet.pos.every((p,i)=>p.every((x,k)=>Math.abs(x-g.original[i][k])<1e-12))) {
    sheet=new Sheet(g.before.sheet);
    gesture=undefined;
    status.textContent='纸面已接触，原造型未变。可先挑开纸层，或换方向拖动。';
    render();return;
  }
  if(g.wedge&&!g.moved) sheet=new Sheet(g.before.sheet);
  if (g.before&&g.moved) {
    sheet.setShape(plasticity,g.original);
    const rebound=Math.round(14*(1-plasticity));
    if(rebound&&!g.contact) {
      const result=sheet.relax(g.anchors,rebound,softness,true,stretch,0,g.anchors);
      if(result) g.stackResult=result;
      const beforeRepair=sheet.pos.slice();
      const repaired=!g.wedge&&g.mode!=='twist'&&repairFoldovers(sheet,{reference:g.original});
      const limited=g.lastSafe&&limitFoldovers(sheet,g.original,g.lastSafe);
      if(repaired?.moved||limited) {
        const guard=guardMotion(sheet,beforeRepair,g.anchors,g.anchors);
        if(guard) g.stackResult=guard;
      }
    }
    sheet.remember(.29-softness*.12);
    if(g.wedge) for(const e of sheet.edges) {
      if(Math.abs(e.angle||0)>.40&&g.wedge.onRidge(sheet.uv[e.a])&&g.wedge.onRidge(sheet.uv[e.b])) e.ridge=true;
    }
    if (g.mode==='tuck'||g.mode==='pinch') firstPick=undefined;
    useCurrent();
    fitIfClipped();
    change(g.before,g.contact?.message||(g.stackResult==='blocked'?'纸层互相挡住，已停在上一个位置。请先挑开或解除固定。':
      g.stackResult==='stopped'?'纸面已接触，已停在穿插前。可先挑开纸层，或换方向拖动。':
      g.limited?'已停在纸面即将翻穿的位置。要翻面，请用对点折或锐折。':
      g.stackResult==='contact'?'已保持纸层顺序。可用「查纸层」查看重叠位置。':
      g.mode==='sharp'?'两片尖面已定形。拉尖会拉伸纸面，展开痕迹只供描线参考。':'已定形。可以继续揉纸，或复制并展开查看痕迹。'));
  }
  gesture=undefined;
  render();
}

function tracePoint(event, origin, raw=false) {
  const [x,y]=local(event,trace),{size,x:left,y:top}=traceView;
  return snapPoint([(x-left)/size,1-(y-top)/size],origin,chosen()?.lines,{
    mode:raw||mode==='inspect'||event.shiftKey?'none':$('snap').value,div:+$('grid').value,tolerance:9/size
  });
}

function checkCP() {
  if(!chosen()||isLive()) return;
  checks=inspectPattern(chosen().lines);issueIndex=0;
  const issues=checks.issues;
  status.textContent=issues.length?'标出了 '+issues.length+' 处需要核对的折线。点击图下方的提示逐个查看。':
    '未发现局部山谷或角度冲突。点击「试平折」继续检查层序。';
  updateTraceState();render();
  return issues;
}
$('issue').onclick=()=>{
  issueIndex=(issueIndex+1)%checks.issues.length;
  updateTraceState();render();
};
$('check').onclick=checkCP;
function busy(value) {
  loading=value;
  $('open-file').disabled=value;
  $('save-project').disabled=value;
  $('projects').disabled=value;
  document.querySelector('.workspace').inert=value;
  updateTraceState();
}
$('solve').onclick=async()=>{
  if(loading||gesture||!chosen()||isLive())return;
  const issues=checkCP();
  if(issues.some(i=>i.kind!=='unassigned')) {
    issueIndex=issues.findIndex(i=>i.kind!=='unassigned');updateTraceState();
    status.textContent='请先修正标出的折线。左侧试作保持原样。';return;
  }
  const before=state(),doc=chosen();
  busy(true);
  status.textContent='正在检查平折层序…';
  try {
    const result=await foldPattern(doc.lines);
    if(version===currentId&&!snapshot(doc.lines)) return;
    sheet=result.sheet;name=doc.name+' · 试平折';
    if(doc.unfoldedOnly) {
      doc.sheet=sheet.data();doc.candidates=sheet.candidates();delete doc.unfoldedOnly;
    }
    creaseDraft=undefined;clearTransient();$('layer').value='0';
    change(before,'已找到一组静态层序，最厚处 '+result.peakLayers+' 层。'+
      (issues.length?'待定线保留原标记。':'')+'连续折法和实纸仍需验证。');
    setMode('fold');planView();
  } catch(error) { status.textContent=error.message; }
  finally { busy(false); }
};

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

const drawTypes=['M','V','U'];
function editCP(edit,message) {
  try {
    const old=chosen().lines,lines=edit(old);
    if(JSON.stringify(old)===JSON.stringify(lines)) {status.textContent='折线没有变化。';return;}
    const before=state(),doc=editable();
    if(!doc) return;
    doc.lines=lines;
    hoveredLine=undefined;checks=undefined;
    change(before,message);
  } catch(error) {status.textContent=error.message;}
}

function zoomTrace(ratio,anchor) {
  const {width,height}=trace.getBoundingClientRect();
  const [x,y]=anchor||[width/2,height/2];
  const scale=clamp(traceZoom*ratio,1,20),r=scale/traceZoom;
  offsetX=offsetX*r+(x-width/2)*(1-r);
  offsetY=offsetY*r+(y-height/2)*(1-r);
  traceZoom=scale;
  $('trace-home').textContent=Math.round(traceZoom*100)+'%';
  traceCursor=undefined;paintTrace();
}
$('trace-home').onclick=()=>zoomTrace(0);
$('trace-in').onclick=()=>zoomTrace(1.5);
$('trace-out').onclick=()=>zoomTrace(1/1.5);
trace.addEventListener('wheel',event=>{
  event.preventDefault();
  if(!traceGesture) zoomTrace(Math.exp(-event.deltaY*.0018),local(event,trace));
},{passive:false});
trace.addEventListener('contextmenu',event=>event.preventDefault());
$('mirror').onchange=event=>{
  const axis=event.target.value;event.target.value='';
  if(!axis||isLive()||!chosen())return;
  editCP(lines=>mirrorLines(lines,axis),'已补齐镜像折线，可用 Ctrl+Z 整体撤销。');
};

trace.addEventListener('pointerdown',event=>{
  if (loading||gesture||!traceView||creaseDraft?.prepared) return;
  const [x,y]=local(event,trace),v=traceView;
  if(event.button===1||event.button===2||event.altKey) {
    traceGesture={pan:[x-offsetX,y-offsetY]};
    trace.setPointerCapture(event.pointerId);event.preventDefault();return;
  }
  if(event.button!==0||x<v.x-7||x>v.x+v.size+7||y<v.y-7||y>v.y+v.size+7) return;
  if(mode==='inspect') {
    const uv=tracePoint(event);
    const result=locateMaterial(sheet,uv);
    if(result) showSource(view.project(result.pos),0,uv);
    return;
  }
  const doc=chosen();
  if(!doc) return;
  if(['erase','split','flip'].includes(traceType)) {
    const i=nearestTrace(event);
    if(i===undefined) {status.textContent='请点在需要修改的折线上。';return;}
    if(traceType==='erase') editCP(lines=>lines.filter((_,j)=>j!==i),'已擦除描线。');
    if(traceType==='flip') editCP(lines=>flipLine(lines,i),'已翻转这一段的山谷。');
    if(traceType==='split') editCP(lines=>splitLine(lines,i,tracePoint(event)),'已分成两段，可分别修改山谷。');
    return;
  }
  const a=traceType==='move'?nearestNode(doc.lines,tracePoint(event,null,true),12/v.size):tracePoint(event);
  if(!a){status.textContent='请从折线端点或交点开始拖动。';return;}
  traceGesture={a};trace.setPointerCapture(event.pointerId);
});
trace.addEventListener('pointermove',event=>{
  if(!traceView||loading) return;
  if(traceGesture?.pan) {
    [offsetX,offsetY]=sub(local(event,trace),traceGesture.pan);paintTrace();return;
  }
  if(isLive()||!chosen())return;
  if(['erase','flip','split'].includes(traceType)) hoveredLine=nearestTrace(event);
  const doc=chosen();
  traceCursor=traceType==='move'&&!traceGesture?
    nearestNode(doc.lines,tracePoint(event,null,true),12/traceView.size):tracePoint(event,traceGesture?.a);
  if(traceGesture) {
    traceGesture.b=traceCursor;
    if(traceType==='move') {
      try {traceGesture.preview=moveNode(doc.lines,traceGesture.a,traceCursor);}
      catch {traceGesture.preview=undefined;}
    }
  }
  paintTrace();
});
trace.addEventListener('pointerup',event=>{
  const g=traceGesture;traceGesture=undefined;
  if(!g||g.pan||!chosen()||isLive())return;
  const a=g.a,b=tracePoint(event,a);
  if(traceType==='move') editCP(lines=>moveNode(lines,a,b),'已移动节点，连接的折线已同步。');
  else if(length(sub(a,b))>.00001) {
    editCP(lines=>addLine(lines,{a,b,type:traceType}),'已添加折痕。');
  } else {
    const i=nearestTrace(event);
    if(i!==undefined) editCP(lines=>lines.map((l,j)=>j===i?{...l,type:traceType}:l),'已更改这条折线的山谷标记。');
  }
  render();
});
trace.addEventListener('pointercancel',()=>{traceGesture=undefined;render();});
trace.addEventListener('pointerleave',()=>{hoveredLine=undefined;traceCursor=undefined;render();});

model.addEventListener('pointerdown',startGesture);
model.addEventListener('pointermove',event=>{
  if (!gesture && (!(mode==='sharp'||flat&&(mode==='fold'||mode==='crease'))||!view)) return;
  cancelAnimationFrame(dragFrame);
  dragFrame=requestAnimationFrame(()=>{
    dragFrame=0;
    if(gesture) dragGesture(event);
    else if((mode==='fold'||mode==='crease')&&flat&&!creaseDraft?.prepared) {
      try {foldCursor=worldPoint(local(event,model),creaseDraft?.anchor,event.shiftKey);}
      catch {foldCursor=undefined;}
      renderModel();
    } else if(mode==='sharp'&&view) {
      const next=pickEdge(local(event,model),+$('layer').value);
      if(next!==hoverEdge){hoverEdge=next;renderModel();}
    }
  });
});
model.addEventListener('pointerleave',()=>{
  if(!gesture){cancelAnimationFrame(dragFrame);dragFrame=0;hoverEdge=undefined;foldCursor=undefined;renderModel();}
});
model.addEventListener('pointerup',finishGesture);
model.addEventListener('pointercancel',finishGesture);
model.addEventListener('contextmenu',event=>event.preventDefault());
model.addEventListener('wheel',event=>{
  event.preventDefault();if(!gesture) zoom(Math.exp(-event.deltaY*.0013),local(event,model));
},{passive:false});

function zoom(amount,position) {
  const next=clamp(camera.zoom*amount,.3,12);
  if(position&&view) {
    const [x,y]=sub(position,view.mid);
    const offset=add(scale(view.right,x),scale(view.up,-y));
    camera.center=add(camera.center,scale(offset,(1-camera.zoom/next)/view.size));
  }
  camera.zoom=next;hoverEdge=undefined;foldCursor=undefined;renderModel();
}
$('zoom-out').onclick=()=>zoom(1/1.18);
$('zoom-in').onclick=()=>zoom(1.18);
function fitIfClipped() {
  // Reframe only on release, so the paper stays under the pointer during a drag.
  if(!view) return;
  const pts=sheet.pos.map(view.project), [w,h]=[model.clientWidth,model.clientHeight];
  if(pts.every(([x,y])=>x>9&&y>9&&x<w-9&&y<h-9)) return;
  const extent=[view.right,view.up].map(axis=>{
    const values=sheet.pos.map(p=>dot(sub(p,camera.center),axis));
    const lo=Math.min(...values),hi=Math.max(...values);
    camera.center=add(camera.center,scale(axis,(lo+hi)/2));
    return Math.max(hi-lo,.01);
  });
  camera.zoom=Math.min(camera.zoom,.88*Math.min(w/extent[0],h/extent[1])/(.67*Math.min(w,h)));
}

function planView(back=false) {
  const box=[0,1,2].map(k=>{
    const values=sheet.pos.map(p=>p[k]);
    return [Math.min(...values),Math.max(...values)];
  });
  const center=box.map(([a,b])=>(a+b)/2);
  const span=Math.max(...box.slice(0,2).map(([a,b])=>b-a));
  Object.assign(camera,{yaw:back?Math.PI:0,pitch:back?Math.PI:0,center,zoom:clamp(1.16/span,.3,8)});
  foldCursor=undefined;hoverEdge=undefined;renderModel();
  if(inspection) {paintModel();showSource(view.project(inspection.pos),0,inspection.uv);}
}
$('plan-view').onclick=()=>planView();
$('back-view').onclick=()=>planView(true);
$('reset-camera').onclick=()=>{Object.assign(camera,cameraHome);hoverEdge=undefined;foldCursor=undefined;renderModel();};
$('scope').onchange=updateCreaseControls;
$('layer').onchange=()=>{
  hoverEdge=undefined;
  if(inspection) showSource(view.project(inspection.pos),+$('layer').value);
  renderModel();
};
for (const [id,step] of [['above',-1],['below',1]]) $(id).onclick=()=>{
  if(inspection) showSource(view.project(inspection.pos),Number($('layer').value)+step);
};
$('snapshot').onclick=()=>{
  if(loading||gesture)return;
  if(creaseDraft?.prepared){status.textContent='请先定折，再复制并展开。';return;}
  const before=state();
  const item=snapshot();
  if(item) {
    if(mode==='inspect') setMode(flat?'fold':'grab');
    checks=undefined;
    change(before,item.lines.length?'已将 '+item.lines.length+' 条折线和山谷写入展开副本，可直接编辑。':'展开副本已保留。右侧可描折痕。');
  }
};
$('manage-copy').onclick=()=>{
  if(!chosen()||version===currentId)return;
  const box=$('copy-dialog');
  $('copy-name').value=chosen().name;box.returnValue='';box.showModal();$('copy-name').select();
};
$('copy-dialog').onclose=event=>{
  const action=event.target.returnValue;
  if(!chosen()||version===currentId)return;
  if(action==='save') {
    const next=$('copy-name').value.trim();
    if(!next||next===chosen().name)return;
    if(models.some(v=>v.name===next)){status.textContent='副本名称重复，请换一个名字。';return;}
    const before=state();chosen().name=next;change(before,'已更新副本名。');
  } else if(action==='remove') {
    const before=state();
    models=models.filter(v=>v.id!==version);useCurrent();
    change(before,'已移除副本。按 Ctrl+Z 可恢复。');
  }
};
$('versions').onchange=event=>{
  version=event.target.value;traceGesture=undefined;checks=undefined;
  updateControls();render();persist();
};
$('restore-model').onclick=()=>{
  const item=chosen();
  if(!item||item.id===currentId||loading||gesture)return;
  const before=state();
  sheet=new Sheet(structuredClone(item.sheet));
  creaseDraft=undefined;
  name=item.name;
  if(item.colors) colors={...item.colors};
  if(item.softness!==undefined) softness=clamp(item.softness,.05,.98);
  if(Number.isFinite(item.stretch)) stretch=clamp(item.stretch,0,.12);
  if(Number.isFinite(item.plasticity)) plasticity=clamp(item.plasticity,0,1);
  clearTransient();$('layer').value='0';
  change(before,'已恢复这个副本的立体试作。');
  if(flat) planView();else Object.assign(camera,cameraHome);
};
$('stabilize').onchange=()=>{
  status.textContent=$('stabilize').checked?'按连续纸面保持遮挡，真实翻边仍可见。':'正在对照原始网格深度。相穿的纸面可能出现反色碎片。';
  inspection=undefined;$('depth-picker').hidden=true;updateCreaseControls();render();
};
$('stack-check').onclick=()=>{
  if(gesture||loading||mode!=='inspect') return;
  const report=inspectStack(sheet);
  if(!report) {
    const {crossed,first}=inspectIntersections(sheet);
    $('stack-repair').hidden=true;
    if(!crossed) {
      status.textContent='未发现立体纸面相互穿过。完全贴合的纸层和折边接触不计入。';
      return;
    }
    const {from,to,t}=first;
    const pos=mix(sheet.pos[from],sheet.pos[to],t),uv=mix(sheet.uv[from],sheet.uv[to],t);
    inspection=undefined;
    $('depth-picker').hidden=true;
    $('cover-set').disabled=true;
    $('position-info').textContent='';
    paintModel();
    const located=showSource(view.project(pos),0,uv);
    const coords=uv.map(v=>(v*100).toFixed(1)+'%').join('，');
    status.textContent='发现 '+crossed+' 对立体三角面相穿。首处原纸坐标（从左下量） '+coords+'。'+
      (located?'可撤销最近的动作，或换个角度将纸拉开。':'请转动视角再检查。');
    render();
    return;
  }
  $('stack-repair').hidden=!report.crossed;
  if(!report.crossed) {
    status.textContent=report.pairs?'按已有层序检查了 '+report.pairs+' 对重叠三角面，未发现上下颠倒。':'当前没有不同层级的纸面重叠。';
    return;
  }
  const {triangle,weights}=report.worst;
  const pos=interpolate(sheet.pos,triangle,weights),uv=interpolate(sheet.uv,triangle,weights);
  paintModel();
  showSource(view.project(pos),0,uv);
  status.textContent=report.crossed+' 对重叠三角面上下颠倒，最大穿入深度约为纸宽的 '+
    (-report.minimum*100).toPrecision(3)+'%。修复会调整纸层高度，可撤销。';
};
$('stack-repair').onclick=()=>{
  if(gesture||loading||mode!=='inspect'||!orderedStack(sheet)) return;
  const before=state();
  if(resolveStack(sheet,before.sheet.pos)!=='contact'||inspectStack(sheet).crossed) {
    sheet.pos=before.sheet.pos;
    status.textContent='无法在当前固定点和折边限制下修复，已保留原造型。';
    return;
  }
  sheet.setShape(1,before.sheet.pos);
  clearTransient();useCurrent();
  change(before,'已按保存的层序调整纸层高度，复查未发现上下颠倒。可按 Ctrl+Z 撤销。');
};
$('cover-set').onclick=()=>{
  if(!inspection||gesture||loading)return;
  const before=state();
  sheet.cover={face:inspection.i,forward:view.forward.slice()};
  $('stabilize').checked=true;
  const pos=inspection.pos;
  change(before,'已让选定纸面在当前侧优先显示。仅影响重叠处的预览，未移动纸张。');
  paintModel();showSource(view.project(pos),0);
  status.textContent='已让选定纸面在当前侧优先显示。仅影响重叠处的预览，未移动纸张。';
};
$('cover-clear').onclick=()=>{
  if(!sheet.cover||gesture||loading)return;
  const before=state();sheet.cover=undefined;
  inspection=undefined;$('depth-picker').hidden=true;
  change(before,'已恢复自动遮挡。');
};
$('repair').onclick=()=>{
  if(gesture||loading||creaseDraft?.prepared)return;
  const before=state();
  const {detected,remaining,moved}=repairFoldovers(sheet);
  if(!moved) {
    status.textContent=detected?'受纸边或固定点限制。可以在「查纸层」指定优先显示的纸面。':
      '没有发现可修复的局部折返。若仍有穿插，可在「查纸层」指定优先显示的纸面。';
    return;
  }
  if(['blocked','stopped'].includes(guardMotion(sheet,before.sheet.pos))) {
    sheet.pos=before.sheet.pos;
    status.textContent='修复会让相邻纸层穿插，已保留原造型。请先挑开纸层。';
    return;
  }
  sheet.setShape(1,before.sheet.pos);
  sheet.remember(.2,true);
  clearTransient();useCurrent();$('stabilize').checked=true;
  change(before,'已调整 '+moved+' 个网格点，剩余 '+remaining+' 个疑似折返。可按 Ctrl+Z 撤销。');
};
$('clear-pins').onclick=()=>{
  const before=state();sheet.pins.clear();creaseDraft=undefined;change(before,'已解除全部固定点。');
};
$('new-sheet').onclick=()=>{
  if(loading||gesture)return;
  const before=state(), kind=$('start').value;
  sheet=example(kind);name=names[kind];clearTransient();creaseDraft=undefined;
  $('layer').value='0';$('scope').value='stack';$('direction').value='1';
  if(['ridge','stack','wings'].includes(kind)&&models.length<30) snapshot();
  else useCurrent();
  if(isStackFlat(sheet)) planView();else Object.assign(camera,cameraHome);
  if(mode==='inspect'||mode==='orbit') setMode('grab');
  change(before,'已换纸。此前的展开副本仍可切换查看。');
  if(flat) setMode('fold');
};
$('soften').onclick=()=>{
  if(loading||gesture)return;
  creaseDraft=undefined;
  clearTransient();$('position-info').textContent='';
  const before=state();
  const result=sheet.soften(softness*1.85);
  if(result==='blocked') {
    status.textContent='纸层贴得太紧，已保留原造型。请先挑开纸层。';
    return;
  }
  sheet.setShape(plasticity,before.sheet.pos);useCurrent();
  change(before,result==='stopped'?'纸面已接触，已限制揉软幅度。':'已揉软纸张。可在展开副本中关闭或查看这些细痕。');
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
  if(which==='fold'&&!flat) {
    status.textContent='当前纸面已经立起或拉伸。对点折可从空白方纸、双层对折或试平折结果开始。';return;
  }
  if(which!==mode) creaseDraft=undefined;
  mode=which;firstPick=undefined;hoverEdge=undefined;foldCursor=undefined;
  inspection=undefined;traceGesture=undefined;$('depth-picker').hidden=true;
  model.toggleAttribute('data-precise',['crease','inspect'].includes(mode));
  document.querySelectorAll('[data-mode]').forEach(button=>button.setAttribute('aria-pressed',button.dataset.mode===mode));
  $('tip-options').hidden=mode!=='sharp';
  $('tool-hint').textContent=hints[mode];render();
  updateCreaseControls();
}
$('presets').onchange=event=>{
  const key=event.target.value;event.target.value='';
  if(!key||!flat||gesture) return;
  try {
    const x=sheet.pos.map(p=>p[0]),y=sheet.pos.map(p=>p[1]);
    const l=Math.min(...x),r=Math.max(...x),b=Math.min(...y),t=Math.max(...y);
    let a=[l,b],end,sign=1;
    if(key.startsWith('x')) {
      const offset=l+(r-l)/Number(key[1]);a=[offset,b];end=[offset,t];
    } else if(key.startsWith('y')) {
      const offset=b+(t-b)/Number(key[1]);a=[l,offset];end=[r,offset];sign=-1;
    } else if(key==='rise') end=[r,t];
    else if(key==='fall') {a=[l,t];end=[r,b];}
    else {
      const angle=key==='22'?Math.PI/8:3*Math.PI/8;
      end=[l+Math.cos(angle),b+Math.sin(angle)];
      sign=key==='22'?-1:1;
    }
    const prepared=prepareStackFold(sheet,a,end);
    setMode('crease');$('scope').value='stack';
    $('crease-angle').value=180*Math.sign(view.forward[2]||1);
    creaseDraft={prepared,world:true,sign};
    previewCrease();
  } catch(error) {status.textContent=error.message;}
};
$('crease-reverse').onclick=()=>{
  $('crease-angle').value=-Number($('crease-angle').value)||180;
  previewCrease();
};
$('crease-angle').oninput=previewCrease;
$('crease-side').onclick=()=>{
  if(creaseDraft?.prepared){creaseDraft.sign*=-1;previewCrease();}
};
$('crease-cancel').onclick=()=>{creaseDraft=undefined;previewCrease();};
$('crease-apply').onclick=()=>{
  if(!creaseDraft?.prepared||loading||gesture)return;
  const before=state();
  try {sheet=creaseDraft.prepared.fold(Number($('crease-angle').value),creaseDraft.sign,true);}
  catch(error){status.textContent=error.message;return;}
  creaseDraft=undefined;
  $('layer').value='0';
  useCurrent();
  change(before,'已定折，右侧已更新原纸折线。');
};
$('tools').onclick=event=>setMode(event.target.closest('[data-mode]')?.dataset.mode);
$('fold-tools').onclick=event=>{
  const next=event.target.closest('[data-mode]')?.dataset.mode;
  setMode(next==='inspect'&&mode===next?(flat?'fold':'grab'):next);
};
$('trace-tools').onclick=event=>{
  const button=event.target.closest('[data-type]');
  if(!button)return;
  traceType=button.dataset.type;hoveredLine=undefined;traceCursor=undefined;traceGesture=undefined;
  status.textContent=({move:'拖动一个端点或交点，折线会跟着走。纸边上的点沿边滑动。',flip:'点击折线切换山谷。',split:'点击线段中间将其分开，随后可逐段更改山谷。',erase:'点击要删除的折线。'})[traceType]||'拖动描线，单击已有线改线型。滚轮放大，右键平移。';
  document.querySelectorAll('[data-type]').forEach(item=>item.setAttribute('aria-pressed',item===button));
  render();
};
document.addEventListener('keydown',event=>{
  if(loading||document.querySelector('dialog[open]'))return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();$('save-project').click();return;}
  if(event.key==='Escape'){
    if(gesture?.mode==='fold') {gesture=undefined;cancelAnimationFrame(dragFrame);}
    firstPick=undefined;traceGesture=undefined;creaseDraft=undefined;checks=undefined;
    if(mode==='inspect') setMode(flat?'fold':'grab');
    updateCreaseControls();render();status.textContent='已取消。';return;
  }
  if(event.key==='Enter'&&mode==='crease'&&creaseDraft?.preview&&!event.target.matches('button')){
    event.preventDefault();$('crease-apply').click();return;
  }
  if(mode==='inspect'&&inspection&&['ArrowUp','ArrowDown'].includes(event.key)&&event.target!==$('layer')){
    event.preventDefault();$(event.key==='ArrowUp'?'above':'below').click();return;
  }
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();event.shiftKey?$('redo').click():$('undo').click();return;}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='y'){event.preventDefault();$('redo').click();return;}
  if(event.ctrlKey||event.metaKey||event.altKey||event.target.matches('input,textarea'))return;
  if(event.key.toLowerCase()==='f') setMode('fold');
  if(event.key.toLowerCase()==='i') setMode('inspect');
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
    if(format==='print') {
      const dialog=$('print-dialog');dialog.returnValue='';dialog.showModal();return;
    }
    const label=doc.name.startsWith('副本 ')?doc.name.slice(3):doc.name.replace(/[\\/:*?"<>|]/g,'_');
    download(exportPattern(format,doc.lines),'tree-zhesi-'+label+'.'+format,
      format==='svg'?'image/svg+xml':format==='fold'?'application/json':'text/plain');
    status.textContent='已导出 '+format.toUpperCase()+'。';
  } catch(error) {status.textContent=error.message||'导出失败。请检查折线。';}
};
$('print-dialog').onclose=event=>{
  if(event.target.returnValue!=='print'||!chosen())return;
  try {
    const size=Number($('print-size').value);
    const xml=new DOMParser().parseFromString(exportPattern('svg',chosen().lines),'image/svg+xml');
    const svg=xml.documentElement;
    svg.setAttribute('viewBox','0 0 400 400');
    svg.setAttribute('width',size+'mm');svg.setAttribute('height',size+'mm');
    svg.querySelector('g').setAttribute('stroke-width',.24*400/size);
    $('print-sheet').replaceChildren(svg);
    window.print();
  } catch(error) {status.textContent=error.message;}
};
window.addEventListener('afterprint',()=>$('print-sheet').replaceChildren());
$('projects').onclick=()=>library.open();
$('help').onclick=()=>$('guide').showModal();
$('open-file').onclick=()=>$('file').click();
$('file').onchange=async event=>{
  const [file]=event.target.files;
  event.target.value='';
  if(!file||loading||gesture)return;
  if(file.size>24_000_000){status.textContent='文件超过 24 MB。';return;}
  const before=state();
  busy(true);
  status.textContent='正在读取 '+file.name;
  try {
    const text=await file.text(), extension=file.name.split('.').at(-1).toLowerCase();
    if(extension==='cp'||extension==='fold') {
      if(models.length>=30) throw new Error('已有 30 个副本。请在副本旁的「•••」移除不需要的副本。');
      let imported;
      try { imported=await importPattern(text,extension); }
      catch(error) {
        // A recognizable but unsolved CP is still useful as editable linework.
        const {traces}=readPattern(text,extension);
        if(!traces.length)throw error;
        await library.backup(before,'导入前');
        clearTransient();creaseDraft=undefined;
        const draft=snapshot(traces);
        draft.name=file.name.slice(0,36);draft.candidates=[];draft.unfoldedOnly=true;
        setMode(flat?'fold':'grab');change(before);zoomTrace(0);checkCP();
        status.textContent=error.message+' 右侧已载入可编辑折线，左侧保留原试作。';
        return;
      }
      await library.backup(before,'导入前');
      sheet=imported.sheet;name=file.name;clearTransient();creaseDraft=undefined;$('layer').value='0';
      snapshot(imported.traces);
      change(before,imported.peakLayers?'已导入静态平折解，最厚处 '+imported.peakLayers+' 层。原始折线已保留。':'已导入立体折态，原始折线已保留。');
      setMode(flat?'fold':'grab');
    } else {
      const data=JSON.parse(text);validate(data);
      await library.backup(before,'导入前');restore(data,{newProject:true});change(before,'已载入工程。');
    }
    zoomTrace(0);
    if(flat) planView();else Object.assign(camera,cameraHome);
  } catch (error) { status.textContent=error.message || '导入失败。'; }
  finally { busy(false); }
};

for(let i=4;i<16;i++) $('layer').add(new Option('第 '+(i+1)+' 层',String(i)));
new ResizeObserver(render).observe(model);
new ResizeObserver(render).observe(trace);
window.addEventListener('pagehide',()=>{if(saveTimer)persist();});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&saveTimer) persist();});
busy(true);
try {
  const saved=await library.load();
  if(saved) restore(saved);else snapshot();
} catch(error) { if(!models.length)snapshot();status.textContent=error.message; }
busy(false);
updateControls();
setMode(flat?'fold':'grab');
if(flat) planView();
render();
