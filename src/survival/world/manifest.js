// Generated registries for the twenty-five supplied environment assets. Entries are
// plain data; nothing is fetched by importing. Files are served from
// public/assets/survival and URLs match the generated asset-manifest.json.
import manifest from './asset-manifest.json' with { type:'json' };

export const WORLD_MANIFEST=manifest;
export const WORLD_ASSET_FILES=Object.freeze(Object.values(manifest.assets).flatMap(asset=>asset.levels.map(level=>level.url)));
export const WORLD_REGISTRY=Object.freeze(Object.fromEntries(Object.entries(manifest.assets).flatMap(([key,asset])=>
  asset.levels.map(level=>[`${key}:${level.suffix}`,{ url:level.url, key, suffix:level.suffix, label:asset.label, mesh:level.mesh, tris:level.tris, bytes:level.bytes }]))));
