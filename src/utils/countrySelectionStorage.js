import { validateSelection, normalizeSelection, FREE_COUNTRY_LIMIT } from './entitlement';
export const GUEST_COUNTRY_SELECTION_KEY='swiss-tracker-guest-free-countries-v1';
export function readGuestSelection(storage,enabled=false){
 if(!enabled)return [];
 try{const r=validateSelection(JSON.parse(storage.getItem(GUEST_COUNTRY_SELECTION_KEY)));return r.valid?r.normalized:[];}catch{return [];}
}
export function saveGuestSelection(storage,picks,enabled=false){
 if(!enabled)return false;
 const r=validateSelection(picks);
 if(!r.valid||readGuestSelection(storage,true).some(id=>!r.normalized.includes(id)))return false;
 try{storage.setItem(GUEST_COUNTRY_SELECTION_KEY,JSON.stringify(r.normalized));return true;}catch{return false;}
}
// Requires authenticated append endpoint and account-bound owner predicate.
// Retain guest picks on conflict, a partial receipt, or owner change.
export async function migrateGuestSelection({storage,enabled=false,serverSelection,appendSelection,isCurrentOwner=()=>false}){
 if(!enabled||!isCurrentOwner())return {status:'disabled'};
 const guest=readGuestSelection(storage,true);
 if(!guest.length)return {status:'empty'};
 const merged=normalizeSelection([...normalizeSelection(serverSelection),...guest]);
 if(merged.length>FREE_COUNTRY_LIMIT)return {status:'conflict'};
 if(!appendSelection)return {status:'pending'};
 try{const receipt=await appendSelection(merged);
 if(!isCurrentOwner()||!validateSelection(receipt).valid||merged.some(id=>!receipt.includes(id)))return {status:'pending'};
 if(JSON.stringify(readGuestSelection(storage,true))!==JSON.stringify(guest))return {status:'pending'};
 storage.removeItem(GUEST_COUNTRY_SELECTION_KEY);return {status:'complete'};
 }catch{return {status:'pending'};}
}
