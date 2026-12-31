// Survivor Status card: read-only view over the already-persisted profile.
// Shares the Phase 3 infection checkpoint and Phase 5 Journal data owners; the
// 3D world is never started and no statistic is counted here.
const EXCLUDED_REGIONS = Object.freeze(new Set(['b01', 'lake']));
export const REGIONS_TOTAL = 6;

const count = value => (Number.isSafeInteger(value) && value > 0 ? value : 0);

// Unique regions whose saved infection state is currently secured. B-01 and
// Frozen Lake are permanent safe zones, never counted; defeats are lifetime
// Journal totals while "secured" is the current snapshot, not clear events.
export function readSurvivorStatus(profile) {
  const save = profile?.survivorSave ?? null;
  const journal = save?.journal ?? null;
  const rows = save?.checkpoint?.infection?.regions;
  const secured = new Set();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (typeof row?.id !== 'string' || EXCLUDED_REGIONS.has(row.id)) continue;
      if (row.secured === true) secured.add(row.id);
    }
  }
  return Object.freeze({
    regions: secured.size,
    regionsTotal: REGIONS_TOTAL,
    enemies: count(journal?.defeats),
    bosses: count(journal?.enemies?.bear) + count(journal?.enemies?.king),
  });
}

export function mountSurvivorStatus(root) {
  if (!root) return { update() {} };
  const regions = root.querySelector('#survivor-stat-regions');
  const enemies = root.querySelector('#survivor-stat-enemies');
  const bosses = root.querySelector('#survivor-stat-bosses');
  return {
    update(profile) {
      const status = readSurvivorStatus(profile);
      regions.textContent = String(status.regions);
      enemies.textContent = status.enemies.toLocaleString('en-US');
      bosses.textContent = status.bosses.toLocaleString('en-US');
      root.setAttribute('aria-label', `Survivor status: ${status.regions} of ${status.regionsTotal} regions secured, `
        + `${status.enemies.toLocaleString('en-US')} enemies defeated, ${status.bosses.toLocaleString('en-US')} bosses defeated`);
    },
  };
}
