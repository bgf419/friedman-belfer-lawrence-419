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
const documentsView=createDocuments({image,links,go,touch});
const updatesView=createUpdates({go,openRecord(id){
 go('documents.html');
 if(!documentsView.openRecord(id))warn('That record is missing from this edition’s index.');
}});
let online=true, remote=null, generation=0;
const latestEdition=Number(window.archiveEdition)||0;
let archive, remembered=false, savedEdition=0, selected=false;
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
let localFile=null, offsets=new Map();
const defaultGuide='Choose the latest encrypted Family-Archive.html, then enter your family passphrase.';
async function readSlice(file,start,end){
 return new TextDecoder('utf-8',{fatal:true}).decode(await file.slice(start,end).arrayBuffer());
}
async function indexFile(file){
 const tag='<script type="application/json" id="archive-content">';
 const head=await file.slice(0,65536).arrayBuffer(), headText=new TextDecoder('latin1').decode(head);
 let pos=headText.indexOf(tag);
 if(pos<0)throw Error('format');
 pos+=tag.length;
 const prefix=await readSlice(file,pos,pos+512);
 const meta=prefix.match(/^\s*\{\s*"format"\s*:\s*"archive-v1"\s*,\s*"salt"\s*:\s*"([A-Za-z0-9+/=]+)"\s*,\s*"pieces"\s*:\s*\{/);
 if(!meta)throw Error('format');
 const table=new Map();
 let base=pos+meta[0].length,carry='',start=-1,label;
 while(base<file.size){
  const chunk=new TextDecoder('latin1').decode(await file.slice(base,base+1024*1024).arrayBuffer());
  let i=0;
  while(i<chunk.length){
   if(start>=0){
    const end=chunk.indexOf('"',i);
    if(end<0)break;
    if(base+end-start<40||(base+end-start)%4!==0||table.has(label))throw Error('format');
    table.set(label,[start,base+end]);i=end+1;start=-1;
   }
   const str=carry+chunk.slice(i,i+512);
   if(/^\s*}\s*}\s*<\/script>/.test(str)){
    if(!table.has('library'))throw Error('format');
    offsets=table;localFile=file;return {format:'archive-v1',salt:meta[1],pieces:{library:true}};
   }
   const match=str.match(/^\s*,?\s*"([\w.-]{1,128})"\s*:\s*"/);
   if(!match){
    if(str.length>=512)throw Error('format');
    carry=str;break;
   }
   label=match[1];i+=match[0].length-carry.length;carry='';start=base+i;
  }
  base+=chunk.length;
 }
 throw Error('incomplete');
}
async function selectFile(file){
 const indexed=await indexFile(file);
 selectVolume(indexed);
}
function controls(disabled) {
 for (const id of ['online','switch','restore','forget','volume','different','go','keep']) $(id).disabled=disabled;
}
function fileHint() {
 const info=remembered && savedEdition ? 'Saved edition '+savedEdition+' · ' : '';
 $('available').textContent=info+(latestEdition ? 'Latest announced edition '+latestEdition : 'Enter the passphrase to check for updates.');
}
function stateOnline(){
 resetChoice();online=true;
 $('chooser').hidden=true;$('online').hidden=true;$('switch').hidden=false;
 $('restore').hidden=!remembered;$('forget').hidden=!remembered;
 $('guide').textContent=location.search==='?view=updates' ?
   'Enter the family passphrase to see what changed and which questions are still open.' :
   'Enter the family passphrase to see the latest tree, documents and research updates.';
 document.querySelector('main small').textContent='Your passphrase stays on this device. Scans load as you open them.';
 fileHint();
}
function stateSaved(){
 online=false;$('online').hidden=false;
 selected=false;
 $('guide').textContent=latestEdition && savedEdition && savedEdition<latestEdition ?
   'A newer edition is available. Choose the new file below, or open your saved copy.' :
   'Enter the family passphrase to open your saved copy. To update the tree, choose a newer file below.';
 $('chooser').hidden=true;$('switch').hidden=false;$('forget').hidden=false;$('restore').hidden=true;
 document.querySelector('main small').textContent='The encrypted file and your passphrase stay on this device.';
 fileHint();
}
function stateNew(){
 online=false;$('online').hidden=false;
 $('chooser').hidden=false;$('switch').hidden=true;$('keep').checked=false;
 $('forget').hidden=!remembered;$('restore').hidden=!remembered;
 $('volume').hidden=false;$('saved').hidden=true;$('guide').textContent=defaultGuide;
 document.querySelector('main small').textContent=remembered ?
   'Your saved file stays in place until the replacement opens. Uncheck Save to open a file just this once.' :
   'The file stays on this device. Only save a copy in a private browser profile you trust.';
 fileHint();
}
function resetChoice() {
 archive=null;localFile=null;offsets.clear();selected=false;$('volume').value='';
 $('status').textContent='';phrase.value='';
}
async function loadRemembered() {
 controls(true);resetChoice();
 try {
  const [v,version]=await Promise.all(['current','edition'].map(k=>volumeStore('readonly',s=>s.get(k))));
  remembered=Boolean(v);savedEdition=Number(version)||0;
  if (v) {
   if(v instanceof Blob)await selectFile(v);
   else selectVolume(v);
   stateSaved();
  }else stateNew();
 } catch {
  stateNew();
  if(remembered)$('status').textContent='The saved copy could not be read. Choose a complete family file.';
 } finally {controls(false)}
}
stateOnline();
// Discover a saved copy without reading it into memory before the visitor chooses it.
Promise.all([volumeStore('readonly',s=>s.getKey('current')),volumeStore('readonly',s=>s.get('edition'))])
.then(([id,version])=>{
 if(online && !key && id){
  remembered=true;savedEdition=Number(version)||0;
  $('restore').hidden=$('forget').hidden=false;fileHint();
 }
}).catch(()=>{});
$('online').onclick=()=>{stateOnline();phrase.focus()};
$('reopen').onclick=()=>{lock();stateOnline();phrase.focus()};
function pick() {
 $('volume').value='';
 $('volume').click();
}
$('switch').onclick=$('different').onclick=pick;
$('restore').onclick=loadRemembered;
$('forget').onclick=async()=>{
 if(!confirm('Remove the encrypted copy from this browser? Any downloaded file will stay on your device.'))return;
 controls(true);
 try{
  await volumeStore('readwrite',s=>{s.delete('edition');return s.delete('current')});
  resetChoice();remembered=false;savedEdition=0;stateOnline();
 }catch{$('status').textContent='Could not remove the saved copy. Check browser storage.'}
 finally{controls(false)}
};
$('volume').onchange=async()=>{
 const f=$('volume').files[0];if(!f)return;
 if(key)lock();
 resetChoice();stateNew();controls(true);$('status').textContent='Reading the family file…';
 try{
  const indexed=await indexFile(f);
  stateNew();selectVolume(indexed);selected=true;
  $('saved').querySelector('span').textContent='File ready · '+(f.size/1048576).toFixed(1)+' MB';
  $('status').textContent='';phrase.focus();
 }catch{
  $('status').textContent='Choose the original, complete Family-Archive.html file.';$('volume').value='';
 }finally{controls(false)}
};
$('edition').onclick=()=>$('updatePanel').showModal();
$('dismissUpdate').onclick=()=>$('updatePanel').close();
$('chooseUpdate').onclick=()=>{$('updatePanel').close();pick()};
async function rememberFile(edition) {
 if(!selected)return;
 if(!$('keep').checked)return;
 if(remembered && !savedEdition && (!edition || edition<latestEdition)){
  warn('This file is open for this visit. Your previous saved copy has been kept.');return;
 }
 // Check and replace in one transaction so a stale tab cannot downgrade another tab.
 const didSave=await new Promise((resolve,reject)=>{
  const request=indexedDB.open('family-archive-readonly',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('local');
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('local','readwrite'),store=tx.objectStore('local');
   let written=false;
   tx.oncomplete=()=>{db.close();resolve(written)};
   tx.onabort=()=>{db.close();reject(tx.error)};
   const read=store.get('edition');
   read.onsuccess=()=>{
    if((Number(read.result)||0)>edition)return;
    try {
     store.put(localFile ? localFile.slice(0,localFile.size) : archive,'current');
     store.put(edition,'edition');
     written=true;
    }catch{tx.abort()}
   };
  };
 });
 if(!didSave){warn('An older edition is open for this visit. The newer saved file was kept.');return}
 remembered=true;savedEdition=edition;stateSaved();
}
function showEdition({edition,people}){
 const name=edition?'Edition '+edition:'Family file';
 const older=edition && latestEdition>edition;
 $('edition').textContent=name+(older?' · Newer available':online?' · Online':' · File');
 $('edition').classList.toggle('older',Boolean(older));
 $('editionInfo').textContent=name+(people?' · '+people.toLocaleString()+' people':'');
 $('editionNote').textContent=older?'Edition '+latestEdition+' is available. This browser is still using an earlier file.':
  online ? 'This was the latest edition when you unlocked the archive. See Updates for changes and open questions.' : 'You are reading a local backup. Open online to check for updates.';
}
async function fetchPart(n){
 if(online)return remote.part(n);
 if(!localFile)return decoded(archive.pieces[n]);
 const [start,end]=offsets.get(n);
 return decoded(await readSlice(localFile,start,end));
}
async function readPart(name,bytes,useKey) {
 return crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:text.encode(name)},useKey,bytes.slice(12));
}
function url(bytes,type){return URL.createObjectURL(new Blob([bytes],{type}));}
function decoded(data){if(Uint8Array.fromBase64)return Uint8Array.fromBase64(data);const s=atob(data),v=new Uint8Array(s.length);for(let i=0;i<s.length;i++)v[i]=s.charCodeAt(i);return v;}
function warn(s){$('prompt').textContent=s;$('prompt').hidden=false}
$('prompt').onclick=()=>{$('prompt').hidden=true};
async function image(path){
 if(urls.has(path))return urls.get(path);
 const [pack,start,size]=library.media[path], before=key;
 if(!packs.has(pack))packs.set(pack,fetchPart(pack).then(b=>readPart(pack,b,before)).catch(e=>{packs.delete(pack);throw e}));
 const bin=await packs.get(pack);
 if(!key||before!==key)throw Error();
 if(!urls.has(path))urls.set(path,url(new Uint8Array(bin,start,size),/\.png$/i.test(path)?'image/png':'image/jpeg'));
 if(packs.size>6)packs.delete(packs.keys().next().value);
 return urls.get(path);
}
function jump(doc,hash){
 const el=doc.getElementById(decodeURIComponent(hash.slice(1)));if(!el)return;
 if(el.tagName==='DETAILS'){doc.getElementById('clear')?.click();el.open=true}
 el.scrollIntoView({block:'start'});
}
function gallery(src){
 image(src).then(v=>{$('img').className='';$('img').src=v;$('save').href=v;$('save').download=src.split('/').at(-1);$('photo').showModal()}).catch(()=>warn('Unable to open this scan. Try reopening your family file.'));
}
function file(path){
 const a=document.createElement('a');a.href=links.get(path);a.download=path.split('/').at(-1);a.click();
}
function attach(doc,hash){track(doc);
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
// The tree canvas lives inside the unlocked file. Install once inside its own document.
function installBloodViews(requested) {
  const get = id => document.getElementById(id);
  const roots = DATA.people.find(p => p.family?.kin?.every(r => r.path?.length))?.family.kin.map(r => r.path[0]);
  if (roots?.length !== 2 || !roots.every(k => peopleById[k]) || get('blood-controls')) return;

  // Follow only recorded parent edges. An ancestor's other descendants qualify,
  // but climbing back up from those descendants would also pull in in-laws.
  const parents = new Map(), children = new Map();
  for (const p of DATA.people) {
    const type = p.parentType || p.bookData?.parentType || '';
    const recorded = /adopt|step|foster/i.test(type) ? [] : (p.parents || []).filter(k =>
      peopleById[k] && k !== p.stepParent && !p.possibleParents?.includes(k));
    parents.set(p.id, recorded);
    for (const k of recorded) {
      if (!children.has(k)) children.set(k, []);
      children.get(k).push(p.id);
    }
  }
  function family(root) {
    const ancestors = new Set([root]), depth = new Map([[root,0]]);
    for (const k of ancestors) for (const p of parents.get(k)) {
      if (!ancestors.has(p)) depth.set(p, depth.get(k)+1);
      ancestors.add(p);
    }
    const members = new Set(ancestors);
    for (const k of members) for (const c of children.get(k) || []) {
      if (!members.has(c)) depth.set(c, depth.get(k)-1);
      members.add(c);
    }
    return {root, members, ancestors, depth, cache:new WeakMap()};
  }
  const groups = roots.map(family);
  let current = null, previous = null;

  // Keep the direct family near the centre. Place each sibling's descendants
  // on the same side in generation order so removed cards leave no empty rows.
  function positions(group, map) {
    if (group.cache.has(map)) return group.cache.get(map);
    const {ancestors, members, depth} = group;
    const main = new Map(), order = new Map(), side = new Map(), used = new Map();
    const place = (id, row) => { order.set(id, row); side.set(id, Math.sign(row)); };
    for (const k of ancestors) {
      const g = depth.get(k);
      if (!main.has(g)) main.set(g, []);
      main.get(g).push(k);
    }
    for (const line of main.values()) line.forEach((k,i) => place(k,i-(line.length-1)/2));
    const deepest = Math.max(...depth.values()), youngest = Math.min(...depth.values());
    for (const top of main.values()) for (const k of top) {
      let direction = side.get(k) || 1;
      const kids = (children.get(k)||[]).filter(c => !order.has(c));
      if (!kids.length) continue;
      if (top.length === 1) direction = 1;
      const g = depth.get(k)-1, base = (main.get(g)?.length||0)/2;
      kids.forEach(c => {
        const key = g+'/'+direction, count = used.get(key)||0;
        place(c, direction*(base+0.5+count));
        used.set(key,count+1);
      });
    }
    // Children nearest the focal family stay closest to it in the next column.
    for (let g = deepest; g > youngest; g--) {
      const sources = [...order.keys()].filter(k => depth.get(k) === g && !ancestors.has(k));
      sources.sort((a,b)=>Math.abs(order.get(a))-Math.abs(order.get(b)));
      for (const k of sources) for (const c of children.get(k)||[]) {
        if (order.has(c)) continue;
        const dir = side.get(k) || 1, key = (g-1)+'/'+dir, count = used.get(key)||0;
        place(c,dir*((main.get(g-1)?.length||0)/2+0.5+count));
        used.set(key,count+1);
      }
    }
    const pos = {}, labels = [];
    for (let g=youngest; g<=deepest; g++) {
      const inColumn = [...members].filter(k=>map[k] && depth.get(k)===g);
      const sorted = inColumn.sort((a,b)=>order.get(a)-order.get(b));
      const negative = sorted.filter(k=>order.get(k)<0).length;
      const hasZero = sorted.some(k=>order.get(k)===0);
      sorted.forEach((id,i) => {
        pos[id]={col:g-youngest,row:(i-negative+(hasZero?0:0.5))*1.09};
      });
      const generation = g === 0 ? 'Same generation' : g === 1 ? 'Parents’ generation' :
        g === 2 ? 'Grandparents’ generation' : g === -1 ? 'Children’s generation' :
        Math.abs(g)+' generations '+(g>0?'back':'down');
      labels.push(generation+' · '+sorted.length);
    }
    const low = Math.min(0,...Object.values(pos).map(x=>x.row));
    for (const p of Object.values(pos)) p.row -= low;
    const view = {pos,labels};
    group.cache.set(map,view);
    return view;
  }

  const ribbon = get('panel-tree').firstElementChild;
  const controls = document.createElement('div');
  controls.id='blood-controls';
  controls.innerHTML =
    '<div class="blood-picks" role="group" aria-label="Blood relatives">'+
    '<strong>Blood relatives</strong><button type="button" data-blood="off" aria-label="All connections" aria-pressed="true">Off</button>'+
    '<button type="button" data-blood="me" aria-pressed="false">Mine</button>'+
    '<button type="button" data-blood="son" aria-pressed="false">My son’s</button></div>'+
    '<output id="blood-count" aria-live="polite"></output>'+
    '<details id="blood-help"><summary aria-label="How blood relatives are counted" title="How this works">?</summary>'+
    '<div>Each view starts with the selected person, then follows recorded parents, their ancestors and everyone descended from them. Half relatives count. Marriage, step, adoption and proposed parent links alone do not qualify. This reflects the family tree, including family accounts. It does not verify DNA. Select Off to return to the previous view.</div></details>';
  ribbon.insertBefore(controls,ribbon.lastElementChild);
  const css = document.createElement('style');
  css.textContent =
    '#blood-controls{display:flex;align-items:center;position:relative;gap:9px;flex-wrap:wrap;color:var(--foreground);font-size:12px;max-width:100%}'+
    '#blood-controls .blood-picks{display:inline-flex;align-items:center;gap:2px;border:1px solid var(--border);padding:2px;border-radius:10px;background:var(--content)}'+
    '#blood-controls strong{padding:0 8px;font-size:11px;font-weight:650;white-space:nowrap}'+
    '#blood-controls button{font:inherit;font-weight:550;cursor:pointer;padding:5px 11px;border-radius:7px;line-height:1.25;color:var(--foreground);white-space:nowrap}'+
    '#blood-controls button:hover{background:var(--accent)}#blood-controls button[aria-pressed="true"]{color:var(--primary-foreground);background:var(--primary)}'+
    '#blood-controls button:focus-visible,#blood-help summary:focus-visible{outline:2px solid var(--primary);outline-offset:2px}'+
    '#blood-count{font-size:11px;font-variant-numeric:tabular-nums;color:var(--muted-foreground)}#blood-count:empty{display:none}'+
    '#blood-help summary{list-style:none;cursor:pointer;display:grid;place-items:center;border:1px solid var(--border);width:21px;height:21px;font-size:12px;border-radius:50%;color:var(--muted-foreground)}'+
    '#blood-help summary::-webkit-details-marker{display:none}#blood-help div{position:absolute;left:0;top:calc(100% + 5px);width:min(325px,89vw);background:var(--card);color:var(--foreground);box-shadow:var(--shadow-md);padding:14px;line-height:1.6;border:1px solid var(--border);border-radius:12px;z-index:45}'+
    '#panel-tree .tree-workspace{min-height:295px;height:var(--canvas-available,calc(100dvh - 169px))}'+
    '#panel-tree [data-jump-person]:disabled{opacity:0.58;cursor:default}'+
    '@media(max-width:760px){#blood-controls{gap:5px 8px;width:100%}#blood-count{order:3}#blood-controls button{padding:6px 10px}#blood-controls+div{width:100%;margin:0;gap:6px;flex-wrap:wrap}#blood-controls+div>div:first-child{flex:1;min-width:128px}#tree-search{width:100%}#tree-branch-select{flex:1;max-width:100%;width:140px}#search-results-pop{right:auto;left:0;width:min(320px,90vw)}}'+
    '@media(max-width:540px){#tree-branch-select{width:100%;flex:auto}#blood-controls strong{padding-inline:5px}#blood-controls button{padding-inline:8px}}';
  document.head.append(css);
  const help = get('blood-help');
  document.addEventListener('click',e=>{if(!help.contains(e.target))help.open=false;});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')help.open=false;});
  const fitHeight = () => {
    if (state.activeTab !== 'tree') return;
    const h = document.querySelector('body > header').offsetHeight + ribbon.offsetHeight;
    get('panel-tree').style.setProperty('--canvas-available','calc(100dvh - '+h+'px)');
  };
  const resize = new ResizeObserver(fitHeight);
  resize.observe(ribbon);
  resize.observe(document.querySelector('body > header'));
  fitHeight();

  const oldMap = activePosMap, oldRender = renderHorizontalPedigree;
  const oldMatch = personMatchesFilter, oldRoster = renderRoster, oldSwitch = switchTreeMode;
  const oldJump = jumpToPersonInBestTree, oldSelect = selectPerson, oldCamera = centerOnPerson;
  const viewNames = [...document.querySelectorAll('.tree-mode-btn')].map(b=>[b,b.textContent.trim()]);
  const lineNames = [...get('tree-branch-select').options].map(o=>[o,o.textContent]);
  function refreshCounts() {
    const maps = {unified_all:LAYOUTS.UNIFIED_ALL_POS, pedigree:LAYOUTS.PEDIGREE_POS};
    for (const [name,points] of Object.entries(LAYOUTS)) {
      const branch = /^EXHAUSTIVE_(.+)_POS$/.exec(name);
      if (branch) maps[branch[1].toLowerCase()+'_all']=points;
    }
    for (const [button,original] of viewNames) {
      const mode = button.dataset.mode;
      if (!current) { button.textContent=original; continue; }
      const map = maps[mode] || maps.unified_all;
      const n = [...current.members].filter(k=>map[k]).length;
      const label = mode==='roster'?'Roster':mode==='unified_all'?'Unified tree':
        original.replace(/^All /,'').replace(/\s*\([^)]*\)$/,'');
      button.textContent=label+' ('+n.toLocaleString()+')';
    }
    for (const [option,original] of lineNames) {
      option.textContent=!current?original:option.value==='all'?'All lines':original.replace(/\s*\([\d,]+\)$/,'');
    }
    updatePhotoBadge();
    const active = document.querySelector('.tree-mode-btn[data-active="true"]');
    if (active) active.parentNode.scrollLeft=Math.max(0,active.offsetLeft-active.parentNode.offsetLeft-12);
  }
  const oldBadge = updatePhotoBadge;
  updatePhotoBadge = function() {
    oldBadge();
    if (current) get('btn-photos-only').textContent='Photos ('+[...current.members].filter(k=>getPhoto(peopleById[k])).length+')';
  };
  const eligible = id => !current || current.members.has(id);
  activePosMap = function() {
    const base = oldMap();
    return current ? positions(current,base).pos : base;
  };
  personMatchesFilter = p => eligible(p.id) && oldMatch(p);
  function counter(n) {
    get('blood-count').textContent = current ? n.toLocaleString()+' '+(n===1?'person':'people')+
      (n===current.members.size ? (current===groups[0]?' incl. you':' incl. your son') : ' in view') : '';
  }
  renderHorizontalPedigree = function(svg,map,labels,spouses,opts) {
    if (!current) { counter(0); return oldRender(svg,map,labels,spouses,opts); }
    const view = positions(current,map), n=Object.keys(view.pos).length;
    counter(n);
    if (!n) {
      lastRenderedCoords={};
      svg.setAttribute('viewBox','0 0 420 90');
      svg.setAttribute('width',420);svg.setAttribute('height',90);
      svg.innerHTML='<text x="20" y="45" font-size="14" fill="var(--foreground)">No blood relatives in this view. Select the unified tree.</text>';
      state.panX=0;state.panY=0;
      return;
    }
    // Parent lines alone describe this view. No marriage or proposed edges.
    return oldRender(svg,view.pos,view.labels,[],{});
  };
  renderRoster = function() {
    oldRoster();
    counter(get('tree-roster-wrap').querySelectorAll('[data-roster-id]').length);
  };
  centerOnPerson = function(id,smooth) {
    if (!current) return oldCamera(id,smooth);
    const vp=get('tree-viewport'), card=lastRenderedCoords[id];
    if (!card || !vp) return;
    const left=vp.clientWidth>555 ? Math.min(vp.clientWidth*0.37, (card.x+card.w/2)*state.zoom+8) :
      (id===current.root && state.zoom<=0.79 ? Math.min(vp.clientWidth/2,12+card.w*state.zoom/2) : vp.clientWidth/2);
    state.panX=left-(card.x+card.w/2)*state.zoom;
    state.panY=vp.clientHeight/2-(card.y+card.h/2)*state.zoom;
    applyCamera(smooth);
  };
  selectPerson = function(id,open) {
    oldSelect(id,open);
    if (current) document.querySelectorAll('[data-jump-person]').forEach(b=>{
      if (!eligible(b.dataset.jumpPerson)) {
        b.disabled=true;
        b.title='Outside this filter. Choose Off to show all connections.';
      }
    });
  };
  jumpToPersonInBestTree = function(id) {
    if (!eligible(id)) return;
    if (current && state.treeMode!=='roster' && !activePosMap()[id]) switchTreeMode('unified_all',id);
    oldJump(id);
  };
  switchTreeMode = function(mode,focus) {
    oldSwitch(mode,focus);
    if (!current || mode==='roster') return;
    const map=activePosMap();
    if (!map[state.selectedPersonId]) {
      const id=map[focus]?focus:map[current.root]?current.root:Object.keys(map)[0];
      if (id) {selectPerson(id,false);requestAnimationFrame(()=>centerOnPerson(id,false));}
    }
  };
  function change(value) {
    const next=value==='me'?groups[0]:value==='son'?groups[1]:null;
    if (current===next) return;
    if (!current) previous={mode:state.treeMode,selected:state.selectedPersonId,zoom:state.zoom,panX:state.panX,panY:state.panY,scroll:get('tree-roster-wrap').scrollTop};
    current=next;
    controls.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.blood===value)));
    state.bloodMembers=current?.members;
    searchPop.classList.add('hidden');
    state.treeSearch='';searchInp.value='';
    const id=current?current.root:previous.selected;
    const mode=current?(state.treeMode==='roster'?'roster':'unified_all'):previous.mode;
    state.treeMode=mode;
    document.querySelectorAll('.tree-mode-btn').forEach(b=>b.dataset.active=String(b.dataset.mode===mode));
    refreshCounts();
    const available = get('tree-workspace-grid').clientWidth;
    state.zoom=current && available<=555 ? Math.max(0.5,Math.min(0.78,(available-24)/560)) :
      (mode==='unified_all'?0.78:0.76);
    selectPerson(id,false);
    get('person-detail-desktop').scrollTop=0;
    get('tree-roster-wrap').scrollTop=current?0:previous.scroll;
    if (!current) {
      state.zoom=previous.zoom;state.panX=previous.panX;state.panY=previous.panY;
      applyCamera();
    } else if (mode!=='roster') requestAnimationFrame(()=>centerOnPerson(activePosMap()[id]?id:Object.keys(activePosMap())[0],false));
  }
  for (const b of controls.querySelectorAll('button')) b.onclick=()=>change(b.dataset.blood);
  if (requested==='blood_me'||requested==='blood_son') change(requested.slice(6));
}

