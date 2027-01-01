// The catalogue, thumbnails and searches live only in the unlocked reader.
function createDocuments({image, links, go, touch}) {
  const $ = id => document.getElementById(id);
  const types = {Scan:'Scans', Detail:'Image details', PDF:'PDFs', Text:'Text & data', Original:'Other originals'};
  const words = s => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim();
  const label = s => s ? s[0].toUpperCase()+s.slice(1) : '';
  const join = items => items.filter(Boolean).join(' · ');
  const area = $('collection'), modal = $('paper'), preview = $('preview'), details = $('details');
  const size = 24;
  let db, volume, pages, byPath, byRecord, visible, observer, page = 0, records = false, list = false, seq = 0, pending;
  function element(tag, cls, value) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value) el.textContent = value;
    return el;
  }
  function options(select, items) {
    select.replaceChildren(...items.map(([key,name]) => new Option(name,key)));
  }
  function init(library) {
    volume = library;
    db = buildCatalog(library);
    pages = [...db.files].sort((a,b) => {
      const order = ['Scan','PDF','Detail','Original','Text'];
      return order.indexOf(a.kind) - order.indexOf(b.kind) ||
        (a.kind==='Scan' ? b.id.localeCompare(a.id,undefined,{numeric:true}) : a.title.localeCompare(b.title));
    });
    byPath = new Map(pages.map(item=>[item.path,item]));
    byRecord = new Map(db.records.map(item=>[item.id,item]));
    $('shelfEdition').textContent = join(['Private collection',db.edition && 'Edition '+db.edition]);
    $('filesMode').textContent = 'Files ('+pages.length.toLocaleString()+')';
    $('recordsMode').textContent = 'Source index ('+db.records.length.toLocaleString()+')';
    $('recordsMode').hidden = !db.records.length;
    $('scans').hidden = !library.pages['Family-tree.html'];
    const counts = pages.reduce((a,f)=>{a[f.kind]=(a[f.kind]||0)+1; return a}, {});
    options($('docType'), [['','All files'],...Object.keys(types).filter(t=>counts[t]).map(t=>[t,types[t]+' ('+counts[t]+')'])]);
    const branches = new Set([...db.files,...db.records].map(d=>d.branch).filter(Boolean));
    options($('docSide'), [['','All branches'],...Array.from(branches).sort().map(b=>[b,label(b)])]);
    observer = new IntersectionObserver(entries=>{
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const im = entry.target;
        observer.unobserve(im);
        image(im.dataset.path).then(src=>{if (im.isConnected && db) im.src=src}).catch(()=>im.remove());
      }
    },{root:area,rootMargin:'150px'});
  }
  function heading(item) {
    const code = ['Scan','Record'].includes(item.kind) ? item.id : '';
    return join([item.kind,code,item.date,label(item.branch)]);
  }
  function card(item, i) {
    const card = element('button','item');
    if (!records) {
      const thumb = element('span','thumb',item.kind==='Text' ? item.path.split('.').pop().toUpperCase() : item.kind);
      thumb.setAttribute('aria-hidden','true');
      if (item.preview && volume.media?.[item.preview]) {
        const im = element('img');
        im.alt = '';
        im.dataset.path=item.preview;
        im.decoding='async';
        im.onerror=()=>im.remove();
        thumb.append(im);
        observer.observe(im);
      }
      card.append(thumb);
    }
    const info = element('span','info');
    info.append(element('span','kicker',heading(item)),element('b','',item.title || item.path || item.id));
    const meta = item.description || item.citation || item.path;
    if (meta && meta!==item.title) info.append(element('small','',meta.slice(0,280)));
    if (records) {
      const attached = item.related.some(path=>byPath.has(path));
      info.append(element('span','kicker',join([attached && 'File included',item.link && 'Source link']) || 'Citation only'));
    }
    card.append(info);
    card.onclick=()=>show(item,i);
    return card;
  }
  function render() {
    if(!db) return;
    observer.disconnect();
    const start=page*size, end=Math.min(start+size,visible.length);
    const result=$('results');
    result.className=list||records?'list':'';
    result.replaceChildren(...visible.slice(start,end).map((item,j)=>card(item,j+start)));
    if (!visible.length) result.append(element('p','','No matches. Clear the filters or try a different spelling.'));
    $('matchCount').textContent=(visible.length ? (start+1)+'–'+end+' of '+visible.length.toLocaleString() : '0')+(records?' source entries':' files');
    $('turn').hidden=visible.length<=size;
    $('pageNum').textContent='Page '+(page+1)+' of '+Math.ceil(visible.length/size);
    $('previous').disabled=page===0;
    $('following').disabled=end===visible.length;
    $('listMode').hidden=records;
    $('listMode').textContent=list?'Grid view':'List view';
    $('listMode').setAttribute('aria-pressed',String(list));
  }
  function filter() {
    if (!db) return;
    const terms=words($('findDoc').value).split(' ').filter(Boolean);
    const type=records?'':$('docType').value, branch=$('docSide').value;
    const exact = records && terms.length === 1 && byRecord.get(terms[0].toUpperCase());
    const source = exact ? [exact] : records ? db.records : pages;
    visible=source.filter(d=>(!type || type===d.kind) && (!branch || branch===d.branch) && terms.every(term=>d.search.includes(term)));
    if(terms.length===1 && /^[rd]\d+$/i.test(terms[0])) {
      const query=terms[0];
      visible.sort((a,b)=>Number(words(b.id)===query)-Number(words(a.id)===query));
    }
    page=0;
    render();
    area.scrollTop=0;
  }
  function mode(value) {
    records=value;
    $('docType').hidden=records;
    $('filesMode').setAttribute('aria-pressed',String(!records));
    $('recordsMode').setAttribute('aria-pressed',String(records));
    filter();
  }
  function link(title, url) {
    const a=element('a','action',title);
    a.href=url;
    a.target='_blank';
    a.rel='noopener noreferrer';
    details.append(a);
  }
  function action(title, onclick) {
    const b=element('button','action',title);
    b.onclick=onclick;
    details.append(b);
  }
  function related(item,i) {
    const options = item.related.map(k=>item.kind==='Record'?byPath.get(k):byRecord.get(k)).filter(Boolean);
    for (const other of options) {
      action('View '+(other.id||other.kind)+' · '+other.title,()=>show(other,i));
    }
    if (i>=0 && visible[i] && item!==visible[i]) action('Back to selection',()=>show(visible[i],i));
    for (const pid of new Set(item.profiles)) {
      if (/^[a-z0-9_-]{1,18}$/i.test(pid)) action('Profile '+pid,()=>{modal.close(); go('Family-tree.html?person='+encodeURIComponent(pid))});
    }
  }
  function zoom() {
    const img=preview.querySelector('img');
    if (!img) return;
    const large=img.classList.toggle('enlarge');
    $('zoomDoc').textContent=large?'Fit':'Zoom';
    if(!large) preview.scrollTo(0,0);
  }
  function emptyPreview() {
    seq++;
    preview.replaceChildren();
    details.replaceChildren();
    $('downloadDoc').removeAttribute('href');
    $('downloadDoc').removeAttribute('download');
    $('downloadDoc').hidden=true;
    $('zoomDoc').hidden=true;
    for (const id of ['paperTitle','paperNumber','paperLabel']) $(id).textContent='';
    $('backDoc').onclick=$('nextDoc').onclick=null;
  }
  function show(item,i) {
    emptyPreview();
    const current=seq;
    const src=links.get(item.path);
    const isImage=item.kind==='Scan'||item.kind==='Detail';
    const save=$('downloadDoc');
    function download(url) {
      save.href=url;
      save.download=item.path.split('/').pop();
      save.hidden=false;
    }
    $('paperNumber').textContent=(i+1)+' / '+visible.length;
    $('paperLabel').textContent=heading(item);
    $('paperTitle').textContent=item.title || item.path || item.id;
    $('backDoc').disabled=i<=0;
    $('nextDoc').disabled=i>=visible.length-1;
    $('backDoc').onclick=()=>show(visible[i-1],i-1);
    $('nextDoc').onclick=()=>show(visible[i+1],i+1);
    preview.hidden=true;
    if(src) download(src);
    if (item.kind==='PDF' && src) {
      link('Open full PDF ↗',src);
      const scans=(item.pageScans || []).map(path=>byPath.get(path)).filter(Boolean);
      if (navigator.pdfViewerEnabled!==false) {
        const pdf=element('iframe');
        pdf.title='PDF document';
        pdf.src=src;
        pdf.onload=()=>{try{ if(pdf.contentDocument) pdf.contentDocument.addEventListener('pointerdown',touch) }catch{}};
        preview.hidden=false;
        preview.append(pdf);
        details.append(element('small','','If the preview is incomplete, open the full PDF or save a private copy.'));
      } else {
        details.append(element('small','','This browser has no built-in PDF viewer. Open or save the PDF to read it in a compatible app.'));
        if (scans.length) {
          preview.hidden=false;
          const im=element('img');
          im.alt=scans[0].title || 'Associated scan';
          im.onclick=zoom;
          preview.append(im);
          image(scans[0].path).then(v=>{
            if(current!==seq)return;
            im.src=v;
            $('zoomDoc').hidden=false;
            $('zoomDoc').textContent='Zoom';
          }).catch(()=>{if(current===seq)preview.hidden=true});
        }
      }
      if(scans.length) {
        details.append(element('small','','Related scans in this edition'));
        for(const scan of scans) action(scan.id+' · '+scan.title,()=>show(scan,i));
      }
    } else if (item.kind==='Text' && src) {
      try{
        const str=atob(volume.files[item.path][1]);
        const bytes=Uint8Array.from(str,c=>c.charCodeAt(0));
        preview.append(element('pre','',new TextDecoder().decode(bytes)));
        preview.hidden=false;
      }catch{details.append(element('small','','Save the file to read it in another app.'))}
    } else if (item.preview && volume.media?.[item.preview]) {
      preview.hidden=false;
      const im=element('img');
      im.alt=item.title || 'Document preview';
      im.onclick=zoom;
      im.onerror=()=>{if (current===seq) preview.textContent='Preview unavailable. Try reopening the family file.'};
      preview.append(im);
      $('zoomDoc').hidden=false;
      $('zoomDoc').textContent='Zoom';
      if (!isImage) details.append(element('small','','Image preview shown. Save downloads the original file.'));
      image(item.preview).then(v=>{
        if(current!==seq) return;
        im.src=v;
        if(isImage) download(v);
      }).catch(()=>{if(current===seq) preview.textContent='This image could not be read from the family file.'});
    } else if(src) details.append(element('small','','Save this file to open it in a compatible app.'));
    if (item.path && item.path!==item.title) details.append(element('small','',item.path.split('/').pop()));
    if (item.description) details.append(element('p','',item.description));
    if (item.citation) details.append(element('p','cite',item.citation));
    if (/^https?:\/\//i.test(item.link)) link('Visit source ↗',item.link);
    if (item.scanLink && item.scanLink !== item.link) link('View scan at source ↗', item.scanLink);
    related(item,i);
    if(item.kind==='Record') {
      const refs=new Set((item.description+' '+item.citation).match(/\bR\d{2,}\b/g)||[]);
      for(const id of refs) {
        const match=byRecord.get(id);
        if(match && match!==item) action('Mentioned · '+id,()=>show(match,i));
      }
    }
    if (!modal.open) modal.showModal();
    $('information').scrollTop=0;
    preview.scrollTo(0,0);
  }
  $('filesMode').onclick=()=>mode(false);
  $('recordsMode').onclick=()=>mode(true);
  $('clearDoc').onclick=()=>{
    $('findDoc').value=$('docType').value=$('docSide').value='';
    filter();
  };
  $('findDoc').oninput=()=>{clearTimeout(pending);pending=setTimeout(filter,120)};
  $('docType').onchange=$('docSide').onchange=filter;
  $('listMode').onclick=()=>{list=!list;render()};
  $('previous').onclick=()=>{page--;render();area.scrollTop=0};
  $('following').onclick=()=>{page++;render();area.scrollTop=0};
  $('doneDoc').onclick=()=>modal.close();
  $('zoomDoc').onclick=zoom;
  modal.onclose=()=>{if (!modal.open) emptyPreview()};
  modal.addEventListener('keydown',e=>{
    if (preview.querySelector('.enlarge,pre,iframe') || e.altKey || e.metaKey || e.ctrlKey) return;
    if(e.key==='ArrowLeft') $('backDoc').click();
    if(e.key==='ArrowRight') $('nextDoc').click();
  });
  return {
    open(library) {
      area.hidden=false;
      if (!db) { init(library); mode(false) }
    },
    openRecord(id) {
      const item = byRecord?.get(words(id).toUpperCase());
      if (!item) return false;
      clearTimeout(pending);
      $('docType').value = $('docSide').value = '';
      $('findDoc').value = item.id;
      mode(true);
      show(item, 0);
      return true;
    },
    hide() {
      if (modal.open) modal.close();
      area.hidden=true;
    },
    clear() {
      this.hide();
      emptyPreview();
      clearTimeout(pending);
      observer?.disconnect();
      $('findDoc').value='';
      for(const id of ['docType','docSide','shelfEdition','results','matchCount','pageNum','filesMode','recordsMode']) $(id).replaceChildren();
      db=volume=pages=byPath=byRecord=visible=observer=null;
      list=records=false;
      page=0;
    }
  };
}
