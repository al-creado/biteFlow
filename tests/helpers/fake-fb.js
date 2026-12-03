// In-memory stand-in for the subset of Firebase Firestore the app uses.
// One server, many clients (devices). A client that goes offline sees a frozen copy of the
// server, queues its writes, and flushes them when it comes back (like the real SDK cache).
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function createFakeServer() {
  const data = new Map();
  const clients = new Set();
  const log = [];
  const server = {
    data, log, lock: Promise.resolve(),
    get: p => clone(data.get(p)),
    apply(op) {
      log.push(clone(op));
      if (op.type === 'set') data.set(op.path, clone(op.data));
      else if (op.type === 'update') {
        if (!data.has(op.path)) throw new Error('not-found: ' + op.path);
        data.set(op.path, { ...data.get(op.path), ...clone(op.data) });
      } else if (op.type === 'delete') data.delete(op.path);
    },
    notify() { clients.forEach(c => c._emit()); },
    count(col) { return [...data.keys()].filter(k => k.startsWith(col + '/')).length; },
    createClient({ online = true } = {}) {
      let isOnline = online, hold = false, frozen = null, hangTx = false;
      const pending = [];
      const subs = new Set();
      const base = () => (isOnline ? data : frozen || data);
      const view = () => {
        const m = new Map([...base()].map(([k, v]) => [k, clone(v)]));
        pending.forEach(g => g.ops.forEach(op => {
          if (op.type === 'set') m.set(op.path, clone(op.data));
          else if (op.type === 'update') { if (m.has(op.path)) m.set(op.path, { ...m.get(op.path), ...clone(op.data) }); }
          else if (op.type === 'delete') m.delete(op.path);
        }));
        return m;
      };
      const write = ops => new Promise((resolve, reject) => {
        if (isOnline && !hold) {
          try { ops.forEach(op => server.apply(op)); } catch (e) { return reject(e); }
          server.notify(); resolve();
        } else { pending.push({ ops, resolve, reject }); client._emit(); }
      });
      const flush = () => {
        const groups = pending.splice(0);
        groups.forEach(g => { try { g.ops.forEach(op => server.apply(op)); g.resolve(); } catch (e) { g.reject(e); } });
      };
      const client = {
        db: { client: true },
        setOnline(b) {
          if (b === isOnline) return;
          if (!b) frozen = new Map([...data].map(([k, v]) => [k, clone(v)]));
          isOnline = b;
          if (b) { frozen = null; if (!hold) flush(); }
          server.notify();
        },
        failSnapshots(err) { [...subs].forEach(s => { subs.delete(s); s.error && s.error(err); }); },
        holdAcks(b) { hold = b; if (!b && isOnline) { flush(); server.notify(); } },
        _emit() {
          const v = view();
          [...subs].forEach(s => {
            if (s.ref.type !== 'col') return;
            const prefix = s.ref.path + '/';
            const entries = [...v].filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'));
            const docs = entries.map(([k, val]) => ({ id: k.slice(prefix.length), data: () => clone(val) }));
            const metadata = { fromCache: !isOnline, hasPendingWrites: pending.length > 0 };
            const sig = JSON.stringify(entries), msig = JSON.stringify(metadata);
            // like the real SDK: a change that only touches fromCache/hasPendingWrites is not delivered
            // unless the listener asked for includeMetadataChanges
            const first = s.sig === undefined;
            if (first || sig !== s.sig || (s.options.includeMetadataChanges && msig !== s.msig)) {
              s.sig = sig; s.msig = msig;
              s.next({ docs, metadata });
            }
          });
        },
        hangTransactions(b) { hangTx = b; },
        fb: {
          collection: (db, path) => ({ type: 'col', path }),
          doc: (db, path, id) => ({ type: 'doc', path: id ? path + '/' + id : path }),
          onSnapshot(ref, options, next, error) {
            if (typeof options === 'function') { error = next; next = options; options = {}; }
            const s = { ref, options: options || {}, next, error }; subs.add(s);
            queueMicrotask(() => subs.has(s) && client._emit());
            return () => subs.delete(s);
          },
          getDoc: async ref => {
            if (client.deny && client.deny(ref.path, 'get')) { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; }
            const v = view().get(ref.path);
            return { id: ref.path.split('/').pop(), exists: () => v !== undefined, data: () => clone(v) };
          },
          query: (ref, ...constraints) => ({ type: 'query', ref, constraints }),
          where: (field, op, value) => ({ kind: 'where', field, op, value }),
          orderBy: field => ({ kind: 'orderBy', field }),
          getDocs: async q => {
            const ref = q.type === 'query' ? q.ref : q, filters = q.type === 'query' ? q.constraints.filter(c => c.kind === 'where') : [];
            if (client.deny && client.deny(ref.path, 'list')) { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; }
            const prefix = ref.path + '/';
            const docs = [...view()].filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
              .filter(([, val]) => filters.every(f => ({
                '==': val[f.field] === f.value, '>=': val[f.field] >= f.value, '>': val[f.field] > f.value,
                '<=': val[f.field] <= f.value, '<': val[f.field] < f.value }[f.op])))
              .map(([k, val]) => ({ id: k.slice(prefix.length), data: () => clone(val) }));
            return { docs, size: docs.length, empty: docs.length === 0 };
          },
          setDoc: (ref, d) => write([{ type: 'set', path: ref.path, data: d }]),
          updateDoc: (ref, f) => write([{ type: 'update', path: ref.path, data: f }]),
          deleteDoc: ref => write([{ type: 'delete', path: ref.path }]),
          writeBatch() {
            const ops = [];
            return {
              set(ref, d) { ops.push({ type: 'set', path: ref.path, data: d }); },
              update(ref, f) { ops.push({ type: 'update', path: ref.path, data: f }); },
              delete(ref) { ops.push({ type: 'delete', path: ref.path }); },
              commit() { return ops.length > 500 ? Promise.reject(new Error('batch exceeds 500 operations')) : write(ops); }
            };
          },
          runTransaction(db, fn) {
            if (hangTx) return new Promise(() => {});
            if (!isOnline) return Promise.reject(new Error('client is offline'));
            const run = server.lock.then(async () => {
              const writes = [];
              const tx = {
                get: async ref => { const d = server.get(ref.path); return { exists: () => d !== undefined, data: () => d }; },
                set: (ref, d) => { writes.push({ type: 'set', path: ref.path, data: d }); },
                update: (ref, f) => { writes.push({ type: 'update', path: ref.path, data: f }); }
              };
              const r = await fn(tx);
              writes.forEach(op => server.apply(op));
              server.notify();
              return r;
            });
            server.lock = run.catch(() => {});
            return run;
          }
        }
      };
      clients.add(client);
      return client;
    }
  };
  return server;
}

module.exports = { createFakeServer };
