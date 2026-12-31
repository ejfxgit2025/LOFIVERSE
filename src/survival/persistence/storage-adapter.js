// Future Supabase implementations can implement this asynchronous port without
// introducing credentials, auth or network calls into gameplay modules.
// read(playerId) -> { revision, profile } | null
// write(playerId, {revision, profile}, expectedRevision) -> same envelope
// The live local guest store remains synchronous for same-input atomic rewards.
export function createLocalProfileAdapter({storage=globalThis.localStorage,prefix='lofiverse.sync.'}={}){
 return {
  async read(playerId){const raw=storage.getItem(prefix+playerId);return raw?JSON.parse(raw):null;},
  async write(playerId,value,expectedRevision=0){
   if(!value?.profile||value.profile.playerId!==playerId)throw Error('Profile identity mismatch');
   const raw=storage.getItem(prefix+playerId),current=raw?JSON.parse(raw):null;
   if((current?.revision||0)!==expectedRevision)throw Error('Save conflict; reload before replacing');
   const saved={revision:expectedRevision+1,profile:value.profile};storage.setItem(prefix+playerId,JSON.stringify(saved));return saved;
  },
 };
}
// The production synchronous adapter preserves the existing profile key.
export function createLocalGuestStorage(storage=globalThis.localStorage){return {getItem:key=>storage.getItem(key),setItem:(key,value)=>storage.setItem(key,value)};}
