(function () {
  var summary = document.getElementById('summary');
  var list = document.getElementById('list');
  var footer = document.getElementById('footer');
  var refresh = document.getElementById('refresh');
  var toast = document.getElementById('toast');

  var labels = { doing: '进行中', planned: '已计划', pending: '待处理', done: '已完成', blocked: '受阻' };
  var state = { items: [], doneItems: [], notes: {}, plans: {}, noteOpen: {}, snapshotItems: [], snapshotDetails: {}, editing: null };
  var channel = new BroadcastChannel('audit-todos');
  var pending = {};
  var seq = 0;
  var toastTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function showToast(message) {
    toast.hidden = false;
    toast.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.hidden = true; }, 3600);
  }

  function wake() {
    var host = location.host || '';
    if (!host) return Promise.resolve(null);
    return fetch('cindy-ghost://' + host + '/wake').catch(function () {
      return fetch('/wake').catch(function () { return null; });
    });
  }

  function request(payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var reqId = 'r' + (++seq);
      var done = false;
      var send = function () { channel.postMessage(Object.assign({}, payload, { reqId: reqId })); };
      var cleanup = function () {
        done = true;
        clearInterval(timer);
        clearTimeout(timeout);
        delete pending[reqId];
      };
      var timer = setInterval(function () { if (!done) send(); }, 450);
      var timeout = setTimeout(function () {
        if (done) return;
        cleanup();
        reject(new Error('没有收到 Cindy 的回应'));
      }, timeoutMs || 6000);
      pending[reqId] = {
        resolve: function (value) { if (!done) { cleanup(); resolve(value); } },
        reject: function (err) { if (!done) { cleanup(); reject(err); } }
      };
      send();
    });
  }

  channel.onmessage = function (event) {
    var msg = event.data || {};
    var waiter = pending[msg.reqId];
    if (!waiter) return;
    if (msg.type === 'synced' || msg.type === 'todos' || msg.type === 'opened' || msg.type === 'seed') waiter.resolve(msg);
    else if (msg.type === 'error') waiter.reject(new Error(msg.message || '操作失败'));
  };

  function loadSnapshotMeta() {
    return fetch('todos.json?ts=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      state.snapshotItems = data.items || [];
      var map = {};
      state.snapshotItems.forEach(function (x) {
        if (x && x.title && x.detail) map[x.title] = x.detail;
      });
      state.snapshotDetails = map;
    }).catch(function () {
      state.snapshotItems = [];
      state.snapshotDetails = {};
    });
  }

  function detailOf(item) {
    var key = item.text || item.title || '';
    return item.detail || state.snapshotDetails[key] || '';
  }

  function noteOpenState(item, isDone) {
    if (Object.prototype.hasOwnProperty.call(state.noteOpen, item.ref)) return !!state.noteOpen[item.ref];
    return !isDone;
  }

  function loadKV() {
    return fetch('/kv').then(function (r) { return r.json(); }).then(function (cfg) {
      cfg = cfg && typeof cfg === 'object' ? cfg : {};
      state.notes = cfg.notes && typeof cfg.notes === 'object' ? cfg.notes : {};
      state.plans = cfg.plans && typeof cfg.plans === 'object' ? cfg.plans : {};
      state.doneItems = Array.isArray(cfg.doneItems) ? cfg.doneItems.filter(function (x) { return x && x.ref; }) : [];
      if (Array.isArray(cfg.items)) {
        state.items = cfg.items.filter(function (x) { return x && x.ref && x.status !== 'done'; });
        syncDoneItems(state.items);
        return;
      }
      return wake().then(function () {
        return request({ type: 'seed' }, 6000);
      }).then(function (res) {
        state.items = (res.items || []).map(function (x, i) {
          var ref = x.ref || ('c-' + i);
          var text = x.text || x.title || '';
          return {
            id: ref, ref: ref, text: text,
            detail: x.detail || state.snapshotDetails[text] || '',
            status: x.status || 'pending', key: x.key || '',
            kitelineRef: x.ref || '', kitelineKey: x.key || '',
            createdAt: x.at || Date.now() + i, updatedAt: Date.now()
          };
        });
        state.doneItems = [];
        syncDoneItems(state.items);
        return saveKV();
      }).catch(function () {
        state.items = state.snapshotItems.map(function (x, i) {
          var ref = x.ref || ('c-' + i);
          var text = x.title || x.text || '';
          return {
            id: ref, ref: ref, text: text,
            detail: x.detail || '', status: 'pending', key: '',
            kitelineRef: '', kitelineKey: '', createdAt: Date.now() + i, updatedAt: Date.now()
          };
        });
        state.doneItems = [];
        return saveKV();
      });
    }).catch(function () {
      state.items = [];
      state.doneItems = [];
      state.notes = {};
      state.plans = {};
    });
  }

  function saveKV() {
    return fetch('/kv').then(function (r) { return r.json(); }).then(function (cfg) {
      cfg = cfg && typeof cfg === 'object' ? cfg : {};
      cfg.items = state.items;
      cfg.doneItems = state.doneItems;
      cfg.notes = state.notes;
      cfg.plans = state.plans;
      return fetch('/kv', { method: 'PUT', body: JSON.stringify(cfg) });
    });
  }

  function effectiveStatus(item) {
    if (item.status === 'done') return 'done';
    if (item.status === 'doing') return 'doing';
    if (state.plans[item.ref] === 'planned') return 'planned';
    return item.status || 'pending';
  }

  function syncDoneItems(active) {
    var refs = {};
    var texts = {};
    active.forEach(function (x) { refs[x.ref] = true; if (x.text) texts[x.text] = true; });
    state.doneItems = state.doneItems.filter(function (x) { return !refs[x.ref] && !texts[x.text]; });
  }

  function load() {
    render();
  }

  function updateItemRefs(ref, kitelineRef, kitelineKey) {
    state.items = state.items.map(function (x) {
      return x.ref === ref ? Object.assign({}, x, { kitelineRef: kitelineRef, kitelineKey: kitelineKey || x.kitelineKey }) : x;
    });
    state.doneItems = state.doneItems.map(function (x) {
      return x.ref === ref ? Object.assign({}, x, { kitelineRef: kitelineRef, kitelineKey: kitelineKey || x.kitelineKey }) : x;
    });
  }

  function statusRequest(item, status) {
    var current = effectiveStatus(item);
    if (status === 'done') {
      var snapshot = Object.assign({}, item, { status: 'done', prevStatus: current, doneAt: Date.now(), updatedAt: Date.now() });
      state.items = state.items.filter(function (x) { return x.ref !== item.ref; });
      state.doneItems = state.doneItems.filter(function (x) { return x.ref !== item.ref && x.text !== item.text; }).concat([snapshot]);
    } else if (status === 'pending') {
      state.doneItems = state.doneItems.filter(function (x) { return x.ref !== item.ref && x.text !== item.text; });
      state.items = state.items.filter(function (x) { return x.ref !== item.ref; }).concat([Object.assign({}, item, { status: 'pending', updatedAt: Date.now() })]);
      delete state.plans[item.ref];
    } else {
      state.items = state.items.map(function (x) {
        return x.ref === item.ref ? Object.assign({}, x, { status: status, updatedAt: Date.now() }) : x;
      });
    }
    saveKV().catch(function () {});
    render();

    if (status === 'planned') {
      showToast('已标记为已计划');
      return;
    }
    if (!item.key && !item.kitelineKey) {
      showToast('已保存到 Cindy；未关联 Kiteline');
      return;
    }
    wake().then(function () {
      return request({ type: 'sync-status', item: item, status: status }, 9000);
    }).then(function (res) {
      if (res && res.kitelineRef) updateItemRefs(item.ref, res.kitelineRef, res.kitelineKey);
      saveKV().catch(function () {});
      render();
      showToast(status === 'done' ? '已标记完成并同步到 Kiteline' : status === 'pending' ? '已恢复为待处理并同步' : '已同步到 Kiteline');
    }).catch(function (err) {
      saveKV().catch(function () {});
      render();
      showToast('已保存到 Cindy；Kiteline 同步失败：' + (err.message || String(err)));
    });
  }

  function reopenRequest(item) {
    var exists = state.items.some(function (x) { return x.ref !== item.ref && x.text === item.text; });
    if (exists) {
      state.doneItems = state.doneItems.filter(function (x) { return x.ref !== item.ref && x.text !== item.text; });
      saveKV().catch(function () {});
      render();
      showToast('已有同标题待办，未重复恢复');
      return;
    }
    statusRequest(item, 'pending');
  }

  function openSession(item) {
    wake().then(function () {
      return request({ type: 'open-session', item: item }, 8000);
    }).then(function () {
      showToast('已定位到最早相关消息');
    }).catch(function (err) {
      showToast('打开会话失败：' + (err.message || String(err)));
    });
  }

  function actionButtons(item, status, isDone) {
    var note = state.notes[item.ref] || '';
    var detail = detailOf(item);
    var hasSession = !!(item.key || item.kitelineKey);
    var html = '<div class="actions">';
    if (isDone) {
      html += '<button class="undo" data-action="undo">Undone</button>';
    } else {
      if (status === 'planned') {
        html += '<button class="now" data-action="now">Now</button>';
      } else if (status === 'doing') {
        html += '<button class="now" disabled>Now</button>';
      } else {
        html += '<button class="plan" data-action="plan">Plan</button>';
      }
      html += '<button class="done" data-action="done">Done</button>';
    }
    html += '<button data-action="note" title="添加或编辑备注">备注</button>' +
      '<div class="tail-actions">' +
      '<button class="open" data-action="open" title="打开会话并定位到最早相关消息" ' + (hasSession ? '' : 'disabled') + '>打开</button>' +
      (detail ? '<button class="expand" data-action="expand">展开</button>' : '') +
      '</div></div>';
    return html;
  }

  function attachActions(card, item, status, isDone) {
    card.querySelectorAll('button[data-action]').forEach(function (button) {
      button.addEventListener('click', function () {
        var action = button.getAttribute('data-action');
        if (action === 'plan') {
          state.plans[item.ref] = 'planned';
          saveKV().then(function () { render(); showToast('已标记为已计划'); });
        }
        if (action === 'now') statusRequest(item, 'doing');
        if (action === 'done') statusRequest(item, 'done');
        if (action === 'undo') reopenRequest(item);
        if (action === 'open') openSession(item);
        if (action === 'expand') {
          card.classList.toggle('open');
          button.textContent = card.classList.contains('open') ? '收起' : '展开';
        }
        if (action === 'toggle-note') {
          var body = card.querySelector('.note-body');
          if (!body) return;
          var next = body.hidden;
          state.noteOpen[item.ref] = next;
          body.hidden = !next;
          button.textContent = next ? '收起' : '展开';
          button.setAttribute('aria-expanded', next ? 'true' : 'false');
        }
        if (action === 'note') { state.editing = item.ref; render(); }
        if (action === 'cancel') { state.editing = null; render(); }
        if (action === 'save') {
          var area = card.querySelector('textarea[data-note]');
          state.notes[item.ref] = (area ? area.value : '').trim();
          if (!state.notes[item.ref]) delete state.notes[item.ref];
          saveKV().then(function () {
            state.editing = null;
            render();
            showToast('备注已保存到 Cindy');
          }).catch(function (err) {
            showToast('备注保存失败：' + (err.message || String(err)));
          });
        }
      });
    });
  }

  function makeCard(item, status, isDone) {
    var card = document.createElement('article');
    card.className = 'card' + (status === 'doing' ? ' doing' : '') + (status === 'planned' ? ' planned' : '') + (isDone ? ' done' : '');
    var detail = detailOf(item);
    var note = state.notes[item.ref] || '';
    var html = '<div class="top">' +
      '<div class="title">' + esc(item.text || item.title || '(无标题)') + '</div>' +
      '<span class="badge ' + esc(status) + '">' + esc(labels[status] || status) + '</span>' +
      '</div>';
    if (detail) html += '<p class="detail">' + esc(detail) + '</p>';
    if (note) {
      var isNoteOpen = noteOpenState(item, isDone);
      html += '<div class="note">' +
        '<div class="note-head"><span class="note-label">备注</span>' +
        '<button class="note-toggle" type="button" data-action="toggle-note" aria-expanded="' + (isNoteOpen ? 'true' : 'false') + '">' + (isNoteOpen ? '收起' : '展开') + '</button></div>' +
        '<div class="note-body"' + (isNoteOpen ? '' : ' hidden') + '>' + esc(note) + '</div>' +
        '</div>';
    }
    html += actionButtons(item, status, isDone);
    if (state.editing === item.ref) {
      html += '<div class="editor"><textarea data-note>' + esc(note) + '</textarea>' +
        '<div class="row"><button data-action="cancel">取消</button><button data-action="save">保存备注</button></div></div>';
    }
    card.innerHTML = html;
    attachActions(card, item, status, isDone);
    if (state.editing === item.ref) {
      var area = card.querySelector('textarea[data-note]');
      if (area) area.focus();
    }
    return card;
  }

  function render() {
    var active = state.items.filter(function (x) { return x.status !== 'done'; });
    var doing = active.filter(function (x) { return effectiveStatus(x) === 'doing'; }).length;
    var done = state.doneItems.filter(function (d) { return !active.some(function (a) { return a.ref === d.ref || a.text === d.text; }); })
      .slice().sort(function (a, b) { return (a.doneAt || 0) - (b.doneAt || 0); });
    summary.textContent = active.length + ' 条待办 · ' + doing + ' 条进行中' + (done.length ? ' · ' + done.length + ' 条已完成' : '');
    footer.textContent = '数据源：Cindy 插件存储；操作会同步到 Kiteline。';
    list.innerHTML = '';

    if (!active.length && !done.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '当前没有待办。';
      list.appendChild(empty);
      return;
    }
    active.forEach(function (item) { list.appendChild(makeCard(item, effectiveStatus(item), false)); });
    done.forEach(function (item) { list.appendChild(makeCard(item, 'done', true)); });
  }

  refresh.addEventListener('click', function () {
    loadSnapshotMeta().then(loadKV).then(load);
  });
  loadSnapshotMeta().then(loadKV).then(load);
})();
