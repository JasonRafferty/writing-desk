/* Small client for the Writing Desk server. */
(function () {
  function json(method, id, body) {
    return fetch('/api/entries/' + encodeURIComponent(id), {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (e) { throw new Error(e.error || 'request failed'); });
    });
  }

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
              next({
                docs: list.map(function (d) {
                  var id = d.id; delete d.id;
                  return { id: id, data: function () { return d; } };
                }),
                metadata: { fromCache: false },
              });
            })
            .catch(function () { if (!stopped) setTimeout(load, 3000); })
            .then(function () { busy = false; if (again) { again = false; load(); } });
        }
        load();
        window.deskRefresh = load;
        es = new EventSource('/api/events');
        es.onmessage = load;
        es.onopen = load;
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
