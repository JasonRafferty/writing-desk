/* Small client for the Writing Desk server. */
(function () {
  /* Offline: writes that can't reach the server wait in an outbox on this device
     and are sent, in order, once the connection is back. */
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var outbox = lsGet('wd-outbox', []), serverList = lsGet('wd-cache', null), emit = null, flushing = false;
  function saveOutbox() { lsSet('wd-outbox', outbox); window.dispatchEvent(new CustomEvent('desk-outbox', { detail: outbox.length })); }
  function send(op) {
    return fetch('/api/entries/' + encodeURIComponent(op.id), {
      method: op.method,
      headers: { 'Content-Type': 'application/json' },
      body: op.body ? JSON.stringify(op.body) : undefined,
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (e) { var x = new Error(e.error || 'request failed'); x.server = true; throw x; });
    });
  }
  function applyOps(list) {
    var map = {};
    (list || []).forEach(function (d) { map[d.id] = JSON.parse(JSON.stringify(d)); });
    outbox.forEach(function (op) {
      if (op.method === 'DELETE') delete map[op.id];
      else if (op.method === 'PUT') map[op.id] = Object.assign({ id: op.id }, op.body);
      else if (map[op.id]) Object.assign(map[op.id], op.body);
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }
  function flush() {
    if (flushing || !outbox.length) return Promise.resolve();
    flushing = true;
    var op = outbox[0];
    return send(op).then(function () { outbox.shift(); saveOutbox(); flushing = false; return flush(); },
      function (e) {
        flushing = false;
        if (e.server) { outbox.shift(); saveOutbox(); return flush(); } // the server refused it; don't retry forever
      }).then(function () { if (!outbox.length && window.deskRefresh) window.deskRefresh(); });
  }
  function json(method, id, body) {
    var op = { method: method, id: id, body: body };
    var queue = function () { outbox.push(op); saveOutbox(); if (emit) emit(true); };
    if (outbox.length || !navigator.onLine) { queue(); return Promise.resolve(); }
    return send(op).catch(function (e) { if (e.server) throw e; queue(); });
  }
  window.addEventListener('online', function () { flush(); });
  setInterval(function () { if (outbox.length && navigator.onLine) flush(); }, 15000);
  window.deskPending = function () { return outbox.length; };

  function doc(id) {
    return {
      id: id,
      set: function (data) { return json('PUT', id, data); },
      update: function (data) { return json('PATCH', id, data); },
      delete: function () { return json('DELETE', id); },
    };
  }

  function collection() {
    return {
      doc: doc,
      onSnapshot: function (next) {
        var stopped = false, es = null, busy = false, again = false;
        function load() {
          if (busy) { again = true; return; }
          busy = true;
          fetch('/api/entries', { cache: 'no-store' })
            .then(function (r) { if (!r.ok) throw new Error('bad status'); return r.json(); })
            .then(function (list) {
              if (stopped) return;
              serverList = list; lsSet('wd-cache', list);
              emit(false);
            })
            .catch(function () { if (!stopped) { if (serverList) emit(true); setTimeout(load, 3000); } })
            .then(function () { busy = false; if (again) { again = false; load(); } });
        }
        emit = function (cached) {
          next({
            docs: applyOps(serverList).map(function (d) {
              var id = d.id; delete d.id;
              return { id: id, data: function () { return d; } };
            }),
            metadata: { fromCache: !!cached },
          });
        };
        if (serverList) emit(true);
        load();
        flush();
        window.deskRefresh = load;
        es = new EventSource('/api/events');
        es.onmessage = load;
        es.onopen = function () { flush(); load(); };
        return function () { stopped = true; if (es) es.close(); };
      },
    };
  }

  window.claude = {
    use: function (name) {
      if (name === 'db') return Promise.resolve({ collection: collection });
      if (name === 'user') return Promise.resolve({ can: function () { return true; } });
      return Promise.resolve(null);
    },
  };
})();
