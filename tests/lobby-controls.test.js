import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GAME_MODES, createModeSelection, mountLobbyControls } from '../src/ui/lobby-controls.js';

test('Survival is the session default and locked Adventure cannot select or launch', () => {
  assert.deepEqual(GAME_MODES.map(mode => mode.label), ['ADVENTURE MODE','SURVIVAL MODE']);
  const calls = [];
  const modes = createModeSelection({ onAdventure: () => calls.push('adventure'), onSurvival: () => calls.push('survival') });
  assert.equal(modes.selected,'survival');
  assert.equal(modes.select('adventure'),false);
  assert.equal(modes.selected,'survival');
  assert.equal(modes.select('survival'),true);
  assert.deepEqual(calls,[]); // Selecting does not launch anything.
  assert.equal(modes.play(),'survival');
  assert.deepEqual(calls,['survival']);
  for (const invalid of ['story','free-roam','multiplayer','other',null]) assert.throws(() => modes.select(invalid),RangeError);
  assert.equal(modes.selected,'survival');
  assert.equal(createModeSelection().selected,'survival'); // No persistent mode state.
});

function ui() {
  const doc = new EventTarget();
  function node(dataset = {}, label = '') {
    const attrs = new Map([['aria-label',label]]), classes = new Set();
    return Object.assign(new EventTarget(), { dataset, hidden:false, textContent:'',
      classList: { add:name => classes.add(name), remove:name => classes.delete(name) },
      setAttribute:(key,value) => attrs.set(key,value), getAttribute:key => attrs.get(key),
      focus() { doc.activeElement = this; }, click() { this.dispatchEvent(new Event('click')); },
    });
  }
  const selector=node(), label=node(), menu=node(), wrap=node(), play=node(), status=node();
  const options=GAME_MODES.map(mode => node({ mode:mode.id },mode.label));
  const actions=['journal','inventory','shop','outfits','garage','weapons'].map(action => node({ baseAction:action },action.toUpperCase()));
  wrap.contains = target => [selector,label,menu,...options].includes(target);
  const nodes = { '#lobby-mode-selector':selector, '#lobby-mode-label':label, '#lobby-mode-menu':menu,
    '.lobby-mode-wrap':wrap, '#lobby-play':play, '#lobby-controls-status':status };
  const calls = [];
  const controller = mountLobbyControls({ root: { ownerDocument:doc, querySelector:key => nodes[key],
    querySelectorAll:key => key === '[data-mode]' ? options : actions },
    onAction:action => calls.push(action), onAdventure:() => calls.push('play-adventure'), onSurvival:() => calls.push('play-survival') });
  return { controller, selector,label,menu,play,status,options,actions,doc,calls };
}

test('existing dropdown exposes locked Adventure but PLAY stays on Survival', () => {
  const { controller,selector,label,menu,play,options,calls } = ui();
  assert.equal(label.textContent,'SURVIVAL MODE');
  assert.equal(menu.hidden,true);
  play.click(); assert.deepEqual(calls,['play-survival']);
  selector.click(); assert.equal(menu.hidden,false);
  assert.equal(selector.getAttribute('aria-expanded'),'true');
  assert.equal(options[0].hidden,false);
  assert.equal(options[0].getAttribute('aria-disabled'),'true');
  options[0].click();
  assert.equal(label.textContent,'SURVIVAL MODE');
  assert.equal(menu.hidden,false); // A locked option cannot navigate or select.
  assert.equal(options[1].getAttribute('aria-selected'),'true');
  assert.equal(play.getAttribute('aria-label'),'PLAY SURVIVAL MODE');
  play.click();
  assert.deepEqual(calls,['play-survival','play-survival']);
  assert.equal(menu.hidden,true);
  assert.equal(controller.snapshot().lastPlayedMode,'survival');
  controller.destroy();
});

test('outside click/Escape close, and all six artwork buttons are independent feedback-only actions', () => {
  const { controller,selector,menu,doc,actions,calls,status } = ui();
  selector.click(); doc.dispatchEvent(new Event('pointerdown'));
  assert.equal(menu.hidden,true);
  selector.click();
  const escape=new Event('keydown',{cancelable:true}); Object.assign(escape,{key:'Escape'});
  doc.dispatchEvent(escape);
  assert.equal(menu.hidden,true); assert.equal(doc.activeElement,selector);
  for (const action of actions) action.click();
  assert.deepEqual(calls,['journal','inventory','shop','outfits','garage','weapons']);
  assert.equal(status.textContent,'WEAPONS selected');
  assert.equal(controller.snapshot().selectedMode,'survival');
  assert.deepEqual(controller.snapshot().clicks,{journal:1,inventory:1,shop:1,outfits:1,garage:1,weapons:1});
  controller.destroy(); actions[0].click(); assert.equal(calls.length,6);
});

test('button assets are independent native-proportion PNGs, not a full-sheet overlay', () => {
  const expected={ journal:[368,108],inventory:[368,105],shop:[368,107],outfits:[228,206],garage:[209,206],weapons:[223,206],play:[594,163],'mode-selector':[577,104] };
  for (const [name,size] of Object.entries(expected)) {
    const bytes=readFileSync(new URL(`../public/assets/lobby-controls/${name}.png`,import.meta.url));
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],size);
  }
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const controls=html.split('<div id="lobby-controls"')[1].split('<p id="lobby-controls-status"')[0];
  assert.equal((controls.match(/data-base-action=/g)||[]).length,6);
  assert.equal((controls.match(/role="option"/g)||[]).length,2);
  assert.doesNotMatch(controls,/STORY MODE|FREE ROAM|MULTIPLAYER|buttons\.png/);
});
