import { render,screen,fireEvent,cleanup,waitFor } from '@testing-library/react';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { UpgradePrompt } from './UpgradePrompt';
beforeEach(()=>{
 vi.stubGlobal('HTMLDialogElement',window.HTMLDialogElement);
 Object.defineProperties(HTMLDialogElement.prototype,{showModal:{configurable:true,value:function(){this.setAttribute('open','')}},close:{configurable:true,value:function(){this.removeAttribute('open')}}});
});
afterEach(cleanup);
const blocked={enabled:true,reason:'country_limit_reached',attemptId:'1'};
it('off, unlimited and nonblocked actions stay silent',()=>{
 const track=vi.fn();const {rerender}=render(<UpgradePrompt {...blocked} enabled={false} track={track}/>);
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 rerender(<UpgradePrompt {...blocked} unlimited track={track}/>);expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 rerender(<UpgradePrompt {...blocked} reason="selected_country" track={track}/>);expect(track).not.toHaveBeenCalled();
});
it('dismisses via cancel and respects cooldown + new attempt',()=>{
 const track=vi.fn();const {rerender}=render(<UpgradePrompt {...blocked} track={track} />);
 const dialog=screen.getByRole('dialog');
 expect(screen.getByRole('button',{name:'Not now'})).toHaveFocus();
 fireEvent(dialog,new Event('cancel',{bubbles:true,cancelable:true}));
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 rerender(<UpgradePrompt {...blocked} attemptId="2" track={track}/>);expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 expect(track.mock.calls).toEqual([['paywall_prompt_shown']]);
 vi.spyOn(Date,'now').mockReturnValue(Date.now()+31000);
 rerender(<UpgradePrompt {...blocked} attemptId="3" track={track}/>);expect(screen.getByRole('dialog')).toBeInTheDocument();
});
it('CTA disabled by default; injected stub called once, analytics no payload',async()=>{
 const track=vi.fn();const onCheckout=vi.fn().mockRejectedValue(new Error('not available'));
 const {rerender}=render(<UpgradePrompt {...blocked} track={track}/>);
 expect(screen.getByRole('button',{name:'Explore upgrade'})).toBeDisabled();
 rerender(<UpgradePrompt {...blocked} track={track} onCheckout={onCheckout}/>);
 fireEvent.click(screen.getByRole('button',{name:'Explore upgrade'}));
 await waitFor(()=>expect(screen.getByRole('alert')).toBeInTheDocument());
 expect(onCheckout).toHaveBeenCalledTimes(1);
 expect(track.mock.calls).toEqual([['paywall_prompt_shown'],['paywall_cta_clicked']]);
});
