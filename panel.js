(function () {
  var summary = document.getElementById('summary');
  var list = document.getElementById('list');
  var footer = document.getElementById('footer');
  var refresh = document.getElementById('refresh');
  var toast = document.getElementById('toast');

  var labels = { doing: '进行中', planned: '已计划', pending: '待处理', done: '已完成', blocked: '受阻' };
  var state = { items: [], doneItems: [], notes: {}, plans: {}, snapshotDetails: {}, editing: null, offline: false };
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
    toastTimer = setTimeout(function () { toast.hidden = true; }, 3200);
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
    if (msg.type === 'todos') waiter.resolve(msg);
    else if (msg.type === 'error') waiter.reject(new Error(msg.message || '操作失败'));
    else if (msg.type === 'opened') waiter.resolve(msg);
  };

  function loadKV() {
    return fetch('/kv').then(function (r) { return r.json(); }).then(function (cfg) {
      cfg = cfg && typeof cfg === 'object' ? cfg : {};
      state.notes = cfg.notes && typeof cfg.notes === 'object' ? cfg.notes : {};
      state.plans = cfg.plans && typeof cfg.plans === 'object' ? cfg.plans : {};
      state.doneItems = Array.isArray(cfg.doneItems) ? cfg.doneItems.filter(function (x) { return x && x.ref; }) : [];
    }).catch(function () {
      state.notes = {};
      state.plans = {};
      state.doneItems = [];
    });
  }

  function saveKV() {
    return fetch('/kv').then(function (r) { return r.json(); }).then(function (cfg) {
      cfg = cfg && typeof cfg === 'object' ? cfg : {};
      cfg.notes = state.notes;
      cfg.plans = state.plans;
      cfg.doneItems = state.doneItems;
      return fetch('/kv', { method: 'PUT', body: JSON.stringify(cfg) });
    });
  }

  function loadSnapshotMeta() {
    return fetch('todos.json?ts=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      var map = {};
      (data.items || []).forEach(function (x) {
        if (x && x.title && x.detail) map[x.title] = x.detail;
      });
      state.snapshotDetails = map;
    }).catch(function () {
      state.snapshotDetails = {};
    });
  }

  function detailOf(item) {
    var key = item.text || item.title || '';
    return item.detail || state.snapshotDetails[key] || item.progress || '';
  }

  function effectiveStatus(item) {
    if (item.status === 'doing') return 'doing';
    if (state.plans[item.ref] === 'planned') return 'planned';
    return item.status || 'pending';
  }

  function loadSnapshot() {
    return fetch('todos.json?ts=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      state.items = (data.items || []).filter(function (x) { return x.status !== 'done'; });
      state.offline = true;
      render();
    });
  }

  function syncDoneItems(active) {
    var refs = {};
    var texts = {};
    active.forEach(function (x) { refs[x.ref] = true; if (x.text) texts[x.text] = true; });
    state.doneItems = state.doneItems.filter(function (x) { return !refs[x.ref] && !texts[x.text]; });
  }

  function load() {
    summary.textContent = '正在连接…';
    footer.textContent = '';
    list.innerHTML = '';
    wake().then(function () {
      return request({ type: 'load' }, 5500);
    }).then(function (data) {
      state.items = data.items || [];
      state.offline = false;
      syncDoneItems(state.items);
      saveKV().catch(function () {});
      render();
    }).catch(function () {
      return loadSnapshot().catch(function (err) {
        summary.textContent = '读取失败';
        footer.innerHTML = '<span class="err">' + esc(err.message || String(err)) + '</span>';
      });
    });
  }

  function statusRequest(item, status, fromDone) {
    var beforeItems = state.items.map(function (x) { return Object.assign({}, x); });
    var beforeDone = state.doneItems.map(function (x) { return Object.assign({}, x); });

    if (status === 'done') {
      var snapshot = Object.assign({}, item, { status: 'done', doneAt: Date.now() });
      state.items = state.items.filter(function (x) { return x.ref !== item.ref; });
      state.doneItems = state.doneItems.filter(function (x) { return x.ref !== item.ref && x.text !== item.text; }).concat([snapshot]);
    } else {
      state.doneItems = state.doneItems.filter(function (x) { return x.ref !== item.ref; });
      state.items = state.items.filter(function (x) { return x.ref !== item.ref; }).concat([Object.assign({}, item, { status: status })]);
    }
    saveKV().catch(function () {});
    render();

    request({ type: 'set-status', item: item, status: status }, 9000).then(function (data) {
      state.items = data.items || [];
      state.offline = false;
      if (status === 'doing') {
        delete state.plans[item.ref];
        syncDoneItems(state.items);
      }
      saveKV().catch(function () {});
      render();
      showToast(status === 'done' ? '已标记完成，移到底部' : '已恢复为活跃待办');
    }).catch(function (err) {
      state.items = beforeItems;
      state.doneItems = beforeDone;
      render();
      showToast('回写失败：' + (err.message || String(err)));
    });
  }

  function reopenRequest(item) {
    var beforeDone = state.doneItems.map(function (x) { return Object.assign({}, x); });
    state.doneItems = state.doneItems.filter(function (x) { return x.ref !== item.ref; });
    saveKV().catch(function () {});
    render();
    request({ type: 'reopen', item: item }, 9000).then(function (data) {
      state.items = data.items || [];
      state.offline = false;
      syncDoneItems(state.items);
      saveKV().catch(function () {});
      render();
      showToast(data && data.duplicate ? '已有同标题待办，未重复创建' : '已恢复为待处理');
    }).catch(function (err) {
      state.doneItems = beforeDone;
      render();
      showToast('恢复失败：' + (err.message || String(err)));
    });
  }

  function openSession(item) {
    request({ type: 'open-session', item: item }, 8000).then(function () {
      showToast('已定位到最早相关消息');
    }).catch(function (err) {
      showToast('打开会话失败：' + (err.message || String(err)));
    });
  }

  function actionButtons(item, status, isDone) {
    var note = state.notes[item.ref] || '';
    var detail = detailOf(item);
    var hasSession = !!(item.key && String(item.key).indexOf('#') >= 0);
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
        if (action === 'note') { state.editing = item.ref; render(); }
        if (action === 'cancel') { state.editing = null; render(); }
        if (action === 'save') {
          var area = card.querySelector('textarea[data-note]');
          state.notes[item.ref] = (area ? area.value : '').trim();
          if (!state.notes[item.ref]) delete state.notes[item.ref];
          saveKV().then(function () {
            state.editing = null;
            render();
            showToast('备注已保存');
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
    if (note) html += '<div class="note"><div class="note-label">备注</div>' + esc(note) + '</div>';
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
    var done = state.doneItems.slice().sort(function (a, b) { return (a.doneAt || 0) - (b.doneAt || 0); });
    summary.textContent = active.length + ' 条待办 · ' + doing + ' 条进行中' +
      (done.length ? ' · ' + done.length + ' 条已完成' : '') + (state.offline ? ' · 离线快照' : '');
    footer.textContent = state.offline ? '当前显示快照；连接恢复后刷新。' : '数据实时读取自 Kiteline 待办。';
    list.innerHTML = '';

    if (!active.length && !done.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '当前没有待办。';
      list.appendChild(empty);
      return;
    }

    active.forEach(function (item) {
      list.appendChild(makeCard(item, effectiveStatus(item), false));
    });
    done.forEach(function (item) {
      list.appendChild(makeCard(item, 'done', true));
    });
  }

  refresh.addEventListener('click', load);
  loadKV().then(loadSnapshotMeta).then(load);
})();
