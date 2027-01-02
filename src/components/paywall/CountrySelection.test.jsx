import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CountrySelection, CountrySelectionSummary, CountryLockBadge } from './CountrySelection';
import { saveGuestSelection, readGuestSelection, migrateGuestSelection } from '../../utils/countrySelectionStorage';
afterEach(cleanup);
const countries=['Alba','Britain','Canada','Denmark','Estonia','France'].map((name,i)=>({id:String(i),name}));
it('default off renders nothing and does not persist',()=>{
 const {container}=render(<><CountrySelection countries={countries}/><CountrySelectionSummary/><CountryLockBadge countryId="x"/></>);
 expect(container).toBeEmptyDOMElement();expect(saveGuestSelection(localStorage,['0'])).toBe(false);expect(localStorage.length).toBe(0);
});
it('search, counter and confirm; sixth disabled and confirmed cannot swap',()=>{
 const onConfirm=vi.fn();render(<CountrySelection enabled countries={countries} selected={['0']} onConfirm={onConfirm}/>);
 expect(screen.getByLabelText('Alba (confirmed)')).toBeDisabled();
 fireEvent.change(screen.getByLabelText('Search countries'),{target:{value:'Canada'}});
 expect(screen.queryByText('Britain')).not.toBeInTheDocument();
 fireEvent.click(screen.getByLabelText('Canada'));fireEvent.change(screen.getByLabelText('Search countries'),{target:{value:''}});
 ['Britain','Denmark','Estonia'].forEach(name=>fireEvent.click(screen.getByLabelText(name)));
 expect(screen.getByText('5/5 selected')).toBeInTheDocument();expect(screen.getByLabelText('France')).toBeDisabled();
 fireEvent.click(screen.getByText('Confirm selection'));expect(onConfirm).toHaveBeenCalledWith(['0','2','1','3','4']);
});
it('shows read-only badge and chosen list',()=>{
 render(<><CountrySelectionSummary enabled countries={countries} selected={['0','1','2','3','4']}/><CountryLockBadge enabled selected={['0','1','2','3','4']} countryId="5"/></>);
 expect(screen.getByText(/0 slots left/)).toBeInTheDocument();expect(screen.getByLabelText('Read-only tracker')).toBeInTheDocument();
});
it('guest picks append only and migration retains on conflict or account change',async()=>{
 expect(saveGuestSelection(localStorage,['0','1'],true)).toBe(true);expect(saveGuestSelection(localStorage,['1'],true)).toBe(false);
 const appendSelection=vi.fn();
 expect(await migrateGuestSelection({storage:localStorage,enabled:true,serverSelection:['2','3','4','5'],appendSelection,isCurrentOwner:()=>true})).toEqual({status:'conflict'});expect(appendSelection).not.toHaveBeenCalled();
 let current=true;expect(await migrateGuestSelection({storage:localStorage,enabled:true,serverSelection:[],appendSelection:async p=>{current=false;return p},isCurrentOwner:()=>current})).toEqual({status:'pending'});
 expect(readGuestSelection(localStorage,true)).toEqual(['0','1']);
 expect(await migrateGuestSelection({storage:localStorage,enabled:true,serverSelection:['2'],appendSelection:async p=>p,isCurrentOwner:()=>true})).toEqual({status:'complete'});expect(readGuestSelection(localStorage,true)).toEqual([]);
});
