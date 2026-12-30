import { useState } from 'react';
import { FREE_COUNTRY_LIMIT as LIMIT, normalizeSelection, validateSelection } from '../../utils/entitlement';
import './CountrySelection.css';

// Controlled entry point: only show when explicitly enabled by gate owner.
export function CountrySelection({ enabled = false, unlimited = false, countries = [], selected = [], onConfirm, onClose, saving = false, error = '' }) {
 const existing = normalizeSelection(selected);
 const [draft,setDraft] = useState(existing);
 const [search,setSearch] = useState('');
 if (!enabled || unlimited) return null;
 const picks = normalizeSelection([...existing,...draft]);
 const ids = new Set(countries.map(c=>c.id));
 const matches = countries.filter(c=>c.name.toLowerCase().includes(search.trim().toLowerCase()));
 const toggle = id=>setDraft(prev=>existing.includes(id)||!ids.has(id)?prev:prev.includes(id)?prev.filter(x=>x!==id):normalizeSelection([...existing,...prev]).length<LIMIT?[...prev,id]:prev);
 return <section aria-labelledby="country-selection-title" className="country-selection">
 <h2 id="country-selection-title">Choose your free countries</h2>
 <p>Choose up to five countries to mark. All trackers and previous marks remain viewable. Confirmed choices cannot currently be swapped.</p>
 <p aria-live="polite">{picks.length}/{LIMIT} selected</p>
 <label>Search countries<input value={search} onChange={e=>setSearch(e.target.value)}/></label>
 <ul>{matches.map(c=><li key={c.id}><label><input type="checkbox" checked={picks.includes(c.id)} disabled={saving||existing.includes(c.id)||(!picks.includes(c.id)&&picks.length>=LIMIT)} onChange={()=>toggle(c.id)}/>{c.name}{existing.includes(c.id)&&' (confirmed)'}</label></li>)}</ul>
 {!matches.length&&<p>No matching countries.</p>}
 {error&&<p role="alert">{error}</p>}
 <div className="country-selection-actions"><button type="button" disabled={saving} onClick={onClose}>Cancel</button><button type="button" disabled={saving||!validateSelection(picks).valid||!picks.every(id=>ids.has(id))||picks.length===existing.length||!onConfirm} onClick={()=>onConfirm(picks)}>Confirm selection</button></div>
 </section>;
}
export function CountrySelectionSummary({enabled=false,unlimited=false,selected=[],countries=[],onChoose}){
 if(!enabled)return null;
 if(unlimited)return <section aria-label="Country selection">Unlimited countries</section>;
 const picks=normalizeSelection(selected);
 return <section aria-label="Country selection" className="country-selection"><h3>Your free countries</h3><p>{picks.length}/{LIMIT} selected · {Math.max(0,LIMIT-picks.length)} slots left</p><ul>{picks.map(id=><li key={id}>{countries.find(c=>c.id===id)?.name??id}</li>)}</ul>{picks.length<LIMIT&&<button type="button" onClick={onChoose} disabled={!onChoose}>Choose more countries</button>}</section>;
}
export function CountryLockBadge({enabled=false,unlimited=false,selected=[],countryId}){
 if(!enabled||unlimited||normalizeSelection(selected).includes(countryId)||normalizeSelection(selected).length<LIMIT)return null;
 return <span className="country-lock-badge" aria-label="Read-only tracker"><span aria-hidden="true">🔒</span> Read-only</span>;
}
