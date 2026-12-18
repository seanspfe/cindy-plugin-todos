(function () {
  var channel = new BroadcastChannel('audit-todos');

  function unpack(result) {
    var item = result && result.content && result.content.find(function (x) { return x.type === 'text'; });
    if (!item) throw new Error('empty host result');
    var value = JSON.parse(item.text);
    if (result.isError || !value.ok) throw new Error(value.errorCode || value.message || 'HOST_FAILED');
    return value;
  }

  function shellQuote(value) {
    return "'" + String(value == null ? '' : value).replace(/'/g, "'\''") + "'";
  }

  async function run(command) {
    var started = unpack(await cindy.host.call('cindy_helper', 'terminal_start', {
      program: { command: '/bin/sh', args: ['-c', command] }
    }));
    var job = started.job;
    var out = '';
    var cursor = null;
    var generation = null;
    for (var i = 0; i < 60; i++) {
      await new Promise(function (r) { setTimeout(r, 100); });
      var args = { id: job.id };
      if (cursor) { args.cursor = cursor; args.generation = generation; }
      var read = unpack(await cindy.host.call('cindy_helper', 'terminal_read', args));
      if (read.chunks) out += read.chunks.map(function (c) { return c.data || ''; }).join('');
      cursor = read.cursor;
      generation = read.generation;
      if (read.exit || read.status === 'exited' || read.state === 'exited') break;
    }
    return out;
  }

  async function readLedger() {
    var text = await run('cat "$HOME/.ccpulse/agent-todos.json"');
    var data = JSON.parse(text);
    var items = (data.items || []).filter(function (x) { return x && x.ref && x.status !== 'done'; }).map(function (x) {
      var y = Object.assign({}, x);
      y.sessionTitle = y.title;
      y.title = y.text;
      return y;
    });
    return { items: items, generatedAt: Date.now() };
  }

  function sessionOf(item) {
    var key = String(item && item.key || '');
    var hash = key.indexOf('#');
    if (hash >= 0) return key.slice(hash + 1);
    return '';
  }

  async function updateStatus(item, status) {
    var sid = sessionOf(item);
    if (!sid) throw new Error('这条待办没有关联会话，无法回写状态');
    var action = status === 'done' ? 'done' : 'start';
    var note = status === 'done' ? '从右侧栏标记完成' : '从右侧栏标记为 Now';
    var cmd = 'python3 "$HOME/.ccpulse/ccpulse-watch.py" todo ' + action +
      ' --session ' + shellQuote(sid) + ' ' + shellQuote(item.ref) + ' ' + shellQuote(note);
    await run(cmd);
    await new Promise(function (r) { setTimeout(r, 500); });
    return readLedger();
  }

  function messageText(message) {
    var content = message && message.content;
    if (typeof content === 'string') return content;
    try { return JSON.stringify(content || ''); } catch (err) { return ''; }
  }

  async function findTask() {
    var list = unpack(await cindy.host.call('cindy_helper', 'list_tasks', { view: 'all', limit: 100 }));
    var tasks = list.tasks || [];
    return tasks.find(function (t) { return t && t.isCurrent; }) ||
      tasks.find(function (t) { return t && t.kind === 'task'; }) ||
      null;
  }

  async function findAnchor(target, item) {
    var title = String(item && (item.text || item.title) || '').trim();
    var needles = [];
    if (title) {
      needles.push(title);
      var cleaned = title.replace(/[：:].*$/, '').trim();
      if (cleaned && cleaned !== title) needles.push(cleaned);
    }
    if (item && item.detail) {
      var words = String(item.detail).match(/[一-龥A-Za-z0-9_-]{2,12}/g) || [];
      words.slice(0, 4).forEach(function (w) { needles.push(w); });
    }
    needles.push('to-dos', 'To-dos');
    var history = unpack(await cindy.host.call('cindy_helper', 'get_chat_history', {
      session_ids: [target.id],
      include_rewound: false,
      include_full_history: false,
      limit: 1000,
      order: 'asc',
      roles: ['user']
    }));
    var messages = history.messages || [];
    for (var i = 0; i < messages.length; i++) {
      var text = messageText(messages[i]);
      for (var j = 0; j < needles.length; j++) {
        if (needles[j] && text.indexOf(needles[j]) >= 0 && messages[i].clientId) {
          return messages[i].clientId;
        }
      }
    }
    return '';
  }

  function withMessage(url, clientId) {
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'message=' + encodeURIComponent(clientId);
  }

  async function openAtMessage(target, item) {
    var clientId = await findAnchor(target, item);
    if (!clientId) throw new Error('没有找到可定位的消息');
    var base = target.sessionUrl || ('cindy://session/' + target.id);
    await run('open ' + shellQuote(withMessage(base, clientId)));
  }

  channel.onmessage = async function (event) {
    var msg = event.data || {};
    var reqId = msg.reqId;
    try {
      if (msg.type === 'load' || msg.type === 'refresh') {
        var data = await readLedger();
        channel.postMessage({ type: 'todos', reqId: reqId, items: data.items, generatedAt: data.generatedAt });
        return;
      }
      if (msg.type === 'set-status') {
        var updated = await updateStatus(msg.item || {}, msg.status);
        channel.postMessage({ type: 'todos', reqId: reqId, items: updated.items, generatedAt: updated.generatedAt });
        return;
      }
      if (msg.type === 'seed') {
        var seeded = await readLedger();
        channel.postMessage({ type: 'seed', reqId: reqId, items: seeded.items });
        return;
      }
      if (msg.type === 'sync-status') {
        var syncItem = msg.item || {};
        var syncStatus = msg.status || '';
        var syncText = syncItem.text || syncItem.title || '';
        var syncSid = sessionOf(syncItem);
        if (syncStatus === 'planned') {
          channel.postMessage({ type: 'synced', reqId: reqId, ok: true });
          return;
        }
        if (syncStatus === 'pending') {
          if (!syncText) throw new Error('This todo has no title');
          if (!syncSid) throw new Error('This todo has no linked Kiteline session');
          var current = await readLedger();
          var existing = current.items.find(function (x) { return x.text === syncText; });
          if (existing) {
            channel.postMessage({ type: 'synced', reqId: reqId, ok: true, kitelineRef: existing.ref, kitelineKey: existing.key || syncItem.key || '' });
            return;
          }
          var createCmd = 'python3 "$HOME/.ccpulse/ccpulse-watch.py" todo --session ' +
            shellQuote(syncSid) + ' ' + shellQuote(syncText);
          if (syncItem.detail) createCmd += ' --detail ' + shellQuote(syncItem.detail);
          var createdOut = await run(createCmd);
          var refMatch = createdOut.match(/编号 (t-[0-9a-f]{6})/);
          channel.postMessage({
            type: 'synced', reqId: reqId, ok: true,
            kitelineRef: refMatch ? refMatch[1] : (syncItem.kitelineRef || ''),
            kitelineKey: syncItem.key || syncItem.kitelineKey || ''
          });
          return;
        }
        if (syncStatus === 'done' || syncStatus === 'doing') {
          var syncRef = syncItem.kitelineRef || syncItem.ref;
          if (!syncSid || !syncRef) throw new Error('This todo has no linked Kiteline record');
          var syncAction = syncStatus === 'done' ? 'done' : 'start';
          var syncNote = syncStatus === 'done' ? 'Marked done from Cindy To-dos' : 'Marked Now from Cindy To-dos';
          var syncCmd = 'python3 "$HOME/.ccpulse/ccpulse-watch.py" todo ' + syncAction +
            ' --session ' + shellQuote(syncSid) + ' ' + shellQuote(syncRef) + ' ' + shellQuote(syncNote);
          await run(syncCmd);
          channel.postMessage({ type: 'synced', reqId: reqId, ok: true });
          return;
        }
        throw new Error('Unsupported sync status: ' + syncStatus);
      }
      if (msg.type === 'reopen') {
        var reopenItem = msg.item || {};
        var reopenText = reopenItem.text || reopenItem.title || '';
        var reopenSid = sessionOf(reopenItem);
        if (!reopenText) throw new Error('这条待办没有标题，无法恢复');
        if (!reopenSid) throw new Error('这条待办没有关联会话，无法恢复');
        var reopenCmd = 'python3 "$HOME/.ccpulse/ccpulse-watch.py" todo --session ' +
          shellQuote(reopenSid) + ' ' + shellQuote(reopenText);
        if (reopenItem.detail) reopenCmd += ' --detail ' + shellQuote(reopenItem.detail);
        var beforeReopen = await readLedger();
        if (beforeReopen.items.some(function (x) { return x.text === reopenText; })) {
          channel.postMessage({ type: 'todos', reqId: reqId, items: beforeReopen.items, generatedAt: beforeReopen.generatedAt, duplicate: true });
          return;
        }
        await run(reopenCmd);
        await new Promise(function (r) { setTimeout(r, 500); });
        var reopened = await readLedger();
        channel.postMessage({ type: 'todos', reqId: reqId, items: reopened.items, generatedAt: reopened.generatedAt });
        return;
      }
      if (msg.type === 'open-session') {
        var item = msg.item || {};
        var target = null;
        try { target = await findTask(); } catch (err) { target = null; }
        var opened = false;
        if (target) {
          try {
            await openAtMessage(target, item);
            opened = true;
          } catch (err) {
            opened = false;
          }
        }
        if (!opened && cindy.observe && typeof cindy.observe.openSession === 'function') {
          var sid = msg.sessionId || sessionOf(item);
          if (sid) {
            try {
              var result = await cindy.observe.openSession({ sessionId: sid });
              opened = !!(result && result.opened !== false);
            } catch (err) {
              opened = false;
            }
          }
          if (!opened && target && target.id) {
            try {
              await cindy.observe.openSession({ sessionId: target.id });
              opened = true;
            } catch (err) {
              opened = false;
            }
          }
        }
        if (!opened) throw new Error('找不到可打开的会话或消息');
        channel.postMessage({ type: 'opened', reqId: reqId, ok: true });
        return;
      }
    } catch (err) {
      channel.postMessage({ type: 'error', reqId: reqId, message: String(err && err.message || err) });
    }
  };

  if (typeof cindy !== 'undefined' && typeof cindy.onHostMessage === 'function') {
    cindy.onHostMessage(function () {});
  }
})();
