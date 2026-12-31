import test from 'node:test';
import assert from 'node:assert/strict';
import { mountWelcomePopup } from '../src/ui/welcome.js';

function setup(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  let relayout;
  globalThis.ResizeObserver = class { constructor(callback) { relayout = callback; } observe() {} };
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'ResizeObserver', previous);
    else delete globalThis.ResizeObserver;
  });
  let blocked = false, activations = 0, playFocus = 0, closeFocus = 0;
  const wrap = { hidden: false };
  const play = { disabled: false, closest: () => wrap, setAttribute() {}, focus() { playFocus++; } };
  const closeButton = Object.assign(new EventTarget(), { focus() { closeFocus++; } });
  const styles = new Map(), classes = new Map();
  const parent = { getBoundingClientRect: () => ({ top: 43 }) };
  const panel = { hidden: true, parentElement: parent, style: { setProperty: (key, value) => styles.set(key,value) },
    classList: { toggle: (key, value) => classes.set(key,value) } };
  const root = { clientHeight: 779, getBoundingClientRect: () => ({ bottom: root.clientHeight }) };
  const dim = { hidden: true }, logo = { offsetTop: 0, offsetHeight: 241 };
  const popup = mountWelcomePopup({ root, panel, dim, play, logo, closeButton,
    onOpen: () => activations++, isBlocked: () => blocked });
  return { popup, root, panel, dim, play, wrap, closeButton, logo, styles, classes,
    block(value) { blocked = value; }, relayout: () => relayout(),
    counts: () => ({ activations, playFocus, closeFocus }) };
}

test('PLAY opens one popup and hides only its button; X restores it', t => {
  const p = setup(t);
  p.popup.open(); p.popup.open();
  assert.equal(p.popup.isOpen(),true);
  assert.equal(p.panel.hidden,false);
  assert.equal(p.dim.hidden,false);
  assert.equal(p.wrap.hidden,true);
  assert.equal(p.counts().activations,1);
  assert.equal(p.counts().closeFocus,1);
  p.closeButton.dispatchEvent(new Event('click'));
  assert.equal(p.popup.isOpen(),false);
  assert.equal(p.wrap.hidden,false);
  assert.equal(p.panel.hidden,true);
  assert.equal(p.dim.hidden,true);
  assert.equal(p.counts().playFocus,1);
});

test('popup anchors below the unchanged logo and compacts on landscape mobile', t => {
  const p = setup(t);
  p.popup.open();
  assert.equal(p.styles.get('--welcome-top'),'253px');
  assert.equal(p.classes.get('is-compact'),false);
  p.root.clientHeight = 391;
  p.logo.offsetHeight = 137;
  p.relayout();
  assert.equal(p.styles.get('--welcome-top'),'143px');
  assert.equal(p.classes.get('is-compact'),true);
  assert.equal(p.styles.get('--welcome-max-height'),'193px');
});

test('orientation blocking prevents activation and preserves an already open popup', t => {
  const p = setup(t);
  p.block(true); p.popup.open();
  assert.equal(p.popup.isOpen(),false);
  p.block(false); p.popup.open();
  p.block(true); p.popup.close();
  assert.equal(p.popup.isOpen(),true);
  p.block(false); p.popup.close();
  assert.equal(p.popup.isOpen(),false);
});

test('disabled initial PLAY cannot open the popup before landing readiness', t => {
  const p = setup(t);
  p.play.disabled = true;
  p.popup.open();
  assert.equal(p.popup.isOpen(),false);
  assert.equal(p.counts().activations,0);
});
