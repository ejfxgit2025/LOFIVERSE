import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSafeStage, keyboardViewport, mountResponsiveViewport } from '../src/ui/viewport.js';

for (const [width,height,insets] of [
  [844,390,{}], [896,414,{ left:44,right:44,bottom:21 }],
  [740,300,{}], [568,240,{}], [1024,768,{ top:24,bottom:20 }], [1200,320,{}],
]) test(`shared safe stage fits ${width}x${height}`, () => {
  const fit = fitSafeStage(width,height,insets);
  assert.ok(Math.abs(fit.width/fit.height-16/9) < 1e-10);
  assert.ok(fit.left >= (insets.left || 0) && fit.top >= (insets.top || 0));
  assert.ok(fit.left+fit.width <= width-(insets.right || 0)+1e-8);
  assert.ok(fit.top+fit.height <= height-(insets.bottom || 0)+1e-8);
  const headerHeight = Math.min(fit.width*.74, Math.max(fit.width*.55,360))*125/1311;
  assert.ok(headerHeight+2 < fit.height*.18); // Lofi's head starts below the header.

});

test('IME shrink is distinct from toolbar changes, blur and genuine rotation', () => {
  const baseline = { width:844,height:390 };
  assert.equal(keyboardViewport({ focused:true,width:844,height:180,baseline }),true);
  assert.equal(keyboardViewport({ focused:true,width:844,height:350,baseline }),false);
  assert.equal(keyboardViewport({ focused:false,width:844,height:180,baseline }),false);
  assert.equal(keyboardViewport({ focused:true,width:390,height:250,baseline }),false);
});

test('visual viewport keyboard dismissal and rotation recover without reload', t => {
  const globals = ['window','document','navigator','getComputedStyle','ResizeObserver','requestAnimationFrame','cancelAnimationFrame'];
  const previous = new Map(globals.map(key => [key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  t.after(() => { for (const [key,descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis,key,descriptor); else delete globalThis[key];
  }});
  const set = (key,value) => Object.defineProperty(globalThis,key,{ configurable:true,value });
  const vv = Object.assign(new EventTarget(), { width:844,height:390,offsetLeft:0,offsetTop:0,scale:1 });
  const win = Object.assign(new EventTarget(), { visualViewport:vv,innerWidth:844,innerHeight:390 });
  const root = { style:{ setProperty() {} }, append() {} };
  const doc = Object.assign(new EventTarget(), { activeElement:null, documentElement:{ dataset:{} },
    createElement:() => ({ style:{},remove() {} }), querySelector:() => null, querySelectorAll:() => [] });
  let pending;
  set('window',win); set('document',doc); set('navigator',{ userAgent:'Android Mobile' });
  set('getComputedStyle',() => ({ paddingLeft:'0',paddingRight:'0',paddingTop:'0',paddingBottom:'0' }));
  set('ResizeObserver',class { observe() {} disconnect() {} });
  set('requestAnimationFrame',fn => { pending=fn; return 1; }); set('cancelAnimationFrame',() => {});
  const viewport = mountResponsiveViewport({ root });
  const flush = () => { const fn=pending; pending=null; fn?.(); };
  assert.equal(viewport.snapshot().height,390);
  doc.activeElement = { tagName:'INPUT',scrollIntoView() {},blur() { doc.activeElement=null; } };
  doc.dispatchEvent(new Event('focusin')); flush();
  vv.height=350; vv.dispatchEvent(new Event('resize')); flush();
  assert.equal(viewport.snapshot().keyboard,false);
  assert.equal(viewport.snapshot().sceneHeight,390);
  assert.equal(viewport.snapshot().fit.height,390);
  vv.height=180; vv.dispatchEvent(new Event('resize')); flush();
  assert.equal(viewport.snapshot().keyboard,true);
  assert.equal(viewport.snapshot().portrait,false);
  assert.equal(viewport.snapshot().height,180);
  assert.equal(viewport.snapshot().fit.height,390); // World never becomes a miniature.
  doc.activeElement=null; doc.dispatchEvent(new Event('focusout')); flush();
  assert.equal(viewport.snapshot().keyboard,true); // Closing animation still occludes the world.
  vv.height=390; vv.dispatchEvent(new Event('resize')); flush();
  assert.equal(viewport.snapshot().keyboard,false);
  assert.equal(viewport.snapshot().height,390);
  vv.width=390; vv.height=844; win.dispatchEvent(new Event('orientationchange')); flush();
  assert.equal(viewport.snapshot().portrait,true);
  vv.width=844; vv.height=390; vv.dispatchEvent(new Event('resize')); flush();
  assert.equal(viewport.snapshot().portrait,false);
  assert.equal(viewport.snapshot().fit.width,693.3333333333334);
  viewport.destroy();
});
