// Read-only browser client. The passphrase never leaves this device.
(() => {
  'use strict';
  const origin = 'https://edition-relay.metacreativestrategy.chatgpt.site';
  const hex = data => Array.from(new Uint8Array(data), x => x.toString(16).padStart(2,'0')).join('');
  const validID = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
  const validEdition = n => Number.isSafeInteger(n) && n > 0;
  const check = ok => { if (!ok) throw Error('Unexpected archive response'); };
  const text = new TextEncoder();
  const parse = data => JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));

  function createEditionReader() {
    // Each login has its own abort signal. No account, cookie, storage or URL carries the unlock key.
    const lifetime = new AbortController();
    let access = '', index = null;
    async function get(path, limit) {
      if (lifetime.signal.aborted) throw Error('Closed');
      const ctl = new AbortController();
      const cancel = () => ctl.abort();
      lifetime.signal.addEventListener('abort',cancel,{once:true});
      const timer = setTimeout(cancel, 90000);
      try {
        const res = await fetch(origin + path, {
          method:'GET', mode:'cors', credentials:'omit', cache:'no-store', redirect:'error',
          referrerPolicy:'no-referrer', signal:ctl.signal,
          headers:path === '/unlock' ? {} : {'X-Reader':access}
        });
        check(res.status === 200 && Number(res.headers.get('content-length') || 0) <= limit);
        const bytes = new Uint8Array(await res.arrayBuffer());
        check(!lifetime.signal.aborted && bytes.length > 0 && bytes.length <= limit);
        return bytes;
      } finally {
        clearTimeout(timer);
        lifetime.signal.removeEventListener('abort',cancel);
      }
    }
    async function object(id, limit = 24000000) {
      check(validID(id));
      const bytes = await get('/object/' + id, limit);
      check(hex(await crypto.subtle.digest('SHA-256',bytes)) === id);
      return bytes;
    }
    async function open(seed) {
      const envelope = await get('/unlock',76);
      check(envelope.length === 76);
      const wrappingKey = await crypto.subtle.deriveKey({
        name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:envelope.subarray(0,16)
      },seed,{name:'AES-GCM',length:256},false,['decrypt']);
      const value = await crypto.subtle.decrypt({
        name:'AES-GCM',iv:envelope.subarray(16,28),additionalData:text.encode('reader-v1')
      },wrappingKey,envelope.subarray(28));
      check(!lifetime.signal.aborted && value.byteLength === 32);
      access = hex(value);
      new Uint8Array(value).fill(0);
      const pointer = parse(await get('/latest',1024));
      check(validEdition(pointer.edition));
      const data = parse(await object(pointer.id, 2000000));
      check(data.edition === pointer.edition && data.format === 'archive-v1' &&
        typeof data.salt === 'string' && data.salt.length <= 128 &&
        data.pieces && validID(data.pieces.library) &&
        Object.values(data.pieces).every(validID) && !lifetime.signal.aborted);
      index = data;
      return {edition:data.edition, salt:data.salt};
    }
    function has(name) { return Boolean(index && Object.hasOwn(index.pieces,name)); }
    async function part(name) {
      check(has(name));
      return object(index.pieces[name]);
    }
    function close() {
      lifetime.abort();
      access = '';
      index = null;
    }
    return {open, has, part, close};
  }
  Object.assign(globalThis,{createEditionReader});
})();
