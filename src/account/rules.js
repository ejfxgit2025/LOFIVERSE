// Shared pure policy; the Edge Function and database enforce it independently.
export function nicknameProblem(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_]{3,16}$/.test(value)) return 'Use 3–16 ASCII letters, numbers or underscores.';
  const words=value.toLowerCase().replace(/[0123456789]/g,c=>({'0':'o','1':'i','2':'z','3':'e','4':'a','5':'s','6':'g','7':'t','8':'b','9':'g'}[c]));
  const compact=words.replace(/_/g,'').replace(/(.)\1+/g,'$1');
  const banned=['fuck','shit','bitch','cunt','nigger','nigga','faggot','fag','whore','slut','rape','rapist','nazi','hitler','porn','sex','cock','dick','asshole','motherfucker','fucker','fucking','fuk','bullshit','bastard','douche','twat','pussy','penis','vagina','kike','chink','gook','spic','tranny','retard','coon','dyke'];
  const tokens=value.toLowerCase().split(/_+/).map(w=>w.replace(/^\d+|\d+$/g,'').replace(/[0123456789]/g,c=>({'0':'o','1':'i','2':'z','3':'e','4':'a','5':'s','6':'g','7':'t','8':'b','9':'g'}[c])).replace(/(.)\1+/g,'$1'));
  if(banned.some(w=>compact===w.replace(/(.)\1+/g,'$1')||tokens.includes(w.replace(/(.)\1+/g,'$1')))||/^(fuck|niger|niga|fagot|cunt)/.test(compact)) return 'Choose a respectful nickname.';
  if(/^(admin|administrator|moderator|mod|support|official|developer|dev|lofiverse|frostid|system|staff)([0-9_].*)?$/.test(value.toLowerCase())||/^(lofiverse|oficial|admin|moderator|suport|developer|system|staf)/.test(compact)||/(oficial|admin|moderator|suport|developer|staf)$/.test(compact)) return 'That name is reserved. Choose your own identity.';
  return null;
}
export function survivorRank(level=1){return level>=50?{title:'Frost Legend',icon:'✦',color:'#ffd875'}:level>=30?{title:'Frost Master',icon:'❖',color:'#dda6ff'}:level>=20?{title:'Frost Elite',icon:'✧',color:'#75dcff'}:level>=10?{title:'Survivor',icon:'◆',color:'#a4eddf'}:level>=5?{title:'Scout',icon:'◇',color:'#a8d9f4'}:{title:'Recruit',icon:'△',color:'#bccbd8'};}
export const retryDelay=attempt=>Math.min(30000,1000*2**Math.min(attempt,5));
export function cloudDecision(base,remote,dirty){return remote===base?'write':dirty?'conflict':'restore';}
