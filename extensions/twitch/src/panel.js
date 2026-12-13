// The Anvil panel extension (canvas board C2a). Asks Anvil's extension backend
// (__ANVIL_ORIGIN__/api/twitch-ext/panel) with the JWT Twitch gives this panel, and draws what comes
// back with textContent only. Nothing is stored; no viewer identity is asked for or sent.
(function () {
  'use strict';
  var ORIGIN = '__ANVIL_ORIGIN__';
  var POLL_MS = 30000;
  var token = null;
  var timer = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function state(text) {
    var s = $('state');
    s.textContent = text || '';
    s.hidden = !text;
  }

  function drawSplits(p) {
    var box = $('splits');
    box.textContent = '';
    var s = p.splits;
    if (!s) { box.hidden = true; return; }
    var top = el('div', 'top num');
    top.appendChild(el('span', 'boss', p.kills ? s.boss + ' kill ' + p.kills.kills : s.boss));
    top.appendChild(el('span', 'time', s.last || '-'));
    box.appendChild(top);
    var h = el('div', 'sg h');
    ['Split', 'Now', s.vs || 'PB', 'Diff'].forEach(function (x) { h.appendChild(el('span', null, x)); });
    box.appendChild(h);
    s.rows.forEach(function (r) {
      var row = el('div', 'sg r');
      row.appendChild(el('span', null, r.label));
      row.appendChild(el('span', null, r.now));
      row.appendChild(el('span', 'pb', r.pb));
      row.appendChild(el('span', 'd ' + (r.ahead === true ? 'ahead' : r.ahead === false ? 'behind' : ''), r.diff || '-'));
      box.appendChild(row);
    });
    box.hidden = false;
  }

  function drawBoard(p) {
    var box = $('board');
    box.textContent = '';
    var b = p.board;
    if (!b) { box.hidden = true; return; }
    var grid = el('div', 'grid');
    grid.style.gridTemplateColumns = 'repeat(' + Math.max(1, Math.min(10, b.cols | 0)) + ',minmax(0,1fr))';
    b.cells.forEach(function (c) {
      var cell = el('div', 'cell' + (c.done ? ' done' : ''));
      cell.title = c.label;
      if (c.icon && /^\/img\//.test(c.icon)) {
        var img = document.createElement('img');
        img.alt = '';
        img.src = ORIGIN + c.icon;
        cell.appendChild(img);
      } else {
        cell.appendChild(el('span', 'l', c.label));
      }
      grid.appendChild(cell);
    });
    box.appendChild(grid);
    box.appendChild(el('p', 'cap', b.event + ', ' + b.team + ', ' + b.done + ' of ' + b.total));
    box.hidden = false;
  }

  function draw(p) {
    $('who').textContent = p.name + (p.live ? ', live stats' : '');
    state(!p.live && !p.board ? 'Not streaming with Anvil right now.' : p.live && !p.kills && !p.board ? 'No kills yet this stream.' : '');
    drawSplits(p);
    drawBoard(p);
    var go = $('go');
    if (go) {
      if (/^https:\/\//.test(p.link)) go.href = p.link;
      go.hidden = false;
    }
  }

  function load() {
    clearTimeout(timer);
    if (!token) return;
    fetch(ORIGIN + '/api/twitch-ext/panel', { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j) state('Anvil isn’t answering right now.');
        else if (j.off) { state('This channel hasn’t turned on its Anvil panel yet.'); $('splits').hidden = true; $('board').hidden = true; }
        else if (j.panel) draw(j.panel);
      })
      .catch(function () { state('Anvil isn’t answering right now.'); })
      .then(function () {
        // A little jitter, so every viewer of a big channel doesn't ask in the same second.
        timer = setTimeout(load, POLL_MS + Math.floor(Math.random() * 10000));
      });
  }

  if (window.Twitch && window.Twitch.ext) {
    window.Twitch.ext.onAuthorized(function (auth) {
      token = auth.token;
      load();
    });
  } else {
    state('Open this inside Twitch.');
  }
})();
