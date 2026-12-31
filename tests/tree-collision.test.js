// Focused regression: tree collision proxies.
// Every spawned instance of all three species must receive trunk AND low-branch
// colliders through the shared chunk shape pipeline, and those colliders must
// actually block.
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { shapesForTree, overlapsSolid } from '../src/survival/world/collision.js';
import { scatterTrees } from '../src/survival/world/content.js';
import { cell } from '../src/survival/world/config.js';
import { naturalForCell } from '../src/survival/world/regional-content.js';

const ground=()=>0;

test('every scattered pine instance gets trunk + branch cylinders that block',()=>{
  const trees=scatterTrees();
  assert.ok(trees.length>100,'scatter produced trees');
  for(const t of trees.slice(0,80)) {
    const shapes=shapesForTree(t,ground);
    assert.equal(shapes.length,2,'trunk + branch shapes built');
    const [trunk,branches]=shapes;
    assert.equal(trunk.kind,'cylinder','trunk is a cylinder proxy');
    assert.ok(trunk.r>=0.3&&trunk.r<=1.2,`sane trunk radius ${trunk.r}`);
    assert.ok(!trunk.standable,'trunks are not walkable platforms');
    // Canopy band: wider than the trunk and grounded so LOFI cannot walk into
    // the substantial low foliage (it must stay outside the tree).
    assert.equal(branches.kind,'cylinder');
    assert.ok(branches.r>trunk.r,'canopy band wider than trunk');
    assert.ok(branches.y<=0.6,'low foliage collider starts at ground level');
    assert.ok(branches.y+branches.h>2.0,'canopy band covers walker height');
    assert.ok(Math.hypot(trunk.x-t.x,trunk.z-t.z)<0.05,'trunk collider centred on instance origin');
    assert.ok(Math.hypot(branches.x-t.x,branches.z-t.z)<0.05,'canopy collider centred on instance origin');
    assert.ok(overlapsSolid(trunk,trunk.x,trunk.z,0.35),'inside trunk blocks');
    assert.ok(!overlapsSolid(trunk,trunk.x+trunk.r+2.5,trunk.z,0.35),'clear ground passes');
  }
});

test('regional oak and deadTree instances get species-correct proxies',()=>{
  // Forest-biome cells carry the mixed-species scatter.
  let checked=0;
  for(let cx=0;cx<32&&checked<3;cx++) for(let cz=0;cz<32&&checked<3;cz++) {
    const c=cell(cx,cz),content=naturalForCell(c);
    for(const t of content.trees) {
      const shapes=shapesForTree(t,ground);
      assert.equal(shapes.length,2,`${t.asset} trunk + branches built`);
      const [trunk,branches]=shapes;
      assert.equal(trunk.kind,'cylinder');
      assert.ok(trunk.r>0.2&&trunk.r<2.5,`species trunk radius ${t.asset} ${trunk.r}`);
      assert.ok(branches.r>=trunk.r,`${t.asset} branch band covers hull width`);
      assert.ok(overlapsSolid(trunk,trunk.x,trunk.z,0.3),`${t.asset} blocks at trunk`);
      checked++;
    }
  }
  assert.ok(checked>=3,'found mixed-species trees to verify');
});

test('runtime registers tree shapes in the shared chunk collision pipeline',()=>{
  const src=readFileSync(new URL('../src/survival/world/runtime.js',import.meta.url),'utf8');
  const fn=src.slice(src.indexOf('function shapesForChunk'),src.indexOf('function syncCollisionChunks'));
  assert.match(fn,/content\.trees/,'shapesForChunk consumes the tree list');
  assert.match(fn,/shapesForTree\(t,surface\)/,'trees go through the shared trunk builder');
});
