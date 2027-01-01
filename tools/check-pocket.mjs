// Browser regression for pocket insertion and the spatial inspection UI.
//   node tools/check-pocket.mjs [path/to/chrome-or-edge] [--published]
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {withBrowser} from './browser.mjs';

await withBrowser(async ({send,evaluate,wait,frame,saved,sheet,click,nextSave,errors,work})=>{
  const status="document.querySelector('#status').textContent";
  const tool=mode=>evaluate("document.querySelector('[data-mode="+mode+"]').click()");
  // Read a real export as well as the autosave. A rejected gesture may
  // leave the last saved project intact but still change the live preview.
  async function unchanged(before,name) {
    const downloadPath=join(work,name);
    mkdirSync(downloadPath);
    await send('Page.setDownloadBehavior',{behavior:'allow',downloadPath});
    await click('save-project');
    const file=join(downloadPath,'tree-zhesi.zhesi');
    for(let i=0;i<100&&!existsSync(file);i++) await delay(25);
    assert.deepEqual(JSON.parse(readFileSync(file,'utf8')).sheet,before);
    assert.deepEqual(await sheet(),before);
  }

  // Grid point 335 is on the right edge, 331 is 20% of a side inward.
  // Plan view centres the bounding box of the sheet in its current pose.
  const tip=335,target=331;
  async function tuck(before) {
    await click('plan-view');
    await tool('tuck');
    await frame();
    const box=await evaluate("document.querySelector('#model').getBoundingClientRect().toJSON()");
    const scale=.67*1.16*Math.min(box.width,box.height);
    const ys=before.pos.map(p=>p[1]),mid=(Math.max(...ys)+Math.min(...ys))/2;
    for(const i of [tip,target]) {
      const x=box.x+box.width*.51+scale*before.pos[i][0]-(i===tip?1:0);
      const y=box.y+box.height*.51-scale*(before.pos[i][1]-mid);
      for(const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
      }
      if(i===tip) assert.match(await evaluate(status),/已选要塞入/);
    }
    return evaluate(status);
  }

  const start=await evaluate(saved);
  await evaluate("document.querySelector('#start').value='blank'");
  await click('new-sheet');
  await nextSave(start);
  const blank=await sheet();
  assert.match(await tuck(blank),/没有夹层/);
  await unchanged(blank,'no-pocket');

  const flatStamp=await evaluate(saved);
  await evaluate(`
    document.querySelector('#presets').value='y2';
    document.querySelector('#presets').dispatchEvent(new Event('change'));
    document.querySelector('#crease-side').click();
    document.querySelector('#crease-angle').value=160;
    document.querySelector('#crease-angle').dispatchEvent(new Event('input'));
    document.querySelector('#crease-apply').click();
  `);
  await nextSave(flatStamp);
  const open=await sheet(),stamp=await evaluate(saved);
  assert(Math.abs(open.pos[target][2]-.25*Math.sin(160*Math.PI/180))<1e-8);
  assert.match(await tuck(open),/塞入夹层/);
  await nextSave(stamp);
  const after=await sheet();
  assert.deepEqual(after.pos.slice(0,210),open.pos.slice(0,210));
  assert.deepEqual(after.pos[target],open.pos[target]);
  for(const k of [0,1]) assert(Math.abs(after.pos[tip][k]-open.pos[target][k])<1e-8);
  assert(after.pos[tip][2]>0&&after.pos[tip][2]<open.pos[target][2]);
  await click('undo');
  assert.deepEqual(await sheet(),open);
  await click('redo');
  assert.deepEqual(await sheet(),after);
  await click('undo');
  console.log('空白纸未误塞，160° 折面塞纸、撤销及重做通过。');

  async function load(name,edit) {
    const before=await evaluate(saved);
    await evaluate(`{
      const data=JSON.parse(localStorage.getItem('tree-zhesi-er/v1'));
      data.name='${name}';
      const p=data.sheet.pos;
      ${edit}
      const transfer=new DataTransfer(),input=document.querySelector('#file');
      transfer.items.add(new File([JSON.stringify(data)],'${name}.zhesi'));
      input.files=transfer.files;
      input.dispatchEvent(new Event('change'));
    }`);
    await wait(status+".includes('已载入工程')");
    await nextSave(before);
    return sheet();
  }

  // The pocket entrance and destination are clear, but the raised floor
  // between them blocks the moving tip at about 46% of its travel.
  const bump=await load('bump','p[123][1]=p[331][1]; p[123][2]=p[331][2]-.0095;');
  assert.match(await tuck(bump),/沿途/);
  await unchanged(bump,'blocked');
  await tool('inspect');
  assert(await evaluate("!document.querySelector('#stack-check').hidden"));
  await click('stack-check');
  assert.match(await evaluate(status),/未发现立体/);

  // Deliberately put one upper vertex below the floor. The inspector
  // should locate it on the sheet without offering a flat-order repair.
  await tool('grab');
  const damaged=await load('pierced','p[123]=[.4,-.25,0]; p[325][2]=-.03;');
  await click('plan-view');
  await tool('inspect');
  await frame();
  assert(await evaluate("document.querySelector('#depth-picker').hidden"));
  await click('stack-check');
  assert.match(await evaluate(status),/发现 [1-9]\d* 对立体三角面相穿/);
  assert(await evaluate("!document.querySelector('#depth-picker').hidden"));
  assert.match(await evaluate("document.querySelector('#position-info').textContent"),/第 \d+ \/ [2-9]\d* 层/);
  assert(await evaluate("document.querySelector('#stack-repair').hidden"));
  await unchanged(damaged,'inspected');
  console.log('受阻时纸样未改动，立体检查正确区分正常间隙与实际穿层并定位。');

  // Begin at exact contact. Click slightly off the touching tip to
  // unambiguously pick the upper triangle, then drag its closest vertex.
  await tool('grab');
  const touch=await load('contact','p[325][2]=0;');
  await click('plan-view');
  await tool('grab');
  assert.equal(await evaluate("document.querySelector('#layer').value"),'0');
  await frame();
  const box=await evaluate("document.querySelector('#model').getBoundingClientRect().toJSON()");
  const scale=.67*1.16*Math.min(box.width,box.height);
  const drag=async(type,dy)=>{
    await send('Input.dispatchMouseEvent',{type,x:box.x+box.width*.51+2,
      y:box.y+box.height*.51+scale*(dy-.25-touch.pos[325][1]),button:'left',
      buttons:type==='mouseReleased'?0:1,modifiers:8,clickCount:type==='mouseMoved'?0:1});
    await frame();
  };
  await drag('mousePressed',0);
  await drag('mouseMoved',.15);
  await drag('mouseReleased',.15);
  assert.match(await evaluate(status),/原造型未变/);
  await unchanged(touch,'touch');
  await click('undo');
  assert.deepEqual(await sheet(),damaged);
  await click('redo');
  assert.deepEqual(await sheet(),touch);
  const last=await evaluate(saved);
  await drag('mousePressed',0);
  await drag('mouseMoved',.15);
  assert.match(await evaluate(status),/已接触/);
  await drag('mouseMoved',-.10);
  await drag('mouseReleased',-.10);
  assert.doesNotMatch(await evaluate(status),/已接触|受阻/);
  await nextSave(last);
  assert((await sheet()).pos[325][2]>.09);
  assert.deepEqual(errors,[]);
  console.log('贴合后继续下压不占用撤销步骤，同一次拖动可以反向拉开。');
});
