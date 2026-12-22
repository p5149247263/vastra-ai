const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../public/mobile.js'),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
class Element {
 constructor(tag='div'){this.tag=tag;this.children=[];this.textContent='';this.dataset={};this.hidden=false;this.value='';}
 append(...children){this.children.push(...children)}
 replaceChildren(...children){this.children=children}
 get text(){return [this.textContent,...this.children.map(x=>x.text)].join(' ')}
 all(tag){return this.children.flatMap(x=>[...(x.tag===tag?[x]:[]),...x.all(tag)])}
}
function fixture(rows=[], {cache=null,fetcher=()=>Promise.reject(Error('offline')),badCache=false}={}){
 const elements=new Map(),local=new Map([['vastra-items',JSON.stringify(rows)]]);
 if(cache)local.set('vastra-fx',JSON.stringify(cache));if(badCache)local.set('vastra-fx','{broken');
 const $=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 $('buy').purchase_date=new Element('input');$('buy').reset=()=>{};
 const tabs=['scan','purchase','inventory','dashboard','account'].map(t=>Object.assign(new Element('button'),{dataset:{tab:t}}));
 const imageData=new Uint8ClampedArray(8*8*4);
 for(let i=0;i<imageData.length;i+=4){imageData[i]=i%24?188:250;imageData[i+1]=i%24?24:210;imageData[i+2]=58;imageData[i+3]=255}
 const image={width:8,height:8,pixels:imageData};
 class Canvas extends Element{
  constructor(){super('canvas');this.width=8;this.height=8;this.pixels=imageData}
  getContext(){return {drawImage:im=>{this.pixels=im.pixels||imageData},getImageData:()=>({data:this.pixels})}}
  toDataURL(){return 'data:image/jpeg;base64,fixture'}
 }
 class MockImage{
  set src(url){this.naturalWidth=8;this.naturalHeight=8;this.pixels=imageData;queueMicrotask(()=>url.includes('fixture')?this.onload():this.onerror())}
 }
 const document={getElementById:$,createElement:t=>t==='canvas'?new Canvas():new Element(t),querySelectorAll:s=>s==='[data-tab]'?tabs:[...$('inventory').all('article'),...$('matches').all('article')]};
 const scope={document,window:{addEventListener(){}},navigator:{},localStorage:{getItem:k=>local.get(k)||null,setItem:(k,v)=>local.set(k,v)},fetch:(...args)=>fetcher(...args),Image:MockImage,setTimeout,clearTimeout,queueMicrotask,FormData:class {constructor(form){this.form=form}*[Symbol.iterator](){yield*Object.entries(this.form.values)}},crypto:{randomUUID:()=> 'new-id'},console};
 vm.createContext(scope);vm.runInContext(source+'\n globalThis.hooks={capture,describe,describeRGB,matchItem,cosine,rate,transactionRate,costUsd,targetUsd,soldUsd,difference,aggregate,render,load,getItems:()=>items,getRate:()=>fx};',scope);
 return {hooks:scope.hooks,$,local,image,tabs,scope}
}
const legacy={id:'legacy',name:'Legacy sold',cost:1500,extra:200,target:3150,margin:20,sold_price:3150,target_currency:'INR',sold_currency:'INR',buyer:'Synthetic'};
const modern={id:'modern',name:'New sold',cost:1500,extra:200,target:35,margin:20,sold_price:35,target_currency:'USD',sold_currency:'USD',purchase_rate_to_usd:90,sale_rate_to_inr:90,landed_cost_usd:18.8889};
const quote=(rate=90)=>({ok:true,json:async()=>({date:'2026-12-21',rates:{INR:rate}})});
const event=()=>({preventDefault(){},target:null});
test('cold or failed FX: preserve legacy INR, report partial USD totals, do not invent USD profit',async()=>{
 const {hooks,$}=fixture([legacy,modern],{badCache:true});await tick();
 assert.match($('dashboard').text,/Sales revenue: \$35.00 — partial total \(1 unconverted\)/);
 assert.match($('dashboard').text,/Realized gross profit: \$16.11 — partial total/);
 assert.match($('inventory').text,/Sold: ₹3,150.00 \/ USD conversion unavailable/);
 assert.doesNotMatch($('inventory').text,/\$3,150/);
 assert.match($('inventory').text,/Original INR gross profit: ₹1,450.00/);
 assert.equal(hooks.soldUsd({...legacy,sold_currency:undefined}).value,null);
 assert.equal(hooks.costUsd(modern).value,18.8889);
 assert.equal(hooks.difference(hooks.soldUsd(modern),hooks.costUsd(modern)).value,35-18.8889);
});
test('rate arrives after initial render: legacy totals rerender as estimates, source date preserved',async()=>{
 let resolve;const f=fixture([legacy],{fetcher:()=>new Promise(r=>resolve=r)});
 await tick();assert.match(f.$('dashboard').text,/Sales revenue: USD conversion unavailable/);
 resolve(quote());await tick();await tick();
 assert.match(f.$('dashboard').text,/Sales revenue: \$35.00 \(includes estimates\)/);
 assert.match(f.$('dashboard').text,/Realized gross profit: \$16.11 \(includes estimates\)/);
 assert.match(f.$('inventory').text,/Sold: ₹3,150.00 \/ \$35.00 \(estimate\)/);
 assert.equal(f.hooks.getRate().date,'2026-12-21');
 assert.equal(JSON.parse(f.local.get('vastra-fx')).fetchedOn,new Date().toISOString().slice(0,10));
});
test('cached stale FX is visible and cannot record a transaction',async()=>{
 const f=fixture([legacy],{cache:{rate:90,date:'2026-12-18',fetchedOn:'2026-12-18'}});await tick();
 assert.match(f.$('dashboard').text,/cached \/ stale/);
 await assert.rejects(f.hooks.transactionRate(),/older exchange rate/);
 assert.equal(f.hooks.soldUsd(legacy).value,35);
});
test('daily cache uses fetch date, not the reference observation date',async()=>{
 const today=new Date().toISOString().slice(0,10);let calls=0;
 const f=fixture([legacy],{cache:{rate:90,date:'2026-12-21',fetchedOn:today},fetcher:()=>{calls++;return quote()}});
 await tick();const q=await f.hooks.transactionRate();assert.equal(calls,0);assert.equal(q.date,'2026-12-21');assert.equal(q.stale,false)
});
test('known historical USD sale snapshot is unchanged when FX moves',async()=>{
 const f=fixture([modern],{fetcher:async()=>quote(100)});await tick();
 assert.match(f.$('dashboard').text,/Realized gross profit: \$16.11/);
 assert.equal(f.hooks.soldUsd(modern).value,35);
 const oldPurchaseNewSale={...modern,purchase_rate_to_usd:null,landed_cost_usd:null};
 assert.equal(f.hooks.costUsd(oldPurchaseNewSale).value,1700/90);
 assert.equal(f.hooks.costUsd(oldPurchaseNewSale).estimated,true);
});
test('descriptor matching re-encodes an old photo, uses same-format RGB fallback, and rejects unknown vectors',async()=>{
 const f=fixture([],{fetcher:async()=>quote()});await tick();
 const rgb=f.hooks.describeRGB(f.image,8,8),query=f.hooks.describe({getImageData:()=>({data:f.image.pixels})},8,8);
 const stored={id:'legacy-photo',name:'Old photo',photo:'data:image/jpeg;base64,fixture',vector:rgb};
 const normal=await f.hooks.matchItem(stored,query,rgb);assert.equal(normal.legacy,false);assert.ok(normal.s>.999);
 const fallback=await f.hooks.matchItem({...stored,id:'legacy-fallback',photo:''},query,rgb);assert.equal(fallback.legacy,true);assert.ok(fallback.s>.999);
 assert.equal(await f.hooks.matchItem({...stored,photo:'',features:{descriptor:'unknown'}},query,rgb),null);
 assert.equal(f.hooks.cosine(query,rgb),null);
 const newMatch=await f.hooks.matchItem({id:'new',features:{descriptor:'HSV+grayscale texture+edge histogram v1'},vector:query},query,rgb);
 assert.ok(newMatch.s>.999);assert.equal(newMatch.legacy,false);assert.equal(stored.vector.length,64);
});
test('actual capture, match, purchase, and sale handlers: synthetic local data only',async()=>{
 const f=fixture([],{fetcher:async()=>quote()});await tick();
 const rgb=f.hooks.describeRGB(f.image,8,8);
 const old={...legacy,id:'old',name:'Old fabric',sold_price:null,photo:'data:image/jpeg;base64,fixture',vector:rgb};
 f.local.set('vastra-items',JSON.stringify([old]));await f.hooks.load();
 f.hooks.capture(f.image,8,8);await f.$('match').onclick();
 assert.match(f.$('matches').text,/Old fabric/);assert.match(f.$('matches').text,/Visual similarity 100%/);
 f.$('buy').values={name:'New fabric',supplier:'Test',purchase_date:'2026-12-22',cost:'1500',extra:'200',target:'35',margin:'20'};
 await f.$('buy').onsubmit({...event(),target:f.$('buy')});assert.match(f.$('status').textContent,/Purchase saved/);
 const item=f.hooks.getItems().find(i=>i.name==='New fabric');assert.equal(item.target_currency,'USD');assert.equal(item.purchase_rate_to_usd,90);assert.equal(item.vector.length,80);
 const card=f.$('inventory').all('article').find(a=>a.text.includes('New fabric')),form=card.all('form')[0],input=form.all('input');
 input[0].value='35';input[1].value='Test buyer';await form.onsubmit(event());
 assert.match(f.$('status').textContent,/Sale recorded in USD/);
 assert.match(f.$('dashboard').text,/Realized gross profit: \$16.11/);
 const saved=JSON.parse(f.local.get('vastra-items')).find(i=>i.name==='New fabric');assert.equal(saved.sold_price,35);assert.equal(saved.sale_rate_to_inr,90);assert.equal(saved.sold_currency,'USD');
 assert.equal(JSON.parse(f.local.get('vastra-items')).find(i=>i.id==='old').vector.length,64)
});
