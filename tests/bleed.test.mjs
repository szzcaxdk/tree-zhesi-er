import assert from 'node:assert/strict';
import test from 'node:test';
import {stabilize} from '../coating.js';
import {measureBleed} from './bleed-fixtures.mjs';

for (const [name,title] of [
  ['stack','alternating depth errors never change the displayed layer inside one overlap'],
  ['quarter','four intersecting layers keep the material order even where the colors agree'],
  ['legacy','a signed hinge preserves the continuous coating of an older unranked model'],
  ['coincident','a saved hinge resolves a completely flat unranked fold from both sides'],
  ['press','a local dent cannot invert the entire coating of a free-form folded sheet'],
  ['unsigned','an unmarked mountain fold preserves its order when most of the interior crosses'],
  ['detail','a folded 5% corner remains visible without exposing any other buried triangles'],
  ['crumpled','multiple dents on bent, overlapping panels preserve a deliberately turned corner'],
  ['spike','two accidentally inverted interior triangles do not leak the reverse coating'],
  ['corner','an unranked 155° corner turn on the paper border retains its reverse color']
]) {
  test(title,() => {
    for (const z of [1,-1]) {
      const result = measureBleed(name,z,stabilize);
      assert.equal(result.wrong,0,JSON.stringify(result));
      assert.equal(result.wrongOwner,0,'A visible pixel must belong to the expected layer');
      assert.equal(result.wrongPicker,0,'Picking must agree with the displayed coating');
      assert.equal(result.lost,0,'The paper silhouette must remain intact');
      if (name==='detail' && z===1) {
        assert.equal(result.flap,136);
        assert.equal(result.visibleFront-result.flap,120);
      }
      if (name==='corner' && z===1) assert.equal(result.visibleBack,453);
    }
  });
}

test('oblique camera uses the correct layer without shifting the projected outline',() => {
  for (const name of ['stack','quarter','detail']) for (const z of [1,-1]) {
    const result=measureBleed(name,z,stabilize,true);
    assert.equal(result.wrong,0,JSON.stringify(result));
    assert.equal(result.wrongOwner,0);
    assert.equal(result.wrongPicker,0);
    assert.equal(result.lost,0);
  }
});
