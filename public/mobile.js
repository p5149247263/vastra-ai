'use strict';
const $=id=>document.getElementById(id), status=s=>$('status').textContent=s;
const money=(n,c='USD')=>new Intl.NumberFormat('en-US',{style:'currency',currency:c}).format(n);
const number=n=>n===null||n===undefined||n===''||!Number.isFinite(Number(n))?null:Number(n);
const positive=n=>number(n)>0?Number(n):null;
const DESCRIPTOR='HSV+grayscale texture+edge histogram v1';

let items=[],photo='',vector=[],rgbVector=[],stream,session=null,fx={rate:null,date:null,source:'Frankfurter',stale:true},rateRequest=null,captureVersion=0;
const legacyCache=new Map();
function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e}
function local(){try{return JSON.parse(localStorage.getItem('vastra-items')||'[]')}catch{return []}}
async function api(path,method='GET',body){const r=await fetch(session.url+path,{method,headers:{apikey:session.key,Authorization:'Bearer '+session.token,'Content-Type':'application/json',Prefer:'return=representation'},body:body?JSON.stringify(body):undefined});if(!r.ok)throw Error(await r.text());return r.status===204?[]:r.json()}
function readRateCache(){
 try{const q=JSON.parse(localStorage.getItem('vastra-fx')||'null');return q&&positive(q.rate)&&q.date?{...q,rate:Number(q.rate),stale:true}:null}catch{return null}
}
function publishRate(q){fx=q;refreshCurrencyDisplay();return q}
async function rate(force=false){
 const today=new Date().toISOString().slice(0,10),cached=readRateCache();
 if(!force&&cached&&cached.fetchedOn===today)return publishRate({...cached,stale:false});
 if(rateRequest)return rateRequest;
 if(cached&&!positive(fx.rate))publishRate(cached);
 rateRequest=(async()=>{
  try{
   const r=await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR');
   if(!r.ok)throw Error('Exchange-rate service unavailable');
   const d=await r.json(),v=positive(d.rates?.INR);
   if(!v||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.date||''))throw Error('Invalid USD/INR exchange rate');
   const q={rate:v,date:d.date,fetchedOn:today,source:'Frankfurter',stale:false};
   try{localStorage.setItem('vastra-fx',JSON.stringify(q))}catch{}
   return publishRate(q);
  }catch(e){
   if(cached||positive(fx.rate))return publishRate({...((cached)||fx),stale:true});
   throw Error('Exchange-rate service unavailable; USD conversions are unavailable until a rate is loaded.');
  }
 })();
 try{return await rateRequest}finally{rateRequest=null}
}
async function transactionRate(){
 const q=await rate();
 if(q.stale)throw Error('Only an older exchange rate is available. Retry before recording a new transaction.');
 return q
}
async function load(){items=session?await api('/rest/v1/items?select=*&order=created_at.desc'):local();render()}
async function save(item){if(session)await api('/rest/v1/items','POST',item);else localStorage.setItem('vastra-items',JSON.stringify([item,...local()]));await load()}
function stop(){if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;$('video').hidden=true;$('snap').hidden=true}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{for(const t of ['scan','purchase','inventory','dashboard','account'])$(t).hidden=t!==b.dataset.tab;$('camera').hidden=!['scan','purchase'].includes(b.dataset.tab);stop();status('');render()});
$('start').onclick=async()=>{try{stop();stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});$('video').srcObject=stream;$('video').hidden=false;$('snap').hidden=false}catch(e){status(e.message)}};
function describe(ctx,w,h){
 const data=ctx.getImageData(0,0,w,h).data, hsv=Array(48).fill(0),gray=Array(16).fill(0),edge=Array(16).fill(0);let n=0;
 for(let y=1;y<h-1;y+=2)for(let x=1;x<w-1;x+=2){const p=(y*w+x)*4,r=data[p]/255,g=data[p+1]/255,b=data[p+2]/255,max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;let hue=0;if(d){if(max===r)hue=((g-b)/d)%6;else if(max===g)hue=(b-r)/d+2;else hue=(r-g)/d+4;hue=(hue*60+360)%360}const sat=max?d/max:0,val=max;hsv[Math.min(7,Math.floor(hue/45))*6+Math.min(5,Math.floor(sat*6))]++;const lum=.299*r+.587*g+.114*b;gray[Math.min(15,Math.floor(lum*16))]++;const gx=Math.abs(data[p+4]-data[p-4]),gy=Math.abs(data[p+w*4]-data[p-w*4]);edge[Math.min(15,Math.floor(Math.min(255,gx+gy)/16))]++;n++}
 const a=[...hsv,...gray,...edge],norm=Math.hypot(...a)||1;return a.map(v=>v/norm)
}
function canvasFor(source,w,h,limit){
 if(!w||!h)throw Error('Camera not ready');
 const c=document.createElement('canvas'),scale=Math.min(1,limit/Math.max(w,h));
 c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
 const ctx=c.getContext('2d');ctx.drawImage(source,0,0,c.width,c.height);return {c,ctx}
}
function describeRGB(source,w,h){
 const {c,ctx}=canvasFor(source,w,h,640),p=ctx.getImageData(0,0,c.width,c.height).data,v=Array(64).fill(0);
 for(let i=0;i<p.length;i+=16)v[(p[i]>>6)*16+(p[i+1]>>6)*4+(p[i+2]>>6)]++;
 const norm=Math.hypot(...v)||1;return v.map(x=>x/norm)
}
function capture(source,w,h){
 const {c,ctx}=canvasFor(source,w,h,384);
 const current=describe(ctx,c.width,c.height),legacy=describeRGB(source,w,h);
 if(!Math.hypot(...current))throw Error('Photo too small for matching');
 photo=c.toDataURL('image/jpeg',.58);vector=current;rgbVector=legacy;captureVersion++;
 $('matches').replaceChildren();$('preview').src=photo;$('preview').hidden=false;
 status('Photo ready — colour, texture and pattern features extracted')
}
function validVector(v,size){return Array.isArray(v)&&v.length===size&&v.every(x=>typeof x==='number'&&Number.isFinite(x))&&Math.hypot(...v)>0}
function cosine(a,b){
 if(a.length!==b.length||!validVector(a,a.length)||!validVector(b,b.length))return null;
 const score=a.reduce((sum,x,k)=>sum+x*b[k],0)/(Math.hypot(...a)*Math.hypot(...b));
 return Math.min(1,Math.max(0,score))
}
function legacyImageVector(i){
 // Older versions stored a JPEG data URL. Re-encode in memory, never modify the record.
 if(typeof i.photo!=='string'||!i.photo.startsWith('data:image/'))return Promise.resolve(null);
 const cached=legacyCache.get(i.id);if(cached?.photo===i.photo)return cached.result;
 const result=new Promise(resolve=>{
  const im=new Image();let done=false;
  function finish(value){if(done)return;done=true;clearTimeout(timer);resolve(value)}
  const timer=setTimeout(()=>finish(null),4000);
  im.onload=()=>{try{const {c,ctx}=canvasFor(im,im.naturalWidth,im.naturalHeight,384),v=describe(ctx,c.width,c.height);finish(validVector(v,80)?v:null)}catch{finish(null)}};
  im.onerror=()=>finish(null);im.src=i.photo
 });
 legacyCache.set(i.id,{photo:i.photo,result});return result
}
async function matchItem(i,query,rgb){
 const descriptor=i.features?.descriptor;
 if(descriptor===DESCRIPTOR&&validVector(i.vector,80))return {i,s:cosine(query,i.vector),legacy:false};
 // A dimension is not enough to identify arbitrary newer descriptor formats.
 // A known 64-bin vector, or an original stored photo, allows safe legacy matching.
 const isRGB=(!descriptor||descriptor==='RGB histogram v1')&&validVector(i.vector,64);
 const reencoded=await legacyImageVector(i);
 if(reencoded)return {i,s:cosine(query,reencoded),legacy:false};
 if(isRGB&&validVector(rgb,64))return {i,s:cosine(rgb,i.vector),legacy:true};
 return null
}
$('snap').onclick=()=>{try{capture($('video'),$('video').videoWidth,$('video').videoHeight);stop()}catch(e){status(e.message)}};
$('file').onchange=()=>{const f=$('file').files[0];if(!f)return;const u=URL.createObjectURL(f),im=new Image();im.onload=()=>{try{capture(im,im.width,im.height)}catch(e){status(e.message)}finally{URL.revokeObjectURL(u)}};im.onerror=()=>{URL.revokeObjectURL(u);status('Unable to read photo')};im.src=u};
$('buy').purchase_date.value=new Date().toISOString().slice(0,10);
$('buy').onsubmit=async e=>{e.preventDefault();if(!photo)return status('Capture or select a product photo first');const d=Object.fromEntries(new FormData(e.target));for(const k of ['cost','extra','target','margin'])d[k]=Number(d[k]);try{const q=await transactionRate();const landed=d.cost+d.extra;const item={...d,id:crypto.randomUUID(),photo,vector,purchase_currency:'INR',target_currency:'USD',purchase_rate_to_usd:q.rate,landed_cost_usd:Number((landed/q.rate).toFixed(4)),item_code:'VAS-'+Date.now().toString(36).toUpperCase(),features:{descriptor:DESCRIPTOR},photo_urls:[photo]};await save(item);status('Purchase saved. Investment '+money(landed/q.rate)+' at $1 = ₹'+q.rate.toFixed(4)+' ('+q.date+')');photo='';vector=[];rgbVector=[];captureVersion++;$('preview').hidden=true;e.target.reset();e.target.purchase_date.value=new Date().toISOString().slice(0,10)}catch(e){status(e.message)}};
function nativeCost(i){
 const cost=number(i.cost),extra=number(i.extra??0);
 return cost===null||extra===null?null:cost+extra
}
const unavailable=()=>({value:null,estimated:false});
const value=(n,estimated=false)=>n===null||!Number.isFinite(n)?unavailable():({value:n,estimated});
function converted(n,r,estimated=false){return n===null||!positive(r)?unavailable():value(n/Number(r),estimated)}
function costUsd(i){
 const stored=number(i.landed_cost_usd),cost=nativeCost(i),purchaseRate=positive(i.purchase_rate_to_usd);
 if(stored!==null)return value(stored);
 if(purchaseRate)return converted(cost,purchaseRate);
 // A sale snapshot can provide a fixed estimate for a legacy purchase without a rate.
 return converted(cost,positive(i.sale_rate_to_inr)||positive(fx.rate),true)
}
function targetUsd(i){
 const n=number(i.target),currency=i.target_currency||'INR';
 if(currency==='USD')return value(n);
 if(currency==='INR')return converted(n,positive(fx.rate)||positive(i.purchase_rate_to_usd),true);
 return unavailable()
}
function soldUsd(i){
 const n=number(i.sold_price),currency=i.sold_currency||'INR';
 if(currency==='USD')return value(n);
 if(currency==='INR'){
  const r=positive(i.sale_rate_to_inr);
  return r?converted(n,r):converted(n,positive(fx.rate),true)
 }
 return unavailable()
}
function difference(a,b){return a.value===null||b.value===null?unavailable():value(a.value-b.value,a.estimated||b.estimated)}
function usdText(v){return v.value===null?'USD conversion unavailable':money(v.value)+(v.estimated?' (estimate)':'')}
function nativePrice(n,c){return n===null?'—':c==='USD'||c==='INR'?money(n,c):'Unknown currency'}
function quotedPrice(n,c,usd){
 return nativePrice(n,c)+(c==='INR'?' / '+usdText(usd):'')
}
function rateNote(){
 return positive(fx.rate)?'FX reference: $1 = ₹'+fx.rate.toFixed(4)+' ('+fx.date+(fx.stale?', cached / stale':'')+'). Historical estimates are not transaction snapshots.':'No FX reference available. Historical INR amounts remain in INR.'
}
function card(i,score,legacy=false){
 const a=node('article'),im=node('img');im.src=i.photo;im.alt=i.name;
 a.append(im,node('h3',i.name),node('small',i.item_code||i.id),node('p','Supplier: '+i.supplier+' | Purchased: '+i.purchase_date));
 const finances=node('div');a.append(finances);
 a.refreshCurrency=()=>{
  const cost=nativeCost(i),usd=costUsd(i),target=targetUsd(i),margin=number(i.margin);
  const min=usd.value!==null&&margin!==null&&margin>=0&&margin<100?value(usd.value/(1-margin/100),usd.estimated):unavailable();
  finances.replaceChildren(
   node('p','Investment: '+nativePrice(cost,'INR')+' / '+usdText(usd)),
   node('p','Target retail: '+quotedPrice(number(i.target),i.target_currency||'INR',target)+' | Minimum price: '+usdText(min)),
   node('p','Expected gross profit: '+usdText(difference(target,usd)))
  );
  if(i.sold_price!=null){
   const sale=soldUsd(i),profit=difference(sale,usd);
   finances.append(node('p','Sold: '+quotedPrice(number(i.sold_price),i.sold_currency||'INR',sale)+' | Gross profit: '+usdText(profit)+' | Buyer: '+(i.buyer||'')));
   if((i.sold_currency||'INR')==='INR'&&cost!==null&&number(i.sold_price)!==null)
    finances.append(node('p','Original INR gross profit: '+money(Number(i.sold_price)-cost,'INR')));
  }
 };
 a.refreshCurrency();
 if(score!==undefined)a.append(node('p',(legacy?'Legacy colour similarity ':'Visual similarity ')+Math.round(score*100)+'% — confirm product manually'));
 if(i.sold_price!=null)return a;
 const f=node('form'),price=node('input'),buyer=node('input'),b=node('button','Confirm item and record USD sale');price.type='number';price.min='.01';price.step='.01';price.required=true;price.placeholder='Actual sale price USD ($)';buyer.required=true;buyer.placeholder='Buyer / customer';f.append(price,buyer,b);f.onsubmit=async e=>{e.preventDefault();b.disabled=true;try{const q=await transactionRate(),sale={sold_price:Number(price.value),sold_currency:'USD',sale_rate_to_inr:q.rate,buyer:buyer.value,sold_at:new Date().toISOString()};if(session){const rows=await api('/rest/v1/items?id=eq.'+i.id+'&sold_price=is.null','PATCH',sale);if(!rows.length)throw Error('Item already sold or unavailable')}else{const all=local(),x=all.find(x=>x.id===i.id);if(!x||x.sold_price!=null)throw Error('Item unavailable');Object.assign(x,sale);localStorage.setItem('vastra-items',JSON.stringify(all))}await load();$('matches').replaceChildren();status('Sale recorded in USD. Rate: $1 = ₹'+q.rate.toFixed(4)+' ('+q.date+')')}catch(e){status(e.message)}finally{b.disabled=false}};a.append(f);return a}
