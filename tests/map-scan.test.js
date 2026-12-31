import test from 'node:test';
import assert from 'node:assert/strict';
import {scanSweepGeometry,scanDotPositions,SCAN_DOT} from '../src/survival/navigation/infection-map.js';

// The scan overlay is pure geometry: the sweep line crosses the whole 4000 m
// world in ~1 s, dots only draw once the line passes them, and the dot style
// stays big, white-outlined and pulsing.
test('sweep line crosses the world west to east in ~1 s',()=>{
  assert.equal(scanSweepGeometry(0).x,-2000);
  assert.equal(scanSweepGeometry(.5).x,0);
  assert.equal(scanSweepGeometry(1).x,2000);
  assert.equal(scanSweepGeometry(0).visible,false);
  assert.equal(scanSweepGeometry(1).visible,false);
  assert.equal(scanSweepGeometry(.5).visible,true);
});

test('dots appear only after the sweep line passes their x',()=>{
  const state={scan:{active:true,progress:.45},
    detected:[{id:'a',x:-1200,z:400,scan:true,sweep:.2},{id:'b',x:1500,z:-300,scan:true,sweep:.875},
      {id:'c',x:-900,z:100,scan:true,sweep:.275}]};
  const dots=scanDotPositions(state,0);
  assert.deepEqual(dots.map(d=>d.id),['a','c']);
  assert.ok(!dots.some(d=>d.id==='b'));
  // Not a scan dot: the ordinary nearby detection channel is untouched.
  const plain=scanDotPositions({scan:{active:true,progress:.45},detected:[{id:'n',x:0,z:0}]},0);
  assert.equal(plain.length,0);
});

test('no dots once the scan is inactive',()=>{
  assert.deepEqual(scanDotPositions({scan:{active:false,progress:1},detected:[{id:'a',x:0,z:0,scan:true,sweep:0}]},0),[]);
  assert.deepEqual(scanDotPositions(null,0),[]);
});

test('scan dots are big, white-outlined and pulse a little',()=>{
  assert.ok(SCAN_DOT.minRadius>=5);           // diameter >= 10 px
  assert.equal(SCAN_DOT.outline,'#ffffff');
  assert.ok(SCAN_DOT.outlineWidth>=1.5);
  const state={scan:{active:true,progress:1},detected:[{id:'a',x:0,z:0,scan:true,sweep:0}]};
  const r0=scanDotPositions(state,0)[0].radius;
  const r1=scanDotPositions(state,SCAN_DOT.pulseMs/4)[0].radius;
  assert.notEqual(r0,r1);                     // pulse moves
  assert.ok(Math.abs(r1-r0)/r0<0.12);         // but only slightly
});
