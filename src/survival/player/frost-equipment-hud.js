const svg=path=>`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
export const EQUIPMENT_ICONS={
  // Original white bullet silhouette: rounded nose, cartridge body, case rim.
  fire:svg('<path d="M12 2.4c2.3 0 3.8 2.2 3.8 4.5v6.4H8.2V6.9C8.2 4.6 9.7 2.4 12 2.4z" fill="currentColor" stroke="none"/><path d="M8.7 14.7h6.6v2.3a1.6 1.6 0 0 1-1.6 1.6h-3.4a1.6 1.6 0 0 1-1.6-1.6z" fill="currentColor" stroke="none"/><path d="M7.4 20.6h9.2" stroke-width="2.2"/>'),
  aim:svg('<circle cx="12" cy="12" r="6"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
  swap:svg('<path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/>'),
  recharge:svg('<path d="M19 8a8 8 0 1 0 1 7M19 3v5h-5"/><path d="m13 8-4 5h3l-1 4 5-6h-3z" fill="currentColor" stroke="none"/>'),
  pickup:svg('<path d="M8 12.6V5.7a1.4 1.4 0 0 1 2.8 0v5.1M10.8 10.8V4.5a1.4 1.4 0 0 1 2.8 0v6.3M13.6 10.8V5.4a1.4 1.4 0 0 1 2.8 0v5.8M16.4 11.2V7.3a1.4 1.4 0 0 1 2.8 0v7.2a6 6 0 0 1-6 6h-1.1a4.7 4.7 0 0 1-3.5-1.6l-2.6-2.9a1.5 1.5 0 0 1 2.2-2l1.8 1.8"/>'),
};
// Unique single-path silhouettes remain exported for lightweight tests/tools.
export const ITEM_SILHOUETTES={
  'frost-viper':'M8 7h36v7H27l-3 9H13l3-9H8z M44 8h10v5H44z',
  'frost-rage':'M3 9h9l5-4h24v3h19v5H39l-3 4h-9l-3 6h-8l1-10H3z',
  'frost-cryo':'M3 8h11l6-5h19l4 5h17v6H41l-5 5H22l-3 4h-7l2-9H3z',
  'frost-havoc':'M3 6h12l5-3h24l7 4h10v12H41l-5-3h-8l-4 7H13l2-8H3z',
  'frost-reaper':'M2 8h14V4h20v3h25v3H40v3h21v3H38v4H19v-4H2z',
};
const item=inner=>`<svg viewBox="0 0 96 40" aria-hidden="true" focusable="false" fill="none" stroke-linejoin="round" stroke-linecap="round">${inner}</svg>`;
// Individual item artwork: each shape and energy accent follows its fictional model.
export const ITEM_IMAGES={
  'frost-viper':item('<path d="M22 15h46l8 4-8 4H22z" fill="#1b2b36" stroke="#eaf9ff" stroke-width="1.6"/><path d="M36 23h13l-3 12H32z" fill="#1b2b36" stroke="#eaf9ff" stroke-width="1.6"/><path d="M43 19h22" stroke="#ff963e" stroke-width="2.6"/><circle cx="25" cy="19" r="2.2" fill="#ff963e"/>'),
  'frost-rage':item('<path d="M8 17h16l5-4h40l10 3v8l-10 3H39l-5 8H24l2-11H8z" fill="#1b2b36" stroke="#eaf9ff" stroke-width="1.6"/><path d="M43 13h27M43 27h27" stroke="#ff4056" stroke-width="2.2"/><path d="M52 16v8M60 16v8M68 16v8" stroke="#ff9aa5" stroke-width="1.5"/><circle cx="17" cy="19" r="2.3" fill="#ff4056"/>'),
  'frost-cryo':item('<path d="M9 18h12l4-6h26l5 4h26l4 4-4 4H56l-6 6H27l-4-5H9z" fill="#1b2b36" stroke="#eaf9ff" stroke-width="1.6"/><path d="M28 12h23l4 4-4 4H28z" fill="#17333f" stroke="#8eeaff" stroke-width="1.5"/><path d="M50 20h22M64 14l8 6-8 6" stroke="#8eeaff" stroke-width="2"/><circle cx="78" cy="20" r="3" fill="#8eeaff"/><path d="M15 14l2 4-2 4M20 15l2 3-2 3" stroke="#8eeaff" stroke-width="1.4"/>'),
  'frost-havoc':item('<path d="M6 15h16l5-5h31l5 4h24v12H63l-5 4H27l-5-6H6z" fill="#1b2b36" stroke="#eaf9ff" stroke-width="1.6"/><circle cx="39" cy="20" r="8" fill="#332813" stroke="#ffbf50" stroke-width="2"/><path d="M69 15h14v10H69z" fill="#332813" stroke="#ffbf50" stroke-width="1.5"/><path d="M75 7v6M82 6v7M89 8v5" stroke="#ffbf50" stroke-width="2"/><circle cx="18" cy="19" r="2.2" fill="#ffbf50"/>'),
  'frost-reaper':item('<path d="M10 20h20l4-8h22l5 5-5 5H58l-5 12H35l2-13H10z" fill="#1b2b36" stroke="#eaf9ff" stroke-width="1.6"/><circle cx="58" cy="20" r="13" fill="#123033" stroke="#b2f5ee" stroke-width="2"/><circle cx="58" cy="20" r="4.8" fill="#1b2b36" stroke="#eaf9ff" stroke-width="1.5"/><path d="M58 7v5M58 28v5M45 20h5M66 20h5M49 11l3.4 3.4M63.6 25.6 67 29M67 11l-3.4 3.4M52.4 25.6 49 29" stroke="#b2f5ee" stroke-width="2"/>'),
};
export function equipmentHudMarkup(){
  const exitIcon='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></svg>';
  const button=(action,label)=>`<button type="button" class="equipment-action equipment-${action}" data-equipment-action="${action}" aria-label="${label}"${action==='aim'?' aria-pressed="false"':''}>${EQUIPMENT_ICONS[action]}</button>`;
  const replaceSlot=i=>`<button type="button" class="equipment-replace-slot" data-replace-slot="${i}" aria-label="Replace equipped item ${i+1}"><span class="equipment-item-image" data-replace-image="${i}"></span><span class="equipment-replace-energy" data-replace-energy="${i}"></span></button>`;
  return `<div class="equipment-status" hidden role="status" aria-label="Equipment energy">
    <span class="equipment-item-image equipment-status-image" data-equipment-image></span>
    <span class="equipment-energy"><strong class="equipment-ammo-current"></strong><span class="equipment-ammo-capacity"></span></span>
    <span class="equipment-recharging" hidden aria-label="Recharging">${EQUIPMENT_ICONS.recharge}</span>
    <span class="equipment-ammo" aria-label="Ammo reserve"></span>
    <span class="equipment-feedback" hidden></span>
  </div>
  <button type="button" class="equipment-exit" aria-label="Exit to Survivor Base">${exitIcon}</button>
  <div class="equipment-actions" hidden>${button('fire','Fire energy projectile')}${button('aim','Aim view')}${button('swap','Swap equipment')}${button('recharge','Recharge energy')}</div>
  <div class="equipment-reticle" hidden aria-hidden="true"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="9.5"/><path d="M20 3v8M20 29v8M3 20h8M29 20h8"/><circle class="equipment-reticle-dot" cx="20" cy="20" r="1.8"/></svg></div>
  <div class="equipment-scope" hidden aria-hidden="true"><svg viewBox="0 0 200 200">
    <circle class="equipment-scope-ring" cx="100" cy="100" r="92"/>
    <path class="equipment-scope-tick" d="M100 10v14M100 176v14M10 100h14M176 100h14"/>
    <circle class="equipment-scope-ring is-pivot" cx="100" cy="100" r="3"/>
  </svg></div>
  <div class="equipment-replace" hidden>
    <div class="equipment-replace-new"><span class="equipment-replace-kicker">NEW</span><span class="equipment-item-image equipment-replace-image" data-replace-new></span></div>
    <svg class="equipment-replace-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h14m-5-5 5 5-5 5"/></svg>
    <div class="equipment-replace-options">${replaceSlot(0)}${replaceSlot(1)}</div>
  </div>
  <div class="equipment-prompt" hidden>
    <span class="equipment-copy" aria-live="polite"></span>
    <button type="button" class="equipment-pickup" aria-label="Pick up equipment"><span class="equipment-pickup-icon">${EQUIPMENT_ICONS.pickup}</span><span class="equipment-pickup-text"></span></button>
    <button type="button" class="equipment-cancel" hidden>Cancel</button>
  </div>`;
}
