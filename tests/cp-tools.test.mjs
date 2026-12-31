import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectPattern, snapPoint} from '../cp-tools.js';

const line = (a,b,type='M') => ({a,b,type});
const kinds = lines => inspectPattern(lines).issues.map(i => i.kind).sort();
const center = [.5,.5], h = line([0,.5],[1,.5]);
function near(actual,expected) {
  assert.ok(Math.hypot(actual[0]-expected[0],actual[1]-expected[1]) < 1e-9,
    `got ${actual}, expected ${expected}`);
}

test('split crossings before counting mountain and valley rays', () => {
  const bad = inspectPattern([h,line([.5,0],[.5,1],'V')]);
  assert.equal(bad.vertices.length,5);
  assert.equal(bad.segments.length,4);
  assert.equal(bad.issues.length,1);
  assert.equal(bad.issues[0].kind,'maekawa');
  near(bad.issues[0].point,center);
  assert.deepEqual(kinds([h,line([.5,0],center),line([.5,1],center,'V')]),[]);
});

test('Kawasaki and Maekawa are independent tests', () => {
  const skew = [h,line([0,0],center),line(center,[1,1],'V')];
  assert.deepEqual(kinds(skew),['kawasaki']);
  assert.deepEqual(kinds([h,line([0,0],[1,1])]),['kawasaki','maekawa']);
  assert.deepEqual(kinds([line([0,0],center),line(center,[1,1],'V')]),['maekawa']);
});

test('distinguish an interior dead end, T joint and an unassigned crease', () => {
  const half = line([.5,0],center);
  assert.deepEqual(kinds([half]),['dangling']);
  assert.deepEqual(kinds([half,h]),['odd']);
  assert.deepEqual(kinds([half,h,line(center,[.5,1],'U')]),['unassigned']);
  assert.deepEqual(kinds([line([0,0],[1,1],'U')]),['unassigned']);
});

test('ignore original paper edges and auxiliary lines', () => {
  const result = inspectPattern([h,line([0,0],[0,1]),line([0,1],[1,1],'U'),
    line([.5,0],[.5,1],'F'),line([.7,0],[.7,1],'B')]);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.segments.length,1);
});

test('reversed partial duplicates do not inflate degree or hide assignment conflicts', () => {
  const middle = line([.75,.5],[.25,.5]);
  const result = inspectPattern([h,middle]);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.segments.length,3);
  const conflict = inspectPattern([h,{...middle,type:'V'}]);
  assert.equal(conflict.issues.length,1);
  assert.equal(conflict.issues[0].kind,'conflict');
  near(conflict.issues[0].point,center);
});

test('merge coordinate roundoff, preserve nearby but distinct tracks', () => {
  assert.deepEqual(kinds([line([0,.5],[.5,.5+1e-8]),line([.5+1e-8,.5],[1,.5])]),[]);
  const near = inspectPattern([h,line([0,.5001],[1,.5001],'V')]);
  assert.equal(near.vertices.length,4);
  assert.deepEqual(near.issues,[]);
  assert.deepEqual(kinds([line([0,.5],[.49999,.5]),line(center,[1,.5])]),['dangling','dangling']);
});

test('a 16-ray vertex has 22.5° sectors and needs 9:7 assignments', () => {
  const star = Array.from({length:16},(_,i) => {
    const x = Math.cos(i*Math.PI/8), y = Math.sin(i*Math.PI/8);
    const r = .5/Math.max(Math.abs(x),Math.abs(y));
    return line(center,[.5+r*x,.5+r*y],i<9?'M':'V');
  });
  assert.deepEqual(kinds(star),[]);
  star[8].type='V';
  assert.deepEqual(kinds(star),['maekawa']);
});

test('bad input is diagnosed without introducing fake vertices', () => {
  assert.deepEqual(kinds([line([0,0],[0,0]),line([0,1],[NaN,1])]),['invalid','invalid']);
});

test('export graph retains the original interior endpoint of a dangling half-diagonal', () => {
  const source = [line([0,0],center)];
  const graph = inspectPattern(source,{includeEdges:true});
  assert.equal(graph.vertices.length,5);
  assert.equal(graph.edges.length,5);
  assert.equal(graph.types.filter(t => t === 'B').length,4);
  assert.deepEqual(graph.edges[graph.types.indexOf('M')].map(i => graph.vertices[i]),[[0,0],center]);
  assert.deepEqual(graph.issues,inspectPattern(source).issues);
});

