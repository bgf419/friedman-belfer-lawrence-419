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
    const data = {edition: 0, people: 0, scans: new Map()};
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
      const updates = new Map();
      for (const part of Array.isArray(parts) ? parts : []) {
        if (!part) continue;
        const version = string(part.meta?.edition).match(/^(?:v|edition\s*)?(\d+)\b/i);
        if (version) data.edition = Number(version[1]);
        const people = Number(part.meta?.total_people);
        if (Number.isSafeInteger(people) && people > 0) data.people = people;
        for (const list of [part.docs, part.images]) {
          if (!Array.isArray(list)) continue;
          for (const doc of list) if (doc?.src) data.scans.set(doc.src, doc);
        }
        for (const [id, patch] of Object.entries(part.captions || {})) updates.set(id, patch);
      }
      for (const [path, doc] of data.scans) {
        if (updates.has(doc.id)) data.scans.set(path, {...doc, ...updates.get(doc.id)});
      }
    }
    metadata.set(lib, data);
    return data;
  }

  function getEditionInfo(lib) {
    const {edition, people} = treeData(lib);
    return {edition, people};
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
    const {edition, people, scans} = treeData(lib);
    const byPath = new Map();
    const records = parseSources(lib).map(row => {
      const path = row['Research scan'];
      const record = entry('Record', {
        id: row.Record || '', title: row.Person || row.Source || row.Record || '',
        date: row.Date || '', branch: row.Branch || '',
        description: [[row.Place, row['Evidence type'], row['Evidence classification']]
          .filter(Boolean).join(' · '), row.Finding].filter(Boolean).join('\n\n'),
        citation: row.Source || '', link: sourceURL(row['Source link']),
        profiles: (row['Profile references'] || '').split(/[\s,;|]+/).filter(Boolean),
        related: path ? [path] : []
      });
      if (path) {
        if (!byPath.has(path)) byPath.set(path, []);
        byPath.get(path).push(record);
      }
      return index(record, [...Object.values(row), scans.get(path)?.id]);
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
      add(entry(doc ? 'Scan' : 'Detail', {
        path, preview: path, id: string(doc?.id),
        title: string(doc?.title) || labels.get(path) || basename(path),
        date: string(doc?.year), branch: string(doc?.branch),
        description: string(doc?.caption), citation: string(doc?.citation),
        link: sourceURL(doc?.url)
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
  Object.assign(globalThis, {getEditionInfo, buildCatalog});
})();
