import { useEffect,useRef,useState } from 'react';
import './UpgradePrompt.css';

// A new attemptId is issued by #309 for each new blocked action only.
// In production this remains unmounted unless the explicit rollout flag is true.
export function UpgradePrompt({enabled=false,unlimited=false,reason,attemptId,onCheckout,track,onDismiss,cooldownMs=30000}){
 const [visible,setVisible]=useState(false);
 const [checkoutError,setCheckoutError]=useState(false);
 const [busy,setBusy]=useState(false);
 const lastAttempt=useRef(null);
 const dismissedAt=useRef(-Infinity);
 const dialog=useRef(null);
 const closeButton=useRef(null);
 const onTrack=useRef(track);
 onTrack.current=track;
 const active=enabled&&!unlimited&&reason==='country_limit_reached'&&attemptId!=null;
 useEffect(()=>{
   if(!active){setVisible(false);return;}
   if(lastAttempt.current===attemptId)return;
   lastAttempt.current=attemptId;
   if(Date.now()-dismissedAt.current<cooldownMs)return;
   setCheckoutError(false);setVisible(true);onTrack.current?.('paywall_prompt_shown');
 },[active,attemptId,cooldownMs]);
 useEffect(()=>{
   const node=dialog.current;
   if(!active||!visible||!node)return;
   const restore=document.activeElement;
   node.showModal();
   closeButton.current?.focus();
   return ()=>{if(node.open)node.close();if(restore instanceof HTMLElement&&restore.isConnected)restore.focus();};
 },[active,visible]);
 if(!active||!visible)return null;
 const dismiss=()=>{dismissedAt.current=Date.now();setVisible(false);onDismiss?.();};
 const checkout=async()=>{
   if(!onCheckout||busy)return;
   setBusy(true);setCheckoutError(false);onTrack.current?.('paywall_cta_clicked');
   try{await onCheckout();}catch{setCheckoutError(true);}finally{setBusy(false);}
 };
 return <dialog ref={dialog} className="upgrade-prompt" aria-labelledby="upgrade-title" onCancel={e=>{e.preventDefault();dismiss();}}>
   <h2 id="upgrade-title">Want to mark more countries?</h2>
   <p>Your free plan includes five chosen countries. You can always view every tracker and your existing marks.</p>
   <p>Upgrading would unlock marking in all countries. Pricing and availability are not announced yet.</p>
   {checkoutError&&<p role="alert">Upgrade details are currently unavailable.</p>}
   <div className="upgrade-actions">
   <button ref={closeButton} type="button" onClick={dismiss}>Not now</button>
   <button type="button" disabled={!onCheckout||busy} onClick={checkout}>Explore upgrade</button>
   </div>
 </dialog>;
}
