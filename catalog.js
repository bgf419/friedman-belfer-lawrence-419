// Build a local index only after the reader has opened a family file.
(() => {
  'use strict';
  const metadata = new WeakMap();
  const string = value => value == null ? '' : String(value).trim();
  const basename = path => path.split('/').pop();
  const normalized = value => value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

  function sourceURL(value) {
    const link = string(value);
    if (!/^https?:\/\//i.test(link)) return '';
    try {
      const u = new URL(link);
      return u.hostname && !u.username && !u.password ? u.href : '';
    } catch { return ''; }
  }

  function treeData(lib) {
    if (metadata.has(lib)) return metadata.get(lib);
    const html = lib.pages?.['Family-tree.html'] || '';
    const start = /\bconst\s+OFFLINE_DATA\s*=\s*/.exec(html);
    const data = {edition: 0, people: 0, scans: new Map(), parts: []};
    if (start) {
      const end = /;\s*Promise\.resolve\(\s*OFFLINE_DATA\s*\)/g;
      end.lastIndex = start.index + start[0].length;
      const finish = end.exec(html);
      let parts;
      if (finish) {
        // Treat the tree as data. Never execute an archive script to read the index.
        try { parts = JSON.parse(html.slice(start.index + start[0].length, finish.index)); }
        catch { /* Unknown layouts can still expose files by their paths. */ }
      }
      data.parts = Array.isArray(parts) ? parts : [];
      const updates = new Map();
      for (const part of data.parts) {
        if (!part) continue;
        const version = string(part.meta?.edition).match(/^(?:v|edition\s*)?(\d+)\b/i);
        if (version) data.edition = Number(version[1]);
        const people = Number(part.meta?.total_people);
        if (Number.isSafeInteger(people) && people > 0) data.people = people;
        for (const list of [part.docs, part.images]) {
          if (!Array.isArray(list)) continue;
          for (const doc of list) if (doc?.src) data.scans.set(doc.src, doc);
        }
        for (const [id, patch] of Object.entries(part.captions || {})) {
          updates.set(id, {...updates.get(id), ...patch});
        }
      }
      for (const [path, doc] of data.scans) {
        if (updates.has(doc.id)) data.scans.set(path, {...doc, ...updates.get(doc.id)});
      }
    }
    data.sources = mergeSources(lib, data.parts);
    metadata.set(lib, data);
    return data;
  }

  function getEditionInfo(lib) {
    const {edition, people} = treeData(lib);
    return {edition, people};
  }

  function getArchiveLayers(lib) {
    return treeData(lib).parts;
  }

  function parseSources(lib) {
    const bytes = lib.files?.['Sources.csv']?.[1];
    if (!bytes) return [];
    let csv;
    try {
      csv = new TextDecoder().decode(Uint8Array.from(atob(bytes), c => c.charCodeAt(0)));
    } catch { return []; }
    const rows = [];
    let fields, row = [], field = '', quoted = false;
    for (let i = 0; i <= csv.length; i++) {
      const c = csv[i];
      if (c === '"') {
        if (quoted && csv[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (quoted && c != null) {
        field += c;
      } else if (c === ',' || c === '\n' || c === '\r' || c == null) {
        row.push(field.trim());
        field = '';
        if (c === ',') continue;
        if (row.some(Boolean)) {
          if (!fields) fields = row;
          else rows.push(Object.fromEntries(fields.map((key, j) => [key, row[j] || ''])));
        }
        row = [];
        if (c === '\r' && csv[i + 1] === '\n') i++;
      } else field += c;
    }
    return rows;
  }

  const columns = {
    Person: 'person', Date: 'date', Place: 'place', Source: 'citation',
    'Evidence type': 'type', Finding: 'summary', 'Source link': 'url',
    'Research scan': 'plate', 'Profile references': 'profiles',
    'Evidence classification': 'tier', Branch: 'branch'
  };

  // Prepare the downloadable copy before the reader creates object URLs.
  // The original archive is never rewritten. Only the unlocked object changes.
  function refreshCSV(lib, fields, sources) {
    if (Object.isFrozen(lib.files)) return;
    const extra = 'Additional scans';
    if (!fields.includes(extra) && sources.some(s => s.additional.length)) fields.push(extra);
    function cell(value) {
      let text = string(value);
      if (/^[=+@-]/.test(text)) text = "'" + text;
      return '"' + text.replaceAll('"', '""') + '"';
    }
    const lines = [fields, ...sources.map(({row, additional}) =>
      fields.map(key => key === extra ? additional.join(' | ') : row[key]))];
    const csv = lines.map(line => line.map(cell).join(',')).join('\r\n') + '\r\n';
    const bytes = new TextEncoder().encode('\uFEFF' + csv);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    lib.files['Sources.csv'] = [lib.files['Sources.csv'][0], btoa(binary)];
  }

  function mergeSources(lib, parts) {
    const rows = parseSources(lib);
    const byId = new Map(rows.map((row, i) => [row.Record || i, {row, additional: []}]));
    const idPattern = /^R\d+$/;
    function apply(id, record) {
      if (!idPattern.test(id) || !record) return;
      const source = byId.get(id) || {row: {Record: id}, additional: []};
      for (const [column, field] of Object.entries(columns)) {
        if (!Object.hasOwn(record, field)) continue;
        const value = record[field];
        source.row[column] = Array.isArray(value) ? value.join(' ') : string(value);
      }
      if (Array.isArray(record.additional_plates)) {
        source.additional = record.additional_plates.map(string).filter(Boolean);
      }
      source.archive = string(record.archive ?? source.archive);
      source.scanLink = sourceURL(record.scanurl ?? source.scanLink);
      byId.set(id, source);
    }
    // Earlier exports may stop before the latest layer. Reapply corrections
    // chronologically and retain CSV-only columns and citations.
    for (const part of parts) {
      if (!part) continue;
      for (const records of [part.records, part.citations]) {
        if (Array.isArray(records)) for (const record of records) apply(record?.id, record);
      }
      for (const patches of [part.notes, part.amend]) {
        for (const [id, patch] of Object.entries(patches || {})) {
          if (byId.has(id)) apply(id, patch);
        }
      }
    }
    const sources = [...byId.values()];
    if (parts.length && sources.every(s => idPattern.test(s.row.Record))) {
      sources.sort((a,b) => Number(b.row.Record.slice(1)) - Number(a.row.Record.slice(1)));
      if (rows.length && rows.every(row => row.Record)) refreshCSV(lib, Object.keys(rows[0]), sources);
    }
    return sources;
  }

  function decodeAttribute(value) {
    const names = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
    return value.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, (raw, key) => {
      if (key[0] !== '#') return names[key.toLowerCase()];
      const code = /^#x/i.test(key) ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    });
  }

  function imageDescriptions(lib, pending) {
    const labels = new Map();
    // Matching attributes in text avoids loading any resources mentioned by a page.
    for (const html of Object.values(lib.pages || {})) {
      if (!pending.size) break;
      for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
        const attrs = new Map();
        for (const [, name, val] of tag.matchAll(/\s([^=\s/>]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
          attrs.set(name.toLowerCase(), val.slice(1, -1));
        }
        const src = decodeAttribute(attrs.get('data-archive-src') || '');
        if (pending.has(src) && attrs.get('alt')) {
          labels.set(src, decodeAttribute(attrs.get('alt')));
          pending.delete(src);
          if (!pending.size) break;
        }
      }
    }
    return labels;
  }

  function previewsFor(path, scans) {
    const name = basename(path).toLowerCase();
    const stem = name.replace(/\.[^.]*$/, '');
    if (/\.tiff?$/i.test(path)) {
      const base = path.replace(/\.tiff?$/i, '').toLowerCase();
      return scans.filter(item => /\.jpe?g$/i.test(item.path) &&
        item.path.replace(/\.jpe?g$/i, '').toLowerCase() === base);
    }
    if (!name.endsWith('.pdf')) return;
    const cited = scans.filter(item => {
      const text = item.citation.toLowerCase();
      const start = text.indexOf(name);
      return start >= 0 && !/[\w-]/.test(text[start - 1] || '') &&
        !/[\w-]/.test(text[start + name.length] || '');
    });
    if (cited.length) return cited;
    // Only use a trailing document number with a corresponding scan filename
    // or an explicitly labeled petition. An incidental year is insufficient.
    const number = stem.match(/(\d{4,})$/)?.[1].replace(/^0+/, '');
    if (!number || number.length < 4 || /^(?:1[5-9]|20)\d\d$/.test(number)) return;
    const scanName = new RegExp('^0*' + number + '(?:[-_.]|$)');
    const petition = new RegExp('\\bpetition\\s+(?:no\\.?\\s*|#\\s*)?0*' + number + '\\b', 'i');
    return scans.filter(item => scanName.test(basename(item.path)) || petition.test(item.citation));
  }

  function entry(kind, values) {
    return {kind, id: '', path: '', title: '', date: '', branch: '', description: '',
      citation: '', link: '', profiles: [], related: [], preview: '', search: '', ...values};
  }
  function index(item, extra) {
    item.search = normalized([...Object.values(item).flat(), ...extra].join(' '));
    return item;
  }

  function buildCatalog(lib) {
    const {edition, people, scans, sources} = treeData(lib);
    const byPath = new Map();
    const records = sources.map(({row, additional, archive, scanLink}) => {
      const paths = [...new Set([row['Research scan'], ...additional].filter(Boolean))];
      const record = entry('Record', {
        id: row.Record || '', title: row.Person || row.Source || row.Record || '',
        date: row.Date || '', branch: row.Branch || '',
        description: [[row.Place, row['Evidence type'], row['Evidence classification']]
          .filter(Boolean).join(' · '), row.Finding].filter(Boolean).join('\n\n'),
        citation: row.Source || archive || '', link: sourceURL(row['Source link']), scanLink,
        profiles: (row['Profile references'] || '').split(/[\s,;|]+/).filter(Boolean),
        related: paths
      });
      for (const path of paths) {
        if (!byPath.has(path)) byPath.set(path, []);
        byPath.get(path).push(record);
      }
      return index(record, [...Object.values(row), archive, ...paths.map(path => scans.get(path)?.id)]);
    });
    const media = Object.keys(lib.media || {});
    const details = new Set(media.filter(path => !scans.has(path)));
    const labels = imageDescriptions(lib, details);
    const files = [];
    function add(item, extra = []) {
      const matches = byPath.get(item.path) || [];
      item.related = matches.map(record => record.id).filter(Boolean);
      item.profiles = [...new Set(matches.flatMap(record => record.profiles))];
      files.push(index(item, [...extra, ...matches.map(record => record.search)]));
    }
    for (const path of media) {
      const doc = scans.get(path);
      const linked = byPath.get(path)?.[0];
      const detail = !doc && !linked;
      add(entry('Scan', {
        path, preview: path, id: string(doc?.id),
        title: string(doc?.title) || labels.get(path) || basename(path),
        date: string(doc?.year) || linked?.date || '', branch: string(doc?.branch) || linked?.branch || '',
        description: string(doc?.caption) || (detail ? 'Image detail' : linked?.title || ''),
        citation: string(doc?.citation) || linked?.citation || '',
        link: sourceURL(doc?.url) || linked?.link || ''
      }));
    }
    const pictures = files.slice();
    for (const [path, [mime]] of Object.entries(lib.files || {})) {
      if (/\.(?:[cm]?js|css)$/i.test(path) || /^(?:(?:text|application)\/javascript|text\/css)\b/i.test(mime)) continue;
      const kind = /\.pdf$/i.test(path) ? 'PDF' : /\.(?:txt|csv|ged)$/i.test(path) ? 'Text' : 'Original';
      const previews = previewsFor(path, pictures) || [];
      const preview = previews[0];
      add(entry(kind, {path, title: basename(path), preview: preview?.path || '',
        branch: preview?.branch || '', date: preview?.date || '',
        description: preview?.title || '', pageScans: previews.map(item=>item.path)
      }), previews.map(item=>item.search));
    }
    return {edition, people, files, records};
  }
  Object.assign(globalThis, {getEditionInfo, getArchiveLayers, buildCatalog});
})();
