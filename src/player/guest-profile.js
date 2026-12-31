import {nicknameProblem} from '../account/rules.js';
import {recordEarnedLG,validateEarnedLG} from './earned-lg.js';
import {applyCoinClaim} from './coin-collection.js';
import {migrateEconomy,ensureArmory,applyArmoryTransaction,legacyLG} from './economy.js';
import {applySurvivorAction,advanceSurvivorXp} from '../survival/progression/progression-state.js';
import {validateSurvivorSave} from '../survival/persistence/save-schema.js';
export const GUEST_PROFILE_KEY = 'lofiverse.guest.v1';
const feedbackLevel=profile=>Number(profile?.level??profile?.progress?.level??1);
export class GuestEntryError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export function validateNickname(value) {
  const nickname = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  const problem=nicknameProblem(nickname);
  if(problem)throw new GuestEntryError('nickname',problem);
  return nickname;
}

// Device-only storage, not an account or database. Unknown/corrupt saves are
// never replaced. Re-entering retains identity and any existing profile fields.
export function createGuestStore({ getStorage = () => globalThis.localStorage, key = GUEST_PROFILE_KEY,
  randomUUID = () => crypto.randomUUID(), now = () => new Date().toISOString(),
  onChange = (profile,feedback={}) => { if(typeof globalThis.CustomEvent==='function') globalThis.document?.dispatchEvent?.(new CustomEvent('lofiverse:profile-changed', {detail:{profile,key,...feedback}})); } } = {}) {
  let recoveryMessage='';
  function commit(storage,profile,earnedFromLevel,spent=0){
    // Account only actual positive wallet changes in this existing atomic save.
    // Imports/restores bypass commit, so restoring a balance never earns LG twice.
    const previous=storage.getItem(key);
    recordEarnedLG(profile,previous?decode(previous):null,spent);
    // Phase 5 rolling backup; older/standalone profiles retain their original write path.
    if(profile.survivorSave&&previous){storage.setItem(`${key}.backup`,previous);}
    storage.setItem(key,JSON.stringify(profile));
    // Notification metadata only; never persisted or used by progression math.
    onChange(profile,earnedFromLevel===undefined?undefined:{earnedFromLevel});
  }
  function decode(raw) {
    let profile;
    try { profile = JSON.parse(raw); } catch { /* Refuse to overwrite below. */ }
    if (!profile || profile.version !== 1 || profile.accountType !== 'guest'
      || typeof profile.playerId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(profile.playerId)
      || typeof profile.createdAt !== 'string' || !Number.isFinite(Date.parse(profile.createdAt))) {
      throw new GuestEntryError('unreadable', 'Saved profile unreadable. Nothing was changed.');
    }
    // Legacy names remain readable; new registration enforces the current policy.
    try { if(typeof profile.nickname!=='string'||profile.nickname.length<3||profile.nickname.length>32||/[\p{Cc}\p{Cf}]/u.test(profile.nickname))throw Error('name'); }
    catch { throw new GuestEntryError('unreadable', 'Saved profile unreadable. Nothing was changed.'); }
    migrateEconomy(profile);ensureArmory(profile);validateEarnedLG(profile);
    if(profile.survivorSave){validateSurvivorSave(profile.survivorSave);applySurvivorAction(profile,{kind:'begin',session:profile.survivorProgress?.session?.id||'validation'});}
    return profile;
  }
  function read(storage){const raw=storage.getItem(key);if(raw===null)return null;
    try{const profile=decode(raw);
      if(JSON.stringify(profile)!==raw){storage.setItem(`${key}.backup`,raw);storage.setItem(key,JSON.stringify(profile));}
      return profile;
    }catch(problem){
      const backup=storage.getItem(`${key}.backup`);if(!backup)throw problem;
      let restored;try{restored=decode(backup);}catch{throw problem;}
      // Never silently destroy malformed data: quarantine must succeed first.
      storage.setItem(`${key}.corrupt`,raw);storage.setItem(key,JSON.stringify(restored));
      recoveryMessage='Recovered the last valid local backup. The damaged save was retained.';
      return restored;
    }
  }
  function storageError(error) {
    return error instanceof GuestEntryError ? error : new GuestEntryError('storage', 'Cannot save locally. Allow browser storage.');
  }
  return {
    load() { try { return read(getStorage()); } catch (error) { throw storageError(error); } },
    recovery:()=>recoveryMessage,
    exportSave(){const profile=read(getStorage());if(!profile)throw new GuestEntryError('empty','No profile to export.');return JSON.stringify({format:'lofiverse-survivor',version:2,exportedAt:now(),profile},null,2);},
    importSave(raw){
      try{if(typeof raw!=='string'||raw.length>2*1024*1024)throw Error('Save exceeds 2 MB');const parsed=JSON.parse(raw);
        if(parsed.format&&!(parsed.format==='lofiverse-survivor'&&parsed.version===2))throw Error('Unsupported backup version');
        const profile=decode(JSON.stringify(parsed.profile||parsed));
        // decode migrates legacy LG and equipment before validation/commit.
        applySurvivorAction(profile,{kind:'begin',session:profile.survivorProgress?.session?.id||'import-validation'});
        const storage=getStorage(),previous=storage.getItem(key);if(previous){let valid=true;try{decode(previous);}catch{valid=false;}storage.setItem(valid?`${key}.backup`:`${key}.corrupt`,previous);}
        storage.setItem(key,JSON.stringify(profile));onChange(profile);return profile;
      }catch(error){throw new GuestEntryError('import',`Backup not imported: ${error.message}`);}
    },
    armoryTransaction(action){
      try{const storage=getStorage(),result=applyArmoryTransaction(read(storage),action);
        if(result.ok)commit(storage,result.profile,undefined,result.price);return result;
      }catch(error){throw storageError(error);}
    },
    collectCoin(box,time=Date.now(),canOccupy=()=>true) {
      try {
        const storage=getStorage(),profile=read(storage);
        const reward=applyCoinClaim(profile,box,time,canOccupy);
        if(!reward)return null;
        // One write: no reward can survive without its cooldown, or vice versa.
        commit(storage,profile);return reward;
      } catch(error){throw storageError(error);}
    },
    survivorProgress(action){
      try{const storage=getStorage(),profile=read(storage),before=feedbackLevel(profile),result=applySurvivorAction(profile,action);
        if(result)commit(storage,result.profile,['reward','activity'].includes(action.kind)?before:undefined,action.kind==='purchase'?Math.max(0,-result.gold):0);return result;
      }catch(error){throw storageError(error);}
    },
    // Small device-only FrostHoops rewards. Preserve identity, unknown fields
    // and the existing flat/nested progression schema. Three paid runs/court/day.
    awardHoops({ courtId, baskets, score, runId, checkpoint, seconds } = {}) {
      // Phase 5: stats include zero-basket completed runs; rewards use a non-daily cooldown.
      try{const storage=getStorage(),current=read(storage);
       if(current?.survivorSave&&runId){
        const before=feedbackLevel(current);
        const result=applySurvivorAction(current,{kind:'activity',session:current.survivorProgress.session.id,key:`hoops:${runId}`,time:Date.now(),checkpoint,seconds,event:{kind:'hoops',court:courtId,baskets,score}});
        if(result)commit(storage,result.profile,before);return result;
       }
      }catch(error){throw storageError(error);} 
      if (!['hoops-b01', 'hoops-town', 'hoops-military'].includes(courtId)
        || !Number.isSafeInteger(baskets) || baskets < 1 || baskets > 100
        || !Number.isSafeInteger(score) || score < baskets * 2 || score > 1000) return null;
      try {
        const storage = getStorage(), profile = read(storage);
        if (!profile) return null;
        const day = now().slice(0, 10);
        const previous = profile.hoopsRewards || {};
        if(runId&&previous.receipts?.includes(runId))return {profile,xp:0,gold:0,duplicate:true};
        const runs = previous.day === day ? { ...previous.runs } : {};
        if ((runs[courtId] || 0) >= 3) return { profile, xp: 0, gold: 0 };
        const p = profile.progress && typeof profile.progress === 'object' ? { ...profile.progress } : profile;
        const choose = (keys, fallback) => keys.find(k => k in profile) ? [profile, keys.find(k => k in profile)]
          : [p, keys.find(k => k in p) || fallback];
        const [xpOwner, xpKey] = choose(['xp'], 'xp');
        const [goldOwner, goldKey] = choose(['lofiGold', 'gold', 'lg'], 'lofiGold');
        const [levelOwner, levelKey] = choose(['level'], 'level');
        const xpBefore = Number(xpOwner[xpKey] ?? 0), goldBefore = Number(goldOwner[goldKey] ?? 0);
        const levelBefore = Number(levelOwner[levelKey] ?? 1);
        const required = Number(profile.xpToNextLevel ?? profile.xpRequired ?? p.xpToNextLevel ?? p.xpRequired ?? 1000);
        if (![xpBefore, goldBefore, levelBefore, required].every(Number.isSafeInteger)
          || xpBefore < 0 || goldBefore < 0 || levelBefore < 1 || required < 1) return null;
        const xp = Math.min(30, baskets * 3), gold = legacyLG(Math.min(5, baskets));
        const total = xpBefore + xp;
        if(p!==profile)profile.progress=p;
        if(profile.survivorProgress){advanceSurvivorXp(profile,xp);profile.survivorProgress.earnedXp+=xp;}
        else {xpOwner[xpKey] = total % required;levelOwner[levelKey] = levelBefore + Math.floor(total / required);}
        goldOwner[goldKey] = goldBefore + gold;
        if (p !== profile) profile.progress = p;
        runs[courtId] = (runs[courtId] || 0) + 1;
        profile.hoopsRewards = { day, runs, ...(runId?{receipts:[...(previous.receipts||[]),runId].slice(-64)}:{}) };
        commit(storage,profile,levelBefore);
        return { profile, xp, gold };
      } catch (error) { throw storageError(error); }
    },
    save(value) {
      const nickname = validateNickname(value);
      try {
        const storage = getStorage();
        const existing = read(storage);
        const profile = existing ? { ...existing, nickname } : {
          version: 1, playerId: randomUUID(), nickname, accountType: 'guest', createdAt: now(),
        };
        migrateEconomy(profile);ensureArmory(profile);
        commit(storage,profile);
        return profile;
      } catch (error) { throw storageError(error); }
    },
  };
}
