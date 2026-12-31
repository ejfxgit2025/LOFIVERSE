import {lgBalance} from './economy.js';
import {ACHIEVEMENTS} from '../survival/journal/achievement-config.js';
const valid=n=>Number.isSafeInteger(n)&&n>=0;
// Optional, player-reported accounting only. Never changes the wallet or rewards.
export function validateEarnedLG(profile){
 const ledger=profile?.earnedLG;if(ledger===undefined)return;
 if(!ledger||ledger.version!==1||!valid(ledger.amount)||typeof ledger.complete!=='boolean')throw Error('Invalid recorded LG earnings.');
}
export function recordEarnedLG(profile,previous,spent=0){
 validateEarnedLG(previous);validateEarnedLG(profile);
 const known=ACHIEVEMENTS.reduce((sum,a)=>{const r=previous?.survivorSave?.achievements?.[a.id];return sum+(r&&r.gold===a.gold&&r.xp===a.xp?a.gold:0);},0);
 const saved=previous?.earnedLG;
 // An older client may preserve metadata without updating it. Keep only known
 // receipt income and downgrade an inconsistent completeness claim; never infer
 // earnings from a carried wallet balance or purchases.
 const ledger=saved?{version:1,amount:Math.max(saved.amount,known),complete:saved.complete&&saved.amount>=known&&saved.amount>=lgBalance(previous)}:{version:1,amount:known,complete:!previous};
 if(!valid(spent))throw Error('Invalid recorded LG spending.');
 // Add back this transaction's explicit spending: an upgrade can also unlock
 // an achievement, so a net wallet decrease can still contain earned income.
 const gain=previous?Math.max(0,lgBalance(profile)-lgBalance(previous)+spent):0;
 const amount=ledger.amount+gain;if(!valid(amount))throw Error('Recorded LG earnings exceed the supported range.');
 profile.earnedLG={version:1,amount,complete:ledger.complete};
}