test('export graph includes split auxiliary lines and paper sides without adding fold rays', () => {
  const graph = inspectPattern([line([0,.5],[1,.5],'F'),line([.5,0],[.5,1],'V')],{includeEdges:true});
  assert.equal(graph.vertices.length,9);
  assert.equal(graph.edges.length,12);
  assert.deepEqual(graph.issues,[]);
  assert.equal(graph.types.filter(t => t === 'B').length,8);
  assert.equal(graph.types.filter(t => t === 'F').length,2);
  assert.equal(graph.types.filter(t => t === 'V').length,2);
  assert.ok(graph.edges.every(([i,j]) => i<j));
  assert.deepEqual(graph.edges,[...graph.edges].sort(([i,j],[a,b]) => i-a || j-b));
});

test('repeated explicit borders and overlapping auxiliary strokes share one edge per interval', () => {
  const {issues,edges,types} = inspectPattern([h,line([.25,.5],[.75,.5],'F'),
    line([0,0],[.5,0],'B'),line([.5,0],[1,0],'B')],{includeEdges:true});
  assert.deepEqual(issues,[]);
  assert.equal(edges.length,10);
  assert.equal(types.filter(t => t === 'B').length,7);
  assert.equal(types.filter(t => t === 'M').length,3);
});

test('nearly collinear round-tripped segments have just one shared vertex', () => {
  const a = [.4418399919,0], b = [.027626429524999996,1], p = [.23474332407499998,.4999755842];
  for (const x of [line(a,p),line(p,a)]) for (const y of [line(b,p),line(p,b)]) {
    const {vertices,segments,issues} = inspectPattern([x,y],{includeEdges:true});
    assert.equal(vertices.length,7);
    assert.equal(segments.length,2);
    assert.deepEqual(issues,[]);
  }
  const overlap = inspectPattern([h,line([0,.5],center)],{includeEdges:true});
  assert.equal(overlap.segments.length,2);
  assert.deepEqual(overlap.issues,[]);
});

test('smart snapping favors actual endpoints, crossings, center and side landmarks', () => {
  const lines = [line([.17,0],[.17,1]),line([0,.248],[1,.248],'F')];
  near(snapPoint([.169,.24],null,lines),[.17,.248]);
  near(snapPoint([.165,1],null,lines),[.17,1]);
  near(snapPoint([.493,.51],null,lines),center);
  near(snapPoint([.498,.998],null,lines),[.5,1]);
  near(snapPoint([.174,.42],null,lines),[.17,.42]);
  near(snapPoint([.049,.431],null,lines),[.049,.431]);
});

test('smart snapping builds 22.5° intersections with the paper edge and an existing crease', () => {
  const k = Math.SQRT2-1;
  near(snapPoint([.99,.419],[0,0],[]),[1,k]);
  near(snapPoint([.754,.308],[0,0],[line([.75,0],[.75,1])]),[.75,.75*k]);
  near(snapPoint([.24,.501],center,[]),[.25,.5]);
  const angled = snapPoint([.875,.25+.875*k],[0,.25],[]);
  near(angled,[.875,.25+.875*k]);
  near(snapPoint([.958,.784],center,[],{tolerance:.01}),[.958,.784]);
});

test('changing endpoint coordinates invalidates the snap cache without editing the user input', () => {
  const lines = [line([0,.28],[1,.28]),line([.24,0],[.24,1])];
  const got = snapPoint([.242,.279],null,lines);
  near(got,[.24,.28]);
  got[0] = 0;
  near(snapPoint([.242,.279],null,lines),[.24,.28]);
  lines[1].a[0] = lines[1].b[0] = .25;
  near(snapPoint([.242,.279],null,lines),[.25,.28]);
});

test('explicit modes clamp to the paper, force grid or constrain the direction', () => {
  near(snapPoint([1.2,-.1],null,[],{mode:'none'}),[1,0]);
  near(snapPoint([.19,.24],null,[],{mode:'grid',div:4}),[.25,.25]);
  const q = snapPoint([.81,.39],[0,0],[],{mode:'angle'});
  assert.ok(Math.abs(q[1]/q[0]-Math.tan(Math.PI/8)) < 1e-9);
  near(snapPoint([.99,.124],[0,0],[],{mode:'both',div:4}),[1,0]);
});
