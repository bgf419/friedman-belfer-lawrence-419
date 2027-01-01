// All content is rebuilt from the family file currently open on this device.
function createUpdates(options) {
  'use strict';
  const {openRecord} = options;
  const root = document.getElementById('updatesView');
  const size = 12;
  const list = value => Array.isArray(value) ? value : [];
  const text = value => String(value ?? '').trim();
  const normalize = value => text(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const number = value => Number(text(value).match(/^(?:v|edition\s*)?(\d+)\b/i)?.[1]) || 0;
  const recordNumber = id => Number(text(id).match(/^R(\d+)$/i)?.[1]) || 0;
  const format = new Intl.DateTimeFormat('en', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
  function date(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return text(value);
    const day = new Date(value);
    return isNaN(day) ? value : format.format(day);
  }

  function queue(layer, latest, edition) {
    // Old research notes often ask questions that later records have answered.
    // Never carry an earlier queue or an old list of missing documents forward.
    if (Array.isArray(layer.research_queue)) {
      return layer.research_queue.map((item, i) => {
        const row = typeof item === 'string' ? {question:item} : item || {};
        return {...row, rank:Number(row.rank) || i+1};
      }).filter(row => row.question && !/^(done|closed|complete[d]?|resolved|solved|superseded|cancelled|canceled|rejected)$/i.test(text(row.status)))
        .sort((a,b) => a.rank-b.rank);
    }
    if (!edition || latest?.edition !== edition) return [];
    const lines = latest.notes.split(/\r?\n/);
    const start = lines.findIndex(line => /^next actions in priority order\s*:?$/i.test(line.trim()));
    if (start < 0) return [];
    const rows = [];
    for (const line of lines.slice(start+1)) {
      if (!line.trim()) continue;
      const match = /^\s*(\d+)[.)]\s+(.+)/.exec(line);
      if (!match) break;
      rows.push({rank:Number(match[1]), question:match[2], records:match[2].match(/\bR\d+\b/g)});
    }
    return rows;
  }

  function index(lib) {
    const layers = list(getArchiveLayers(lib)).filter(Boolean);
    const records = new Map(), logs = new Map();
    let edition = 0;
    for (const layer of layers) {
      edition = number(layer.meta?.edition) || edition;
      for (const row of list(layer.research_log)) {
        if (!row?.notes) continue;
        const entry = {...row, edition:number(row.edition), notes:text(row.notes).replace(/\b((?:Gmail |sent )?(?:message|thread))\s+[a-f0-9]{14,}\b/gi,'$1')};
        logs.set([entry.edition,entry.date,entry.notes].join('|'), entry);
      }
      for (const row of [...list(layer.records), ...list(layer.citations)]) {
        if (recordNumber(row?.id)) records.set(row.id, {...records.get(row.id), ...row});
      }
      for (const patches of [layer.notes, layer.amend]) {
        for (const [id,patch] of Object.entries(patches || {})) {
          if (records.has(id) && patch && typeof patch === 'object') Object.assign(records.get(id), patch);
        }
      }
    }
    const log = [...logs.values()].sort((a,b) => b.edition-a.edition || text(b.date).localeCompare(text(a.date)));
    const evidence = [...records.values()].sort((a,b) => recordNumber(b.id)-recordNumber(a.id));
    for (const record of evidence) {
      const id = recordNumber(record.id);
      const entry = log.find(row => row.first <= id && row.last >= id);
      record.added = entry?.edition;
    }
    // Give each edition a few searchable examples, one per branch.
    const perEdition = new Map();
    for (const row of [...evidence].reverse()) {
      if (!row.added || !row.person || !row.branch) continue;
      if (!perEdition.has(row.added)) perEdition.set(row.added,new Map());
      const seen = perEdition.get(row.added);
      if (!seen.has(row.branch)) seen.set(row.branch,row);
    }
    for (const entry of log) {
      const examples = Array.from(perEdition.get(entry.edition)?.values() || []).slice(0,3);
      entry.highlights = examples.map(row => row.id+' · '+row.person);
    }
    const pending = queue(layers[layers.length-1] || {}, log[0], edition);
    for (const item of [...log, ...evidence, ...pending]) {
      const v = item.edition || item.added;
      item.lookup = normalize([v ? 'Edition '+v+' V'+v : '', date(item.date), ...Object.values(item)].join(' '));
    }
    return {edition,log,evidence,pending,records};
  }

  function element(tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value != null) node.textContent = value;
    return node;
  }
  function button(label, action) {
    const node = element('button','',label);
    node.type = 'button';
    node.onclick = action;
    return node;
  }
  function option(label, value) {
    const node = element('option','',label);
    node.value = value;
    return node;
  }
  function stamp(title, ...labels) {
    const node = element('div','up-stamp');
    node.append(element('strong','',title));
    for (const label of labels) if (label) node.append(element('span','',label));
    return node;
  }
  function fullNote(body, label, value) {
    if (!value) return;
    const detail = element('details');
    detail.append(element('summary','',label), element('p','',value));
    body.append(detail);
  }
  function actions(body, ...buttons) {
    if (!buttons.length) return;
    const panel = element('div','up-spots');
    panel.append(...buttons);
    body.append(panel);
  }

  function mount(lib) {
    const data = index(lib);
    const groups = {log:data.log, pending:data.pending, evidence:data.evidence};
    const names = {log:'Change log', pending:'Queue', evidence:'Evidence'};
    const buttons = {};
    const header = element('header');
    const modes = element('div','up-switch');
    modes.setAttribute('role','group');
    modes.setAttribute('aria-label','Update views');
    let mode, page, matches;
    for (const key of Object.keys(groups)) {
      const tab = button(names[key], () => select(key));
      tab.append(element('span','',groups[key].length.toLocaleString()));
      modes.append(tab);
      buttons[key] = tab;
    }
    const intro = element('p');
    const filters = element('div','up-search');
    const find = element('input');
    find.type = 'search';
    find.autocomplete = 'off';
    find.spellcheck = false;
    find.autocapitalize = 'off';
    const editions = element('select');
    editions.setAttribute('aria-label','Filter by edition');
    const clear = button('Clear', () => {find.value=''; editions.value=''; filter(); find.focus()});
    filters.append(find, editions, clear);
    const count = element('output');
    count.setAttribute('aria-live','polite');
    header.append(element('div','kicker',data.edition ? 'Edition '+data.edition : 'Family archive'),
      element('h1','','Updates'), modes, intro, filters, count);
    const results = element('div','up-list');
    const pager = element('div','up-pager');
    const previous = button('← Previous', () => turn(-1));
    const pageLabel = element('span');
    const next = button('Next →', () => turn(1));
    pager.append(previous, pageLabel, next);
    root.append(header, results, pager);

    function showEvidence(id) {
      select('evidence', id);
      results.querySelector('h2')?.focus({preventScroll:true});
    }

    function change(entry, article, body) {
      const {first,last,edition} = entry;
      const range = first && last ? 'R'+first+(first===last ? '' : '–R'+last) : '';
      article.append(stamp(edition ? 'Edition '+edition : 'Archive note', date(entry.date), range));
      const note = entry.notes.replace(/^private family research\s*\|[^\n]*\n/i,'')
        .replace(/^\d+ \w+ \d{4}\s*·\s*(?:Edition \d+\s*·\s*)?/i,'')
        .replace(/^R\d+[–-]R?\d+[.·• ]+\s*/,'').trim();
      const lead = note.split(/\n/)[0].trim() || entry.notes;
      const title = text(entry.title) || lead.match(/^.{12,145}?[.!?](?=\s|$)/)?.[0]
        || (lead.length > 145 ? lead.slice(0,140).replace(/\s+\S*$/,'')+'…' : lead);
      body.append(element('h2','',title));
      const rest = lead.startsWith(title) ? lead.slice(title.length).trim() : '';
      if (rest) body.append(element('p','',rest.length > 280 ? rest.slice(0,275).replace(/\s+\S*$/,'')+'…' : rest));
      if (entry.highlights.length) {
        const samples = element('ul','up-samples');
        for (const label of entry.highlights) {
          const id = label.split(' ')[0];
          samples.append(element('li'));
          samples.lastChild.append(button(label, () => showEvidence(id)));
        }
        body.append(samples);
      }
      fullNote(body,'Read the full entry',entry.notes);
      if (range && data.evidence.some(row => row.added===edition)) {
        actions(body,button('View evidence · '+range, () => {
          select('evidence','',edition);
          buttons.evidence.focus({preventScroll:true});
        }));
      }
    }

    function question(row, article, body) {
      article.append(stamp('Priority '+row.rank, row.status, row.likelihood));
      if (row.branch) body.append(element('div','up-tags',row.branch));
      body.append(element('h2','',row.question));
      if (row.why) body.append(element('p','',row.why));
      if (row.next) body.append(element('p','','Next step · '+row.next));
      const ids = [...new Set(list(row.records))].filter(id => data.records.has(id));
      actions(body,...ids.map(id => button('View '+id, () => showEvidence(id))));
    }

    function evidence(row, article, body) {
      article.append(stamp(row.id, row.added ? 'Edition '+row.added : '', row.date));
      const branch = text(row.branch).replace(/^./, match => match.toUpperCase());
      const tags = [branch,row.type,row.tier].filter(Boolean).join(' · ');
      if (tags) body.append(element('div','up-tags',tags));
      const title = element('h2','',row.person || row.type || row.archive || row.id);
      title.tabIndex = -1;
      body.append(title);
      if (row.summary) body.append(element('p','',row.summary));
      fullNote(body,'Citation',row.citation || row.archive);
      actions(body,button('Open '+row.id+' in Documents', () => openRecord(row.id)));
    }

    function select(key, query='', edition='') {
      mode = key;
      for (const [name,tab] of Object.entries(buttons)) tab.setAttribute('aria-pressed',String(mode===name));
      const start = data.log[data.log.length-1]?.edition;
      const latest = data.log[0]?.edition;
      intro.textContent = {
        log:start && latest && start!==latest ? 'Notes from editions '+start+'–'+latest+'. Earlier records are in Evidence. For current priorities, see Queue.' : 'Research notes from this family file, newest first.',
        pending:'Next questions in priority order from this edition. Earlier plans stay in the change log.',
        evidence:'Newest record numbers first. Dates refer to the sources. Several entries can describe one document, and some are leads or analysis.'
      }[mode];
      find.placeholder = mode==='pending' ? 'Search the queue' : mode==='log' ? 'Search the change log' : 'Search names, places or record IDs';
      find.setAttribute('aria-label',find.placeholder);
      find.value = query;
      editions.replaceChildren(option('All editions',''));
      const versions = new Set(groups[mode].map(row => mode==='log' ? row.edition : row.added).filter(Boolean));
      for (const version of [...versions].sort((a,b) => b-a)) editions.append(option('Edition '+version,version));
      editions.hidden = mode==='pending' || !versions.size;
      editions.value = String(edition);
      filters.hidden = !groups[mode].length;
      filter();
    }

    function filter() {
      const terms = normalize(find.value).split(/\s+/).filter(Boolean);
      const version = Number(editions.value);
      matches = groups[mode].filter(row => {
        if (version && version!==(mode==='log' ? row.edition : row.added)) return false;
        return terms.every(term => mode==='evidence' && /^r\d+$/.test(term) ?
          term===row.id.toLowerCase() : row.lookup.includes(term));
      });
      page = 0;
      render();
    }
    function turn(delta) {
      page += delta;
      render();
      count.tabIndex = -1;
      count.focus({preventScroll:true});
    }
    function render() {
      const start = page * size, end = Math.min(start+size, matches.length);
      root.scrollTop = 0;
      results.replaceChildren();
      for (const row of matches.slice(start,end)) {
        const article = element('article');
        const body = element('div');
        ({log:change, pending:question, evidence})[mode](row, article, body);
        article.append(body);
        results.append(article);
      }
      pager.hidden = matches.length <= size;
      previous.disabled = start===0;
      next.disabled = end>=matches.length;
      pageLabel.textContent = 'Page '+(page+1)+' of '+Math.ceil(matches.length/size);
      count.textContent = matches.length ? (start+1)+'–'+end+' of '+matches.length.toLocaleString() :
        groups[mode].length ? 'No matches. Clear the search or change the edition.' :
        mode==='pending' ? 'This edition has no current priority list.' :
        mode==='log' ? 'No change notes are available in this edition.' : 'No numbered records were found in this edition.';
    }
    find.oninput = filter;
    editions.onchange = filter;
    select('log');
  }

  let current;
  function close() {root.hidden = true}
  function reset() {
    close();
    current = null;
    root.replaceChildren();
  }
  function open(lib) {
    if (current !== lib) {
      reset();
      mount(lib);
      current = lib;
    }
    root.hidden = false;
  }
  return {open,close,reset};
}
