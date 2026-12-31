import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectPattern} from '../cp-tools.js';
import {addLine,flipLine,mirrorLines,moveNode,nearestNode,splitLine} from '../trace-editor.js';

const line = (a,b,type='M') => ({a,b,type});
const h = line([0,.5],[1,.5]);
const v = line([.5,0],[.5,1],'V');
const at = (lines,p) => lines.flatMap(l => [l.a,l.b]).filter(q =>
  Math.hypot(q[0]-p[0],q[1]-p[1]) < 1e-8).length;

test('find true joints and invalidate after in-place edits', () => {
  const lines = structuredClone([h,v]);
  assert.deepEqual(nearestNode(lines,[.504,.5],.01),[.5,.5]);
  assert.equal(nearestNode(lines,[0,0],.01),undefined);
  assert.equal(nearestNode(lines,[.35,.5],.01),undefined);
  lines[1].a[0]=lines[1].b[0]=.75;
  assert.equal(nearestNode(lines,[.5,.5],.01),undefined);
  assert.deepEqual(nearestNode(lines,[.752,.5],.01),[.75,.5]);
});

test('moving an implicit crossing splits both strokes and keeps all four assignments', () => {
  const lines = [h,v], before = structuredClone(lines);
  const out = moveNode(lines,[.5,.5],[.6,.65]);
  assert.deepEqual(lines,before);
  assert.equal(out.length,4);
  assert.equal(at(out,[.6,.65]),4);
  assert.equal(at(out,[.5,.5]),0);
  assert.deepEqual(out.map(l => l.type),['M','M','V','V']);
});

test('a moved T joint leaves its next crossing anchored and does not split unrelated strokes', () => {
  const branch = line([.25,.5],[.25,1],'V');
  const out = moveNode([h,branch,v],[.25,.5],[.3,.32]);
  assert.equal(at(out,[.3,.32]),3);
  assert.equal(out.length,5);
  assert.deepEqual(out.at(-1),v);
  assert.deepEqual(nearestNode(out,[.5,.5],.001),[.5,.5]);
});

test('interior points create nodes, boundary nodes slide along an edge', () => {
  assert.equal(at(moveNode([h],[.2,.5],[.2,.3]),[.2,.3]),2);
  assert.deepEqual(moveNode([h],[0,.5],[.12,.65]),[line([0,.65],[1,.5])]);
  const diagonal = line([0,0],[1,1]);
  assert.deepEqual(moveNode([diagonal],[0,0],[.16,.02]),[line([.16,0],[1,1])]);
  assert.throws(() => moveNode([h],[.1,.2],[.3,.4]),/端点或交点/);
  assert.throws(() => moveNode([h],[.5,.5],[1,.5]),/重合/);
});

test('new collinear strokes fill only uncovered intervals, regardless of direction', () => {
  const old = [line([.25,.5],[0,.5]), line([.75,.5],[.5,.5])];
  const out = addLine(old,h);
  assert.deepEqual(out.slice(2),[line([.25,.5],[.5,.5]),line([.75,.5],[1,.5])]);
  assert.deepEqual(addLine(out,line([1,.5],[0,.5])),out);
  assert.throws(() => addLine(old,line([.3,.5],[.9,.5],'V')),/重合/);
  assert.throws(() => addLine([],line([0,0],[1,0])),/纸边/);
});

test('one-stroke and full mirror respect centerlines and never duplicate reflected creases', () => {
  const left = line([0,0],[.5,.25],'V'), lines = [left,v];
  const a = mirrorLines(lines,'x',0);
  assert.deepEqual(a,[...lines,line([1,0],[.5,.25],'V')]);
  assert.deepEqual(mirrorLines(lines,'x'),a);
  assert.deepEqual(mirrorLines(a,'x'),a);
  const b = mirrorLines(a,'y');
  assert.equal(b.length,5);
  assert.deepEqual(mirrorLines(b,'y'),b);
  assert.equal(inspectPattern(b).issues.filter(i => i.kind==='conflict').length,0);
});

test('conflicting mirror and move edits fail atomically even if an overlap occurs last', () => {
  const input = [line([0,0],[.25,.25]),line([1,0],[.875,.125],'V')];
  const before = structuredClone(input);
  assert.throws(() => mirrorLines(input,'x'),/重合/);
  assert.deepEqual(input,before);
  const a = line([.25,.25],[.75,.25]), b = line([.25,.25],[.25,.5],'V');
  assert.throws(() => moveNode([a,b],[.75,.25],[.25,.75]),/重合/);
  assert.throws(() => moveNode([b,a],[.75,.25],[.25,.75]),/重合/);
});

test('split projects onto the chosen stroke and flip changes only that segment', () => {
  const lines = splitLine([h,v],0,[.25,.53]);
  assert.deepEqual(lines,[line([0,.5],[.25,.5]),line([.25,.5],[1,.5]),v]);
  const out = flipLine(lines,1);
  assert.deepEqual(out.map(l => l.type),['M','V','V']);
  assert.deepEqual(flipLine(out,1),lines);
  assert.equal(at(splitLine([h],0),[.5,.5]),2);
  assert.throws(() => splitLine([h],0,[1,.5]),/端点之间/);
  assert.throws(() => flipLine([{...h,type:'U'}],0),/先给/);
  assert.throws(() => flipLine([],0),/选中/);
});
