(() => {
'use strict';
const $=id=>document.getElementById(id), text=new TextEncoder(), frame=$('view'), phrase=$('phrase');
let key=null, library=null, packs=new Map(), urls=new Map(), links=new Map(), routes=[], active=0, flag=0, watcher, monitor;
// Some older family files predate the book viewer.
const bookButton=document.createElement('button');
bookButton.id='book';bookButton.textContent='Family book';bookButton.hidden=true;
bookButton.onclick=()=>go('chronicle.html');
$('home').after(bookButton);
const peopleButton=document.createElement('button');
peopleButton.id='people';peopleButton.textContent='People';peopleButton.hidden=true;
peopleButton.onclick=()=>go('people.html');
$('home').after(peopleButton);
const compactBar=document.createElement('style');
compactBar.textContent='#bar #lock{position:sticky;right:0}#bar button{flex-shrink:0}@media(max-width:455px){#bar:has(#people:not([hidden])) button{padding-inline:3px!important;font-size:clamp(9px,2.72vw,11px)!important}#bar:has(#people:not([hidden])){padding-inline:3px!important;gap:2px!important}}@media(max-width:480px){#bar:has(#book:not([hidden])){gap:3px;padding-inline:3px}#bar:has(#book:not([hidden])) button{padding-inline:clamp(3px,1.2vw,6px);font-size:clamp(11px,3vw,12px)}}';
document.head.append(compactBar);
let archive, remembered=false, embedded=$('archive-content');
function volumeStore(mode,fn){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('family-archive-readonly',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('local');
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result, tx=db.transaction('local',mode), io=fn(tx.objectStore('local'));
   tx.oncomplete=()=>{db.close();resolve(io.result)};
   tx.onabort=()=>{db.close();reject(tx.error)};
  };
 });
}
function selectVolume(obj){
 if(!obj||obj.format!=='archive-v1'||!obj.salt||!obj.pieces?.library)throw Error('format');
 archive=obj;$('volume').hidden=true;$('saved').hidden=false;
}
if(embedded){
 selectVolume(JSON.parse(embedded.textContent));embedded.remove();embedded=null;
 $('chooser').hidden=true;$('guide').textContent='Enter the family passphrase to unlock this private copy on your device.';
 document.querySelector('main small').textContent='Your passphrase stays on this device.';
}else{
 volumeStore('readonly',s=>s.get('current')).then(v=>{if(v&&!archive){selectVolume(v);remembered=true;$('keep').checked=true}}).catch(()=>{});
}
$('forget').onclick=async()=>{
 archive=null;remembered=false;$('volume').value='';$('keep').checked=false; $('forget').disabled=true;
 $('status').textContent='';phrase.value='';try{await volumeStore('readwrite',s=>s.delete('current'))}catch{}finally{$('volume').hidden=false;$('saved').hidden=true;$('forget').disabled=false;}
};
$('volume').onchange=async()=>{
 const f=$('volume').files[0];if(!f)return;
 $('go').disabled=true;$('status').textContent='Reading the file on this device…';
 try{
  if(f.size>200000000){
   $('status').textContent='Choose a family file smaller than 200 MB.';
   $('volume').value='';return;
  }
  const txt=await f.text(), tag='<script type="application/json" id="archive-content">';
  const start=txt.indexOf(tag),end=txt.indexOf('<'+'/script>',start);
  if(start<0||end<0)throw Error();
  selectVolume(JSON.parse(txt.slice(start+tag.length,end)));$('status').textContent='';phrase.focus();
 }catch{$('status').textContent='Choose the original Family-Archive.html file.'; $('volume').value=''}finally{$('go').disabled=false}
};
async function fetchPart(n) {return decoded(archive.pieces[n])}
async function readPart(name,bytes,useKey) {
 return crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:text.encode(name)},useKey,bytes.slice(12));
}
function url(bytes,type){return URL.createObjectURL(new Blob([bytes],{type}));}
function decoded(data){return Uint8Array.from(atob(data),c=>c.charCodeAt(0));}
function warn(s){$('prompt').textContent=s;$('prompt').hidden=false}
$('prompt').onclick=()=>{$('prompt').hidden=true};
async function image(path){
 if(urls.has(path))return urls.get(path);
 const [pack,start,size]=library.media[path], before=key;
 if(!packs.has(pack))packs.set(pack,fetchPart(pack).then(b=>readPart(pack,b,before)).catch(e=>{packs.delete(pack);throw e}));
 const bin=await packs.get(pack);
 if(!key||before!==key)throw Error();
 if(!urls.has(path))urls.set(path,url(new Uint8Array(bin,start,size),'image/jpeg'));
 return urls.get(path);
}
function jump(doc,hash){
 const el=doc.getElementById(decodeURIComponent(hash.slice(1)));if(!el)return;
 if(el.tagName==='DETAILS'){doc.getElementById('clear')?.click();el.open=true}
 el.scrollIntoView({block:'start'});
}
function gallery(src){
 image(src).then(v=>{$('img').className='';$('img').src=v;$('save').href=v;$('save').download=src.split('/').at(-1);$('photo').showModal()}).catch(()=>warn('Unable to open that scan. Check the network and try again.'));
}
function file(path){
 const a=document.createElement('a');a.href=links.get(path);a.download=path.split('/').at(-1);a.click();
}
function attach(doc,hash){
 const win=frame.contentWindow;
 function render(el){
  const name=el.dataset.archiveSrc;
  if(library?.media[name])image(name).then(v=>{if(name===el.dataset.archiveSrc)el.src=v}).catch(()=>{if(key)warn('A scan could not load. Reopen the page to retry.')});
 }
 watcher=new win.IntersectionObserver(entries=>{for(const item of entries)if(item.isIntersecting){watcher.unobserve(item.target);render(item.target)}},{rootMargin:'250px'});
 function watch(el){
  if(el.nodeType!==1)return;
  if(el.matches('img[data-archive-src]'))watcher.observe(el);
  for(const im of el.querySelectorAll('img[data-archive-src]'))watcher.observe(im);
 }
 watch(doc.documentElement);
 monitor=new win.MutationObserver(ms=>{for(const m of ms)if(m.type==='attributes')watch(m.target);else for(const el of m.addedNodes)watch(el)});
 monitor.observe(doc.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-archive-src']});
 doc.addEventListener('click',e=>{
  const a=e.target.closest('a[href]');if(!a)return;
  const h=a.getAttribute('href');
  if(h.startsWith('blob:')||h.startsWith('data:'))return;
  if(/^https?:\/\//i.test(h)){a.target='_blank';a.rel='noopener noreferrer';return}
  if(h.startsWith('mailto:'))return;
  e.preventDefault();
  if(h[0]==='#'){jump(doc,h);return}
  const u=new URL(h,'https://local.invalid/'), name=u.pathname.slice(1);
  if(Object.hasOwn(library.pages,name))go(h);
  else if(Object.hasOwn(library.media,name))gallery(name);
  else if(links.has(name))file(name);
 },true);
 if(hash)requestAnimationFrame(()=>jump(doc,hash));
}
function go(h,push=true){
 if(!key)return;
 const u=new URL(h,'https://local.invalid/'), name=u.pathname.slice(1);
 if(!Object.hasOwn(library.pages,name))return;
 if(push){routes=routes.slice(0,active+1);active=routes.push(h)-1;history.pushState({slot:active},'',location.pathname)}
 watcher?.disconnect();monitor?.disconnect();
 let raw=library.pages[name];
 for(const [k,v] of links)if(k.endsWith('.js')||k.endsWith('.css'))raw=raw.replaceAll('"'+k+'"','"'+v+'"');
 const batch=++flag;
 frame.onload=()=>{if(key&&flag===batch)attach(frame.contentDocument,u.hash)};
 frame.srcdoc=raw.replace('new URLSearchParams(location.search)','new URLSearchParams('+JSON.stringify(u.search).replaceAll('<','\\u003c')+')');
}
function lock(){
 peopleButton.hidden=true;
 bookButton.hidden=true;
 flag++;watcher?.disconnect();monitor?.disconnect();frame.onload=null;
 frame.removeAttribute('srcdoc');frame.src='about:blank';$('photo').close();
 $('img').removeAttribute('src');$('save').removeAttribute('href');
 for(const x of [...urls.values(),...links.values()])URL.revokeObjectURL(x);
 key=null;library=null;urls.clear();packs.clear();links.clear();routes=[];active=0;
 phrase.value='';phrase.type='password';$('show').textContent='Show';$('show').setAttribute('aria-pressed','false');
 $('entry').hidden=false;$('reader').hidden=true;$('prompt').hidden=true;$('status').textContent='';
}
$('unlock').onsubmit=async(e)=>{
 e.preventDefault();
 if(!crypto.subtle||!window.DecompressionStream){$('status').textContent='Open the family reader in a recent version of Safari, Chrome or Firefox.';return}
 if(!archive){$('status').textContent='Choose Family-Archive.html first.';return}
 const salt=decoded(archive.salt);
 const normalized=phrase.value.toUpperCase().replace(/[\s-]+/g,'');
 if(!normalized)return;
 $('go').disabled=true;$('status').textContent='Unlocking…';
 try{
  const seed=await crypto.subtle.importKey('raw',text.encode(normalized),'PBKDF2',false,['deriveKey']);
  const [k,b]=await Promise.all([crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},seed,{name:'AES-GCM',length:256},false,['decrypt']),fetchPart('library')]);
  const data=await readPart('library',b,k);
  const unpacked=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  if(!$('chooser').hidden&&$('keep').checked!==remembered){
   try{await volumeStore('readwrite',s=>$('keep').checked?s.put(archive,'current'):s.delete('current'));remembered=$('keep').checked}
   catch{warn('Local storage is unavailable. Keep the family file for next time.')}
  }
  library=unpacked;key=k;phrase.value='';$('status').textContent='';
  for(const [file,[mime,bytes]] of Object.entries(library.files))links.set(file,url(decoded(bytes),mime));
  $('entry').hidden=true;$('reader').hidden=false;
  const old=location.pathname.split('/').pop();
  const hasBook=Object.hasOwn(library.pages,'chronicle.html');
  bookButton.hidden=!hasBook;
  const openBook=hasBook && location.search==='?view=chronicle';
  const hasPeople=Object.hasOwn(library.pages,'people.html');
  peopleButton.hidden=!hasPeople;
  const openPeople=hasPeople && /^\?view=(people|stats|directory)$/.test(location.search);
  const dest=openPeople?'people.html':openBook?'chronicle.html':library.routes[old]||'Family-tree.html';
  const safeQuery=/^\?(person=[a-z0-9_-]{1,18}|view=[a-z_]{1,18})$/i.test(location.search)?location.search:'';
  const safeHash=/^#[a-z0-9_-]{1,48}$/i.test(location.hash)?location.hash:'';
  routes=[dest+(openBook?'':safeQuery)+safeHash];active=0;history.replaceState({slot:0},'',location.pathname);
  go(routes[0],false);
 }catch(e){
  lock();$('status').textContent=e.name==='OperationError'?'That passphrase didn’t unlock the archive. Check it and try again.':'The archive could not load. Check your connection and refresh.';
  phrase.focus();
 }finally{$('go').disabled=false}
};
$('show').onclick=()=>{const show=phrase.type==='password';phrase.type=show?'text':'password';$('show').textContent=show?'Hide':'Show';$('show').setAttribute('aria-pressed',String(show))};
$('close').onclick=()=>$('photo').close();
$('img').onclick=$('fit').onclick=()=>$('img').classList.toggle('big');
$('home').onclick=()=>go('Family-tree.html');$('latest').onclick=()=>go('latest.html');
$('relatives').onclick=()=>go('branches.html#cousins');$('scans').onclick=()=>go('Family-tree.html?view=docs');
$('lock').onclick=lock;
addEventListener('popstate',e=>{const n=e.state?.slot;if(key && Number.isInteger(n)&&routes[n]){active=n;go(routes[n],false)}});
addEventListener('pagehide',lock);
})();