$('match').onclick=async()=>{
 if(!vector.length)return status('Capture a photo first');
 const version=captureVersion,query=vector.slice(),rgb=rgbVector.slice(),active=items.filter(i=>i.sold_price==null);
 $('match').disabled=true;status('Comparing product photos...');
 try{
  const results=[];
  // Bound simultaneous image decoding on mobile devices.
  for(let offset=0;offset<active.length;offset+=8){
   const batch=await Promise.all(active.slice(offset,offset+8).map(i=>matchItem(i,query,rgb)));
   results.push(...batch.filter(x=>x&&x.s!==null));
   if(version!==captureVersion)return
  }
  if(version!==captureVersion)return;
  const same=results.filter(x=>!x.legacy).sort((a,b)=>b.s-a.s).slice(0,3);
  const fallback=results.filter(x=>x.legacy).sort((a,b)=>b.s-a.s).slice(0,3);
  const container=$('matches');
  container.replaceChildren(...same.map(x=>card(x.i,x.s)));
  if(fallback.length)container.append(node('h3','Legacy colour matches (separate scoring)'),...fallback.map(x=>card(x.i,x.s,true)));
  status(results.length?'Top visual matches — verify the correct item before sale.':active.length?'No compatible image descriptors. Check inventory manually.':'No active inventory');
 }catch(e){status(e.message)}finally{$('match').disabled=false}
};
function aggregate(label,rows){
 const known=rows.filter(x=>x.value!==null),missing=rows.length-known.length,estimated=known.some(x=>x.estimated);
 const total=known.reduce((sum,x)=>sum+x.value,0);
 if(missing&&!known.length)return label+': USD conversion unavailable ('+missing+' unconverted)';
 return label+': '+money(total)+(estimated?' (includes estimates)':'')+(missing?' — partial total ('+missing+' unconverted)':'')
}
function renderDashboard(){
 const active=items.filter(i=>i.sold_price==null),sold=items.filter(i=>i.sold_price!=null);
 const originalINR=sold.filter(i=>(i.sold_currency||'INR')==='INR'&&number(i.sold_price)!==null);
 $('dashboard').replaceChildren(node('h2','Business dashboard'),
 ...['Active stock: '+active.length,'Sold items: '+sold.length,
 aggregate('Remaining inventory investment',active.map(costUsd)),
 aggregate('Sales revenue',sold.map(soldUsd)),
 aggregate('Realized gross profit',sold.map(i=>difference(soldUsd(i),costUsd(i)))),
 'Original INR sales: '+money(originalINR.reduce((a,i)=>a+Number(i.sold_price),0),'INR'),
 rateNote()].map(x=>node('p',x)))
}
function refreshCurrencyDisplay(){
 for(const a of document.querySelectorAll('#inventory article,#matches article'))a.refreshCurrency?.();
 renderDashboard()
}
function render(){
 $('inventory').replaceChildren(node('h2','Inventory and sales history'),...items.map(i=>card(i)));
 renderDashboard()
}
async function auth(signup){const d=Object.fromEntries(new FormData($('login')));try{const u=new URL(d.url);if(u.protocol!=='https:'||!u.hostname.endsWith('.supabase.co'))throw Error('Enter HTTPS Supabase project URL');const r=await fetch(u.origin+'/auth/v1/'+(signup?'signup':'token?grant_type=password'),{method:'POST',headers:{apikey:d.key,'Content-Type':'application/json'},body:JSON.stringify({email:d.email,password:d.password})});const x=await r.json();if(!r.ok)throw Error(x.msg||x.message||'Authentication failed');if(!x.access_token)return status('Check email to confirm signup, then sign in');session={url:u.origin,key:d.key,token:x.access_token};await load();$('mode').textContent='Cloud account connected';status('Signed in')}catch(e){session=null;await load();$('mode').textContent='Local demo';status(e.message)}}
$('login').onsubmit=e=>{e.preventDefault();auth(false)};$('signup').onclick=()=>{if($('login').reportValidity())auth(true)};$('logout').onclick=()=>{session=null;$('mode').textContent='Local demo';load();status('Returned to local demo')};window.addEventListener('pagehide',stop);if('serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});load().catch(e=>status(e.message));rate().then(q=>status(q.stale?'Using cached FX for estimates only; retry before new transactions.':'Exchange rate loaded: $1 = ₹'+q.rate.toFixed(4)+' ('+q.date+')')).catch(e=>status(e.message));
