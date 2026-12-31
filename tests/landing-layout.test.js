import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCastLayout, calculateLandingVideoLayout, LANDING_CAST } from '../src/ui/landing.js';

for (const [width, height] of [[1920,1080],[1920,820],[1024,768],[844,390],[667,375],[320,700]]) {
  test(`cast keeps proportions and primary rider visible at ${width}×${height}`, () => {
    const layout = calculateCastLayout(width, height);
    assert.ok(Math.abs(layout.width/layout.height - 1672/941) < .00001);
    assert.ok(layout.height <= height);
    // The cast occupies the left side, independent of the live right-hand UI.
    assert.ok(layout.left + layout.width * .67 < width);
    assert.ok(layout.left >= 0);
  });
}

for (const [width, height] of [[1920,1080],[2560,1080],[1920,820],[1446,779],[1024,768],[846,392],[668,376],[932,430]]) {
  test(`padded landing clip stays on the road and clear of UI at ${width}x${height}`, () => {
    const layout = calculateLandingVideoLayout(width,height);
    const scale = layout.width / LANDING_CAST.size;
    const top = height - layout.bottom - layout.height;
    assert.equal(layout.width,layout.height, 'native square aspect ratio');
    assert.ok(layout.left + LANDING_CAST.left * scale >= 8 &&
      layout.left + LANDING_CAST.right * scale <= width * .63 - 12,
      'the full-loop silhouette clears the viewport and earliest logo/UI edge');
    assert.ok(top + LANDING_CAST.top * scale >= height * .01 - .001,
      'full-loop mage/orb peak stays visible');
    const baseSize = Math.min(width * .615 - 24, height * .86 * 960 / (826 - 132));
    assert.ok(layout.width / baseSize >= 1.05 && layout.width / baseSize <= 1.060001,
      'visible group grows 5–6%, with height-limited headroom');
    assert.ok(Math.abs(layout.left + LANDING_CAST.groundX * scale -
      (8 + LANDING_CAST.groundX * baseSize / 960)) < .001,
      'snowmobile road contact preserves its original horizontal position');
    const previousSize = Math.min(baseSize * 1.06, height * .89 * 960 / (816 - 132));
    const previousLeft = 8 - (previousSize - baseSize) * 650 / 960;
    const previousBottom = height * .10 - previousSize * (1 - 816 / 960);
    assert.ok(Math.abs(layout.width - previousSize) < .001 &&
      Math.abs(layout.left - previousLeft) < .001,
      'vertical correction cannot change size or horizontal position');
    assert.ok(Math.abs(layout.bottom - (previousBottom - height * .04)) < .001,
      'animation and contact shadows share the town-road vertical anchor');
    assert.ok(top + LANDING_CAST.bottom * scale < height * .96,
      'full-loop soft ski edges remain clear of the foreground snow margin');
    assert.ok(Math.abs(top + LANDING_CAST.ground * scale - height * .94) < .001,
      'ski contact line, not transparent padding, is anchored to the town road');
    // Native wolf stride ranges y=772..815, safely behind the front skis.
    assert.ok(top + 772 * scale < top + 816 * scale);
    assert.ok(top + 815 * scale <= height * .94);
  });
}