// v20 files already have both reference paths, so remembered copies work too.
function treeWithBloodFilters(raw) {
  const boot='setTimeout(()=>centerOnPerson(sel,false),60);';
  const hits='const hits = DATA.people.filter(p => ';
  if (raw.includes('function installBloodViews(') || !raw.includes(boot) || !raw.includes(hits)
    || !raw.includes('function renderHorizontalPedigree(') || !raw.includes('function familyDetails(')) return raw;
  return raw.replace(hits,()=>hits+'(!state.bloodMembers || state.bloodMembers.has(p.id)) && ')
    .replace('const pars = (p.possibleParents || p.parents || [])','const pars = (state.bloodMembers ? (p.parents || []) : (p.possibleParents || p.parents || []))')
    .replace(boot,()=>'\n'+installBloodViews.toString()+'\ninstallBloodViews(tab);\nif (!state.bloodMembers) '+boot);
}

function alignYoungestFamilies(archive) {
  // A late insertion in an ancestor column can otherwise split a household.
  // Use only the recorded parent list. Leave every relationship untouched.
  const index = new Map(archive.people.map(person => [person.id, person]));
  for(const [name,points] of Object.entries(archive.layouts)){
    if(!/^(?:EXHAUSTIVE_.+|UNIFIED_ALL)_POS$/.test(name))continue;
    const groups=new Map(),reserved=[];
    for(const [id,pt] of Object.entries(points)){
      if(pt.col!==0)continue;
      const ids=[...(index.get(id)?.parents||[])].sort();
      const parents=ids.map(k=>points[k]).filter(p=>p?.col===1 && Number.isFinite(p.row));
      if(!parents.length){reserved.push(pt.row);continue}
      const key=JSON.stringify(ids);
      if(!groups.has(key))groups.set(key,{target:parents.reduce((s,p)=>s+p.row,0)/parents.length,children:[]});
      groups.get(key).children.push(pt);
    }
    const step=1.28;
    let start=0.4;
    for(const {target,children} of [...groups.values()].sort((a,b)=>a.target-b.target)){
      const span=(children.length-1)*step;
      let y=Math.max(start,target-span/2);
      for (const row of reserved.sort((a,b)=>a-b)) if(row>y-step && row<y+span+step)y=row+step;
      children.sort((a,b)=>a.row-b.row).forEach((pt,i)=>{pt.row=y+i*step});
      start=y+span+step;
    }
  }
}
function go(h,push=true){
 if(!key)return;
 const u=new URL(h,'https://local.invalid/'), name=u.pathname.slice(1);
 const docs=name==='documents.html', news=name==='updates.html';
 if(!docs && !news && !Object.hasOwn(library.pages,name))return;
 if(push){routes=routes.slice(0,active+1);active=routes.push(h)-1;history.pushState({slot:active},'',location.pathname+(news?'?view=updates':docs?'?view=documents':location.pathname.endsWith('/documents.html')?'?view=tree':''))}
 const tab=news?'updates':docs?'documents':({'latest.html':'latest','chronicle.html':'book','people.html':'people','branches.html':'relatives'})[name]||'home';
 for(const b of $('tabs').querySelectorAll('button')){
  if (b.id===tab)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
 }
 frame.hidden=docs||news;
 if(!news)updatesView.close();
 if(news||docs){flag++;watcher?.disconnect();monitor?.disconnect();frame.onload=null;}
 if(news){
  documentsView.hide();updatesView.open(library);return;
 }
 if(docs){
  if(!documentsView)return;
  documentsView.open(library);return;
 }
 documentsView.hide();
 watcher?.disconnect();monitor?.disconnect();
 let raw=library.pages[name];
 // Apply the layout repair to older, locally saved editions too.
 if(name==='Family-tree.html' && !raw.includes('function alignYoungestFamilies(')){
  raw=raw.replace('LAYOUTS = json.layouts;',()=>alignYoungestFamilies.toString()+'\nalignYoungestFamilies(json);\nLAYOUTS = json.layouts;');
 }
 if(name==='Family-tree.html' && library.pages['people.html'])raw=treeWithBloodFilters(raw);
 for(const [k,v] of links)if(k.endsWith('.js')||k.endsWith('.css'))raw=raw.replaceAll('"'+k+'"','"'+v+'"');
 const batch=++flag;
 frame.onload=()=>{if(key&&flag===batch)attach(frame.contentDocument,u.hash)};
 frame.srcdoc=raw.replace('new URLSearchParams(location.search)','new URLSearchParams('+JSON.stringify(u.search).replaceAll('<','\\u003c')+')');
}
let timer,lastUse=0;
function touch(){
 if(!key || Date.now()-lastUse<2000)return;
 lastUse=Date.now();clearTimeout(timer);timer=setTimeout(lock,900000);
}
function track(doc){
 for(const name of ['pointerdown','keydown','touchstart','scroll','wheel'])doc.addEventListener(name,touch,{passive:true,capture:true});
}
track(document);
document.addEventListener('visibilitychange',()=>{if(key&&!document.hidden&&Date.now()-lastUse>=900000)lock()});
function lock(){
 generation++;remote?.close();remote=null;
 updatesView.reset();
 clearTimeout(timer);lastUse=0;
 documentsView.clear();
 $('edition').textContent='Edition';$('editionInfo').textContent='';$('editionNote').textContent='';
 $('updatePanel').close();$('save').removeAttribute('download');$('prompt').textContent='';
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
 if($('go').disabled)return;
 if(!online && !archive){$('status').textContent='Choose Family-Archive.html first.';return}
 const attempt=++generation;
 const normalized=phrase.value.toUpperCase().replace(/[\s-]+/g,'');
 if(!normalized)return;
 phrase.value='';
 controls(true);$('status').textContent='Unlocking…';
 try{
  const seed=await crypto.subtle.importKey('raw',text.encode(normalized),'PBKDF2',false,['deriveKey']);
  if(attempt!==generation)return;
  let published;
  if(online){
   $('status').textContent='Checking for the latest edition…';
   remote=createEditionReader();
   published=await remote.open(seed);
   if(attempt!==generation)return;
   $('status').textContent='Opening edition '+published.edition+'…';
  }
  const salt=decoded(online?published.salt:archive.salt);
  const [k,b]=await Promise.all([crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},seed,{name:'AES-GCM',length:256},false,['decrypt']),fetchPart('library')]);
  const data=await readPart('library',b,k);
  const unpacked=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  if (!unpacked?.pages?.['Family-tree.html'] || !unpacked.files || !unpacked.media || !unpacked.routes)throw Error('format');
  if(localFile && Object.values(unpacked.media).some(([part])=>!offsets.has(part)))throw Error('missing scans');
  if(attempt!==generation)return;
  const info=getEditionInfo(unpacked);
  if(online && (info.edition!==published.edition || Object.values(unpacked.media).some(([part])=>!remote.has(part))))throw Error('incomplete');
  showEdition(info);
  try{if(!online)await rememberFile(info.edition)}
  catch{warn('Browser storage is unavailable. This file is open for this visit only.')}
  if(attempt!==generation)return;
  library=unpacked;key=k;touch();phrase.value='';$('status').textContent='';
  for(const [file,[mime,bytes]] of Object.entries(library.files))links.set(file,url(decoded(bytes),mime));
  $('entry').hidden=true;$('reader').hidden=false;
  const old=location.pathname.split('/').pop();
  const hasBook=Object.hasOwn(library.pages,'chronicle.html');
  bookButton.hidden=!hasBook;
  const openBook=hasBook && location.search==='?view=chronicle';
  const hasPeople=Object.hasOwn(library.pages,'people.html');
  peopleButton.hidden=!hasPeople;
  const openPeople=hasPeople && /^\?view=(people|stats|directory)$/.test(location.search);
  const bloodView=hasPeople && /^\?view=blood_(me|son)$/.test(location.search);
  const openDocs=/^\?view=(documents|docs)$/.test(location.search) || (old==='documents.html' && !location.search);
  const openUpdates=location.search==='?view=updates';
  const dest=openUpdates?'updates.html':openDocs?'documents.html':location.search==='?view=tree'?'Family-tree.html':bloodView?'Family-tree.html':openPeople?'people.html':openBook?'chronicle.html':library.routes[old]||'Family-tree.html';
  const safeQuery=/^\?(person=[a-z0-9_-]{1,18}|view=[a-z_]{1,18})$/i.test(location.search)?location.search:'';
  const safeHash=/^#[a-z0-9_-]{1,48}$/i.test(location.hash)?location.hash:'';
  routes=[dest+(openBook||openDocs||openUpdates?'':safeQuery)+safeHash];active=0;history.replaceState({slot:0},'',location.pathname+(openUpdates?'?view=updates':openDocs?'?view=documents':old==='documents.html'?'?view=tree':''));
  go(routes[0],false);
 }catch(e){
  if(attempt!==generation)return;
  lock();$('status').textContent=e.name==='OperationError'?'That passphrase didn’t unlock the archive. Check it and try again.':online?'Couldn’t load the online edition. Retry, use a saved copy or choose your encrypted family file.':'The file could not be opened. Choose a complete copy of the family archive.';
  phrase.focus();
 }finally{controls(false)}
};
$('show').onclick=()=>{const show=phrase.type==='password';phrase.type=show?'text':'password';$('show').textContent=show?'Hide':'Show';$('show').setAttribute('aria-pressed',String(show))};
$('close').onclick=()=>$('photo').close();
$('img').onclick=$('fit').onclick=()=>$('img').classList.toggle('big');
$('home').onclick=()=>go('Family-tree.html');$('latest').onclick=()=>go('latest.html');
$('relatives').onclick=()=>go('branches.html#cousins');$('scans').onclick=()=>go('Family-tree.html?view=docs');
$('documents').onclick=()=>go('documents.html');
$('updates').onclick=()=>go('updates.html');
$('lock').onclick=lock;
addEventListener('popstate',e=>{const n=e.state?.slot;if(key && Number.isInteger(n)&&routes[n]){active=n;go(routes[n],false)}});
addEventListener('pagehide',lock);
})();

