import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuestStore, GUEST_PROFILE_KEY, validateNickname } from '../src/player/guest-profile.js';
import { mountGuestEntry } from '../src/ui/guest-entry.js';

function storage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,value) };
}
const id = '11111111-1111-4111-8111-111111111111';
function makeStore(local = storage()) {
  return { local, store: createGuestStore({ getStorage: () => local, randomUUID: () => id, now: () => '2026-01-01T00:00:00.000Z' }) };
}

test('nickname accepts trimmed 3–16 characters and rejects empty, short, long or invisible names', () => {
  assert.equal(validateNickname('  LOFI  '), 'LOFI');
  assert.equal(validateNickname('abcdefghijklmnop'), 'abcdefghijklmnop');
  assert.throws(() => validateNickname('雪原勇者'), {code:'nickname'});
  for (const invalid of ['', '  ', 'ab', 'abcdefghijklmnopq', 'lo\u0000fi', 'lo\u200bfi']) {
    assert.throws(() => validateNickname(invalid), { code: 'nickname' });
  }
});

test('guest profile persists and can be read by a new store instance', () => {
  const { store, local } = makeStore();
  assert.equal(store.load(), null);
  const profile = store.save(' SnowLOFI ');
  assert.equal(profile.nickname, 'SnowLOFI');
  assert.equal(profile.playerId, id);
  assert.equal(profile.accountType, 'guest');
  assert.deepEqual(makeStore(local).store.load(), profile);
});

test('re-entry preserves identity, creation date and existing progress fields', () => {
  const { store, local } = makeStore();
  const original = { ...store.save('First'), level: 7, xp: 432, achievements: ['survivor'] };
  local.setItem(GUEST_PROFILE_KEY, JSON.stringify(original));
  const result = store.save('NewName');
  assert.deepEqual(result, { ...original, nickname: 'NewName' });
});

test('invalid nicknames never write; malformed or future-version profiles are not overwritten', () => {
  const { store, local } = makeStore();
  assert.throws(() => store.save('ab'), { code: 'nickname' });
  assert.equal(local.values.size, 0);
  for (const raw of ['broken json', '{"version":2}', '{}']) {
    local.setItem(GUEST_PROFILE_KEY,raw);
    assert.throws(() => store.save('Valid'), { code: 'unreadable' });
    assert.equal(local.getItem(GUEST_PROFILE_KEY), raw);
  }
});

test('blocked or full local storage reports failure rather than claiming a saved guest', () => {
  const blocked = createGuestStore({ getStorage() { throw new Error('denied'); } });
  assert.throws(() => blocked.save('Valid'), { code: 'storage' });
  const local = storage(); local.setItem = () => { throw new Error('quota'); };
  assert.throws(() => makeStore(local).store.save('Valid'), { code: 'storage' });
});

function ui() {
  const { store, local } = makeStore();
  const button = () => Object.assign(new EventTarget(), { focus() {} });
  const guestButton = button(), backButton = button(), form = Object.assign(button(), {
    hidden: true, requestSubmit() { this.dispatchEvent(new Event('submit', { cancelable: true })); },
  });
  const attributes = new Map();
  const input = Object.assign(button(), { value: '', setAttribute: (key,value) => attributes.set(key,value) });
  const extras=new Map(),doc={querySelector(selector){if(!extras.has(selector))extras.set(selector,button());return extras.get(selector);},createElement(){const checkbox={checked:false};return {hidden:false,querySelector:()=>checkbox};}};
  form.appendChild=()=>{};form.querySelector=selector=>doc.querySelector(selector);
  const classes = new Set(), panel = { ownerDocument:doc,classList: { add: value => classes.add(value), remove: value => classes.delete(value) } };
  const error = { textContent: '' }, welcomeContent = { hidden: false }, footer = { hidden: false }, description = {};
  let blocked = false, continued = [];
  const entry = mountGuestEntry({ panel, form, input, error, guestButton, backButton, welcomeContent, footer, description,
    store, isBlocked: () => blocked, onContinue: profile => continued.push(profile) });
  return { entry, form, input, error, guestButton, backButton, welcomeContent, local, continued,
    block: value => blocked = value, submit: () => form.dispatchEvent(new Event('submit', { cancelable: true })) };
}

test('guest form opens, BACK restores welcome, and reset clears uncommitted input', () => {
  const p = ui(); p.guestButton.dispatchEvent(new Event('click'));
  assert.equal(p.form.hidden,false); assert.equal(p.welcomeContent.hidden,true);
  p.input.value = 'Uncommitted';
  p.backButton.dispatchEvent(new Event('click'));
  assert.equal(p.form.hidden,true); assert.equal(p.welcomeContent.hidden,false);
  assert.equal(p.input.value,''); assert.equal(p.local.values.size,0);
  p.guestButton.dispatchEvent(new Event('click')); p.input.value = 'Other'; p.entry.reset();
  assert.equal(p.input.value,''); assert.equal(p.form.hidden,true);
});

test('CONTINUE validates before saving and navigates only once after a successful write', () => {
  const p = ui(); p.guestButton.dispatchEvent(new Event('click'));
  p.input.value = 'ab'; p.submit();
  assert.match(p.error.textContent,/3–16/); assert.equal(p.continued.length,0);
  p.input.value = 'LOFI'; p.submit(); p.submit();
  assert.equal(p.continued.length,1);
  assert.equal(p.continued[0].nickname,'LOFI');
  assert.equal(JSON.parse(p.local.getItem(GUEST_PROFILE_KEY)).playerId,id);
});

test('Enter submits from the nickname field, but IME composition does not', () => {
  const p = ui(); p.guestButton.dispatchEvent(new Event('click')); p.input.value = 'KeyboardLOFI';
  const composing = new Event('keydown', { cancelable: true });
  Object.assign(composing, { key: 'Enter', isComposing: true });
  p.input.dispatchEvent(composing); assert.equal(p.continued.length,0);
  const enter = new Event('keydown', { cancelable: true });
  Object.assign(enter, { key: 'Enter', isComposing: false });
  p.input.dispatchEvent(enter); assert.equal(p.continued.length,1);
  assert.equal(enter.defaultPrevented,true);
});

test('Enter also submits on browsers without requestSubmit', () => {
  const p = ui(); p.form.requestSubmit = undefined;
  p.guestButton.dispatchEvent(new Event('click')); p.input.value = 'SafariGuest';
  const enter = new Event('keydown', { cancelable:true });
  Object.assign(enter, { key:'Enter', isComposing:false });
  p.input.dispatchEvent(enter);
  assert.equal(p.continued.length,1);
  assert.equal(p.continued[0].nickname,'SafariGuest');
});

test('portrait/visibility blocking prevents opening or saving without losing the form', () => {
  const p = ui(); p.block(true); p.guestButton.dispatchEvent(new Event('click'));
  assert.equal(p.form.hidden,true);
  p.block(false); p.guestButton.dispatchEvent(new Event('click')); p.input.value = 'LOFI';
  p.block(true); p.submit(); assert.equal(p.local.values.size,0);
  assert.equal(p.form.hidden,false);
});

test('existing local nickname loads into the form after returning to guest entry', () => {
  const p = ui(); p.guestButton.dispatchEvent(new Event('click')); p.input.value = 'SavedLOFI'; p.submit();
  p.entry.reset(); p.guestButton.dispatchEvent(new Event('click'));
  assert.equal(p.input.value,'SavedLOFI');
  assert.equal(p.entry.snapshot().profile.playerId,id);
});
