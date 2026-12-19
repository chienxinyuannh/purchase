(function () {
  'use strict';

  // ===== 儲存 =====
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var APP_VERSION = '2026-12-19-1';   // 要和後端 Code.gs 的 VERSION 一樣
  var K_TOKEN = 'pr_token', K_DATA = 'pr_data';

  var S = {
    token: store.get(K_TOKEN) || '',
    data: parseJSON(store.get(K_DATA)),
    tab: null,
    form: null,          // 請購表單（新單或補件）
    editId: '',          // 補件中的單號
    photos: [],          // 這次要上傳的照片
    doneId: '',
    fileCache: {},
    detailId: '',
    act: {},             // 明細裡各關的輸入（依單號暫存）
    allQ: '', allSt: '進行中',
    st: { from: '', to: '' }, sData: null,
    userEdit: null
  };

  var $app = document.getElementById('app');
  var $who = document.getElementById('who');
  var $modal = document.getElementById('modal');
  var $mbody = document.getElementById('modalBody');
  var $viewer = document.getElementById('viewer');
  var $print = document.getElementById('print');

  // ===== 共用 =====
  function parseJSON(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, err) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast' + (err ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.className = 'toast hidden'; }, err ? 4500 : 2200);
  }
  function busy(on, text) {
    if (on) { clearTimeout(toast._t); document.getElementById('toast').className = 'toast hidden'; }
    document.getElementById('busy').className = on ? 'busy' : 'busy hidden';
    document.getElementById('busyText').textContent = on && text ? text : '';
  }

  function api(action, payload, quiet, text) {
    if (!window.CONFIG || !window.CONFIG.API_URL) { toast('尚未設定系統網址（config.js）', true); return Promise.reject({}); }
    var body = Object.assign({ action: action, token: S.token }, payload || {});
    if (!quiet) busy(true, text);
    return fetch(window.CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, error: '連線失敗，請確認網路後再試', net: true }; })
      .then(function (res) {
        if (!quiet) busy(false);
        if (!res.ok) {
          if (res.code === 'AUTH') { resetLocal(); toast(res.error, true); return Promise.reject(res); }
          if (!quiet) toast(res.error, true);
          return Promise.reject(res);
        }
        return res.data;
      });
  }

  function setData(d) { S.data = d; store.set(K_DATA, JSON.stringify(d)); }
  function safeRender() {
    var a = document.activeElement;
    if (a && $app.contains(a) && /INPUT|TEXTAREA|SELECT|CANVAS/.test(a.tagName)) return;
    if (!$modal.classList.contains('hidden')) return;
    if (S.tab === 'new') return;   // 填單中不重畫，免得簽名不見
    render();
  }
  function refresh() {
    if (!S.token) return Promise.resolve();
    return api('bootstrap', null, true).then(function (d) { setData(d); safeRender(); }, function () {});
  }

  function ymd(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  var WK = ['日', '一', '二', '三', '四', '五', '六'];
  function md(s) { if (!s) return ''; var d = new Date(ymd(s.slice(0, 10))); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + '（' + WK[d.getUTCDay()] + '）'; }
  function mdt(s) { return s ? md(s) + ' ' + s.slice(11, 16) : ''; }
  function roc(s) { if (!s) return '民國　　年　　月　　日'; var p = s.slice(0, 10).split('-'); return '民國 ' + (+p[0] - 1911) + ' 年 ' + (+p[1]) + ' 月 ' + (+p[2]) + ' 日'; }
  function money(v) { return v === '' || v == null ? '' : 'NT$ ' + Math.round(Number(v)).toLocaleString('zh-TW'); }
  function today() { return S.data ? S.data.today : ''; }
  function C() { return S.data.consts; }
  function me() { return S.data.user; }
  function role() { return S.data ? S.data.user.role : ''; }
  function reqs() { return S.data ? S.data.reqs : []; }
  function byId(id) { return reqs().filter(function (t) { return t.id === id; })[0]; }
  function isFinal(st) { return ['已結案', '已送總部', '不同意', '逾期未補件', '已撤回'].indexOf(st) >= 0; }
  function isBoss() { return role() !== '一般'; }
  function actionsOf(t) { return (t.actions || []).filter(function (k) { return k !== 'addPhotos' && k !== 'cancelReq'; }); }
  function skipText(t) { return (t.reviewSkip || '行政組或主任請購') + '，免初審，直接比價'; }
  function amtText(t) { var a = amountOf(t); return a === '' || a == null ? '金額待比價' : money(a); }
  function amountOf(t) { return t.reapprove === 'Y' ? t.buyTotal : (t.approvedAmount || t.estTotal); }

  function openModal(html) { $mbody.innerHTML = html; $modal.className = 'modal'; }
  function closeModal() { $modal.className = 'modal hidden'; $mbody.innerHTML = ''; S.detailId = ''; }
  $modal.addEventListener('click', function (e) { if (e.target === $modal) closeModal(); });
  $viewer.addEventListener('click', function () { $viewer.className = 'viewer hidden'; });
  function viewPhoto(src) { document.getElementById('viewerImg').src = src; $viewer.className = 'viewer'; }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // ===== 手寫簽名板 =====
  // 用手指或滑鼠簽；輸出 600x200 的透明 PNG
  function signPad(id) {
    return '<div class="sigwrap"><canvas class="sig" id="' + id + '"></canvas>' +
      '<div class="sigbar"><span class="muted small">請在框內簽名</span><button type="button" class="link" data-sigclear="' + id + '">重簽</button></div></div>';
  }
  function bindSign(id) {
    var c = document.getElementById(id);
    if (!c) return;
    var ratio = window.devicePixelRatio || 1;
    var w = c.clientWidth, h = c.clientHeight;
    c.width = w * ratio; c.height = h * ratio;
    var g = c.getContext('2d');
    g.scale(ratio, ratio);
    g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#1a2a6c';
    c._dirty = false;
    var drawing = false, last = null;
    function pos(e) { var r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    c.addEventListener('pointerdown', function (e) {
      e.preventDefault(); drawing = true; last = pos(e);
      try { c.setPointerCapture(e.pointerId); } catch (x) {}
      g.beginPath(); g.arc(last.x, last.y, 1.1, 0, Math.PI * 2); g.fillStyle = g.strokeStyle; g.fill();
      c._dirty = true;
    });
    c.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      e.preventDefault();
      var p = pos(e);
      g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(p.x, p.y); g.stroke();
      last = p;
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { c.addEventListener(ev, function () { drawing = false; }); });
    // 手機上手指在簽名框裡移動時，不要讓畫面跟著捲動（iPhone 只看 touch 事件）
    ['touchstart', 'touchmove', 'touchend'].forEach(function (ev) {
      c.addEventListener(ev, function (e) { e.preventDefault(); }, { passive: false });
    });
    var clr = document.querySelector('[data-sigclear="' + id + '"]');
    if (clr) clr.onclick = function () { g.clearRect(0, 0, c.width, c.height); c._dirty = false; };
  }
  function signData(id) {
    var c = document.getElementById(id);
    if (!c || !c._dirty) return '';
    var out = document.createElement('canvas');
    out.width = 600; out.height = 200;
    out.getContext('2d').drawImage(c, 0, 0, 600, 200);
    return out.toDataURL('image/png');
  }

  // ===== 照片 =====
  function compress(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight, r = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas');
        c.width = Math.round(w * r); c.height = Math.round(h * r);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('讀不到這張照片')); };
      img.src = url;
    });
  }
  function addFiles(files, target, max, done) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var room = max - target.length;
    if (list.length > room) toast('最多 ' + max + ' 張，多的沒有加入', true);
    list = list.slice(0, room);
    busy(true, '處理照片中…');
    Promise.all(list.map(function (f) { return compress(f).catch(function () { return null; }); })).then(function (urls) {
      busy(false);
      var bad = 0;
      urls.forEach(function (u) { if (u) target.push(u); else bad++; });
      if (bad) toast(bad + ' 張照片讀不到，請換一張', true);
      done();
    });
  }
  function photoStrip(list, rmAttr, inputId, label) {
    return '<div class="photos">' + list.map(function (p, i) {
      return '<div class="ph"><img src="' + p + '" data-view><button type="button" class="x" ' + rmAttr + '="' + i + '">×</button></div>';
    }).join('') + (list.length < 5 ? '<label class="addph" for="' + inputId + '"><b>＋</b>' + label + '</label>' : '') + '</div>' +
      '<input type="file" id="' + inputId + '" accept="image/*" multiple class="hidden">';
  }

  // ===== 驗證 =====
  function resetLocal() {
    store.del(K_TOKEN); store.del(K_DATA);
    S.token = ''; S.data = null;
    closeModal();
    renderVerify();
  }

  function renderVerify() {
    $who.innerHTML = '';
    $app.innerHTML =
      '<form class="verify" id="vf">' +
      '<img class="vlogo" src="logo-large.png" alt="芊馨園護理之家">' +
      '<h1>第一次使用，請確認身分</h1>' +
      '<p class="muted small">驗證一次，這支手機或電腦就會記住你，之後打開直接使用。</p>' +
      '<label for="vn">姓名</label><input type="text" id="vn" autocomplete="name" required>' +
      '<label for="vp">手機號碼</label><input type="tel" id="vp" inputmode="numeric" autocomplete="tel" placeholder="09xxxxxxxx" required>' +
      '<button class="btn primary block" type="submit">確認</button>' +
      '<p class="muted small" style="margin-top:14px">名單由主任建立。輸入正確仍無法通過，請洽主任。</p>' +
      '</form>';
    document.getElementById('vf').onsubmit = function (e) {
      e.preventDefault();
      api('login', { name: document.getElementById('vn').value, phone: document.getElementById('vp').value }, false, '確認中…').then(function (r) {
        S.token = r.token;
        store.set(K_TOKEN, r.token);
        setData(r.data);
        S.tab = null;
        render();
        toast('驗證完成，歡迎 ' + r.data.user.name);
      }, function () {});
    };
  }

  function switchUser() {
    openModal('<h2>換人使用</h2><p>這台裝置會忘記「' + esc(me().name) + '」，下次要重新驗證身分。</p>' +
      '<div class="foot"><button class="btn" id="cx">取消</button><button class="btn danger" id="ok">確定</button></div>');
    document.getElementById('cx').onclick = closeModal;
    document.getElementById('ok').onclick = function () { api('logout', null, true).then(resetLocal, resetLocal); };
  }

  // ===== 主畫面 =====
  function todoList() { return reqs().filter(function (t) { return actionsOf(t).length; }); }

  function tabsFor() {
    var nTodo = todoList().length;
    var mineOpen = reqs().filter(function (t) { return t.mine && !isFinal(t.status); }).length;
    var tabs = [
      { k: 'todo', label: '待我處理', n: nTodo, alert: nTodo > 0 },
      { k: 'new', label: S.editId ? '補件' : '我要請購' },
      { k: 'mine', label: '我的請購', n: mineOpen },
      { k: 'all', label: role() === '副部長' ? '我簽核的' : '全部' }
    ];
    if (isBoss() && role() !== '副部長') tabs.push({ k: 'stats', label: '統計' });   // 副部長只看自己簽核的單，不看統計
    if (role() === '主任') tabs.push({ k: 'users', label: '帳號' });
    return tabs;
  }

  function render() {
    if (!S.token || !S.data) { renderVerify(); return; }
    var u = me();
    $who.innerHTML = esc(u.name) + '<span class="role">' + esc(u.role === '一般' ? u.unit : u.role) + '</span>';
    var tabs = tabsFor();
    if (!S.tab || !tabs.some(function (t) { return t.k === S.tab; })) S.tab = todoList().length ? 'todo' : (isBoss() ? 'all' : 'new');
    var html = '<div class="nav">' + tabs.map(function (t) {
      return '<button data-tab="' + t.k + '" class="' + (S.tab === t.k ? 'on' : '') + '">' + t.label +
        (t.n ? '<span class="n' + (t.alert ? ' alert' : '') + '">' + t.n + '</span>' : '') + '</button>';
    }).join('') + '</div>';
    if (u.role === '主任' && S.data.version !== APP_VERSION) {
      html += '<div class="note bad">後端程式還是舊版（' + esc(S.data.version || '沒有版本號') + '），畫面是 ' + APP_VERSION +
        '。請把新的 Code.gs 貼到 Apps Script，再到「管理部署作業」部署新版本。</div>';
    }
    if (S.tab === 'todo') html += viewTodo();
    else if (S.tab === 'new') html += S.doneId ? viewDone() : viewForm();
    else if (S.tab === 'mine') html += viewMine();
    else if (S.tab === 'all') html += viewAll();
    else if (S.tab === 'stats') html += viewStats();
    else if (S.tab === 'users') html += viewUsers();
    html += '<div class="foot-note">' + esc(u.name) + ' 使用中　<button class="link" id="switchUser">換人使用</button></div>';
    $app.innerHTML = html;
    bind();
  }

  function bind() {
    all('[data-tab]', $app).forEach(function (b) {
      b.onclick = function () { S.tab = b.getAttribute('data-tab'); S.doneId = ''; render(); window.scrollTo(0, 0); };
    });
    all('.card[data-id]', $app).forEach(function (c) { c.onclick = function () { openDetail(c.getAttribute('data-id')); }; });
    var su = document.getElementById('switchUser');
    if (su) su.onclick = switchUser;
    if (S.tab === 'new') bindForm();
    if (S.tab === 'all') bindAll();
    if (S.tab === 'stats') bindStats();
    if (S.tab === 'users') bindUsers();
  }

  // ===== 清單 =====
  var ACT_LABEL = { review: '待你初審', quote: '待你比價', dirApprove: '待你核示', vpApprove: '待你核示', sendHQ: '待登錄總部單號',
    purchase: '待你採購', checkGoods: '到貨，請驗收', resubmit: '退回補件，請修改', called: '待電話通知' };

  function card(t) {
    var acts = actionsOf(t);
    var due = t.status === '退回補件' && t.expireDate ? '<div class="meta bad">' + md(t.expireDate) + ' 前沒補件就自動結案</div>' : '';
    return '<div class="card' + (isFinal(t.status) ? ' done' : '') + '" data-id="' + esc(t.id) + '">' +
      '<h3><span class="no">' + esc(t.id) + '</span>' + esc(t.item) +
      ' <span class="tag s-' + esc(t.status) + '">' + esc(t.status) + '</span>' +
      (t.urgency === '急件' && !isFinal(t.status) ? '<span class="tag u-急件">急件</span>' : '') +
      (t.reapprove === 'Y' ? '<span class="tag late">重新核示</span>' : '') + '</h3>' +
      '<div class="meta">' + esc(t.qty) + ' ' + esc(t.qtyUnit) + '　' + amtText(t) + '　' + esc(typeShort(t)) + '</div>' +
      '<div class="meta">' + esc(t.requesterName) + '（' + esc(t.unit) + '）' + md(t.reqDate) + ' 請購</div>' + due +
      (acts.length ? '<div class="meta act">' + acts.map(function (k) {
        return k === 'called' ? '待電話通知：' + esc(t.callNeed) : ACT_LABEL[k];
      }).join('、') + '</div>' : '') +
      '</div>';
  }
  function typeShort(t) {
    if (t.type === 'A') return '損壞添購';
    if (t.type === 'B') return '耗材添購';
    return t.category === '其他' ? '其他：' + t.categoryOther : t.category;
  }
  function listHtml(list, empty) {
    return list.length ? list.map(card).join('') : '<div class="empty">' + empty + '</div>';
  }

  function viewTodo() {
    var list = todoList();
    var urgent = list.filter(function (t) { return t.urgency === '急件'; });
    var rest = list.filter(function (t) { return t.urgency !== '急件'; });
    return (urgent.length ? '<div class="group">急件</div>' + urgent.map(card).join('') + '<div class="group">其他</div>' : '') +
      listHtml(rest, urgent.length ? '沒有其他待辦' : '目前沒有要你處理的單');
  }
  function viewMine() {
    var mine = reqs().filter(function (t) { return t.mine; });
    var open = mine.filter(function (t) { return !isFinal(t.status); });
    var done = mine.filter(function (t) { return isFinal(t.status); });
    return '<div class="group">進行中</div>' + listHtml(open, '沒有進行中的請購') +
      (done.length ? '<div class="group">已結束（近半年）</div>' + done.map(card).join('') : '');
  }
  function viewAll() {
    var q = S.allQ.trim().toLowerCase();
    var list = reqs().filter(function (t) {
      if (S.allSt === '進行中' && isFinal(t.status)) return false;
      if (S.allSt === '已結束' && !isFinal(t.status)) return false;
      if (q && [t.id, t.item, t.requesterName, t.unit, t.status, t.quoteVendor, t.buyVendor].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    return '<div class="toolbar"><select id="aSt">' + ['進行中', '已結束', '全部'].map(function (v) {
      return '<option' + (S.allSt === v ? ' selected' : '') + '>' + v + '</option>';
    }).join('') + '</select><input type="search" id="aQ" placeholder="搜尋品項、單號、請購人、廠商" value="' + esc(S.allQ) + '"></div>' +
      '<div class="muted small" style="margin:4px 2px 8px">' + list.length + ' 張（已結束的單只顯示近半年）</div>' +
      listHtml(list, '沒有符合的請購單');
  }
  function bindAll() {
    document.getElementById('aSt').onchange = function (e) { S.allSt = e.target.value; render(); };
    var q = document.getElementById('aQ');
    q.oninput = function () { S.allQ = q.value; clearTimeout(bindAll._t); bindAll._t = setTimeout(function () { render(); var n = document.getElementById('aQ'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 300); };
  }

  // ===== 請購表單 =====
  function blankForm() {
    return { type: '', urgency: '一般', item: '', spec: '', packSpec: '', qty: '', qtyUnit: '', estPrice: '', location: '',
      repairNo: '', faultDesc: '', usage: '', stock: '', category: '', categoryOther: '', purposes: [], purposeOther: '',
      reason: '', discussed: '', discussion: '', benefit: '' };
  }
  function fld(k, label, opts) {
    opts = opts || {};
    var f = S.form, v = f[k] == null ? '' : f[k];
    var lab = '<label for="f_' + k + '">' + label + (opts.req === false ? '<span class="opt">選填</span>' : '<span class="req">*</span>') + '</label>';
    if (opts.area) return lab + '<textarea id="f_' + k + '" data-f="' + k + '" placeholder="' + esc(opts.ph || '') + '">' + esc(v) + '</textarea>';
    return lab + '<input type="' + (opts.num ? 'text' : 'text') + '"' + (opts.num ? ' inputmode="decimal"' : '') + ' id="f_' + k + '" data-f="' + k + '" value="' + esc(v) + '" placeholder="' + esc(opts.ph || '') + '">';
  }

  function viewForm() {
    if (!S.form) S.form = blankForm();
    var f = S.form, c = C();
    var h = '<div class="form">';
    if (S.editId) {
      var t = byId(S.editId);
      h += '<div class="note bad">補件 ' + esc(S.editId) + '：' + esc(t ? t.fixStage + '退回，' + t.fixReason : '') +
        '<br><span class="small">修改後重送，會從第一關重新審核。</span></div>';
    }
    h += '<label>請購類型<span class="req">*</span></label><div class="choices col">' + ['A', 'B', 'C'].map(function (k) {
      return '<button type="button" class="choice' + (f.type === k ? ' on' : '') + '" data-type="' + k + '">' + esc(c.types[k]) +
        '<small>' + { A: '要先報修，總務評估無法修復', B: '平常在用的耗材快用完了', C: '機構沒有的東西，要說明原因' }[k] + '</small></button>';
    }).join('') + '</div>';
    if (!f.type) return h + '</div>';

    h += '<label>緊急程度<span class="req">*</span></label><div class="choices">' + c.urgency.map(function (u) {
      return '<button type="button" class="choice u-' + u + (f.urgency === u ? ' on' : '') + '" data-u="' + u + '">' + u + '</button>';
    }).join('') + '</div>';

    if (f.type === 'A') {
      h += fld('repairNo', '報修單號', { ph: '例如 RP-0012' }) +
        '<div class="hint">報修單要先申請報廢，才能請購。</div>' +
        fld('item', '物品名稱') + '<div id="repeatHint"></div>' +
        fld('spec', '型號或規格') + fld('location', '存放地點') +
        fld('faultDesc', '故障情形及補充說明', { area: true });
    } else if (f.type === 'B') {
      h += fld('item', '耗材名稱') + '<div id="repeatHint"></div>' +
        '<div class="grid2"><div>' + fld('spec', '型號') + '</div><div>' + fld('packSpec', '包裝規格', { ph: '例如 100 入／盒' }) + '</div></div>' +
        fld('usage', '使用時機') + fld('location', '存放地點') + fld('stock', '目前庫存／預估剩餘量', { ph: '例如 剩 2 盒，約用 5 天' });
    } else {
      h += '<label>請購項目分類<span class="req">*</span></label><select id="f_category" data-f="category"><option value="">請選擇</option>' +
        c.categories.map(function (v) { return '<option' + (f.category === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>' +
        (f.category === '其他' ? fld('categoryOther', '其他分類說明') : '') +
        fld('item', '項目名稱') + '<div id="repeatHint"></div>' +
        '<div class="grid2"><div>' + fld('spec', '品牌／型號') + '</div><div>' + fld('packSpec', '規格／包裝規格') + '</div></div>' +
        fld('location', '使用／存放地點');
    }
    if (f.type === 'B') {
      // 既有耗材不用填金額，由行政組長比價決定
      h += '<div class="grid2"><div>' + fld('qty', '數量', { num: true }) + '</div><div>' + fld('qtyUnit', '單位', { ph: '盒、包、箱' }) + '</div></div>' +
        '<div class="hint">既有耗材不用填金額，由行政組長比價後決定。</div>';
    } else {
      h += '<div class="grid2 g3"><div>' + fld('qty', '數量', { num: true }) + '</div><div>' + fld('qtyUnit', '單位', { ph: '盒、台、個' }) + '</div><div>' +
        fld('estPrice', '預估單價（元）', { num: true }) + '</div></div>' +
        '<div class="total">預估總金額：<b id="estTotal">' + (estTotal() ? money(estTotal()) : '－') + '</b>　<span class="muted small" id="estLevel">' + levelText(estTotal()) + '</span></div>';
    }

    if (f.type === 'C') {
      h += '<label>請購用途（可複選）<span class="req">*</span></label><div class="choices">' + c.purposes.map(function (p) {
        return '<button type="button" class="choice' + (f.purposes.indexOf(p) >= 0 ? ' on' : '') + '" data-p="' + esc(p) + '">' + esc(p) + '</button>';
      }).join('') + '</div>' +
        (f.purposes.indexOf('其他') >= 0 ? fld('purposeOther', '其他用途說明') : '') +
        fld('reason', '申請原因及目前遇到的問題', { area: true }) +
        '<label>是否經過團隊討論或評估<span class="req">*</span></label><div class="choices">' +
        [['Y', '是'], ['N', '否']].map(function (x) { return '<button type="button" class="choice' + (f.discussed === x[0] ? ' on' : '') + '" data-d="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>' +
        (f.discussed === 'N' ? '<div class="note bad">新請購項目要先經過團隊討論或評估，才能送出。</div>' : '') +
        fld('discussion', '討論／評估內容', { area: true }) +
        fld('benefit', '預期添購後可以達成的效果', { area: true });
    }

    var editT = S.editId ? byId(S.editId) : null;
    h += '<label>參考圖片／產品型錄' + (f.type === 'C' && !editT ? '<span class="req">*</span>' : '<span class="opt">選填</span>') + '</label>' +
      photoStrip(S.photos, 'data-rm', 'fPhoto', '拍照或選照片');
    h += '<label>請購人簽名<span class="req">*</span></label>' + signPad('sigNew');
    h += '<button class="btn primary block" id="fSubmit" style="margin-top:16px">' + (S.editId ? '補件重送' : '送出請購') + '</button>';
    if (S.editId) h += '<button class="btn block" id="fCancelEdit" style="margin-top:8px">放棄補件</button>';
    return h + '</div>';
  }

  function estTotal() {
    var q = Number(String(S.form.qty).replace(/,/g, '')), p = Number(String(S.form.estPrice).replace(/,/g, ''));
    return q > 0 && p >= 0 && isFinite(q * p) ? Math.round(q * p) : 0;
  }
  function levelText(n) {
    if (!n) return '';
    var c = C();
    if (n <= c.limitDir) return '主任核示';
    if (n <= c.limitVp) return '主任、副部長核示';
    return '超過 ' + c.limitVp.toLocaleString() + '，副部長核示後送總部';
  }

  function bindForm() {
    if (S.doneId) {
      var again = document.getElementById('again');
      if (again) again.onclick = function () { S.doneId = ''; render(); };
      return;
    }
    var f = S.form;
    all('[data-type]', $app).forEach(function (b) { b.onclick = function () { f.type = b.getAttribute('data-type'); render(); }; });
    all('[data-u]', $app).forEach(function (b) { b.onclick = function () { f.urgency = b.getAttribute('data-u'); render(); }; });
    all('[data-d]', $app).forEach(function (b) { b.onclick = function () { f.discussed = b.getAttribute('data-d'); render(); }; });
    all('[data-p]', $app).forEach(function (b) {
      b.onclick = function () {
        var p = b.getAttribute('data-p'), i = f.purposes.indexOf(p);
        if (i >= 0) f.purposes.splice(i, 1); else f.purposes.push(p);
        render();
      };
    });
    all('[data-f]', $app).forEach(function (el) {
      var k = el.getAttribute('data-f');
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
        f[k] = el.value;
        if (k === 'category') render();
        if ((k === 'qty' || k === 'estPrice') && document.getElementById('estTotal')) {
          document.getElementById('estTotal').textContent = estTotal() ? money(estTotal()) : '－';
          document.getElementById('estLevel').textContent = levelText(estTotal());
        }
      });
    });
    var item = document.getElementById('f_item');
    if (item) item.addEventListener('blur', checkRepeat);
    var fp = document.getElementById('fPhoto');
    if (fp) fp.onchange = function (e) { addFiles(e.target.files, S.photos, 5, render); e.target.value = ''; };
    all('[data-rm]', $app).forEach(function (b) { b.onclick = function () { S.photos.splice(+b.getAttribute('data-rm'), 1); render(); }; });
    all('.photos img[data-view]', $app).forEach(function (im) { im.onclick = function () { viewPhoto(im.src); }; });
    bindSign('sigNew');
    var sub = document.getElementById('fSubmit');
    if (sub) sub.onclick = submitForm;
    var ce = document.getElementById('fCancelEdit');
    if (ce) ce.onclick = function () { S.editId = ''; S.form = null; S.photos = []; S.tab = 'mine'; render(); };
    if (f.item) checkRepeat();
  }

  function checkRepeat() {
    var box = document.getElementById('repeatHint');
    if (!box || !S.form.item.trim()) { if (box) box.innerHTML = ''; return; }
    api('checkRepeat', { item: S.form.item, id: S.editId }, true).then(function (r) {
      var b = document.getElementById('repeatHint');
      if (!b) return;
      var h = r.hit;
      b.innerHTML = h ? '<div class="note bad">「' + esc(h.item) + '」' + (h.status === '已結案' || h.status === '已送總部' ? md(h.date) + ' 已經買過（' + esc(h.id) + '），' + C().repeatDays + ' 天內不能再請購' : '已經有請購單在進行中（' + esc(h.id) + '，' + esc(h.status) + '）') + '</div>' : '';
    }, function () {});
  }

  function submitForm() {
    var f = S.form;
    var sign = signData('sigNew');
    if (!sign) { toast('請在簽名框內簽名', true); return; }
    var fields = Object.assign({}, f, { purposes: f.purposes.slice() });
    var photos = S.photos.map(function (p) { return { dataUrl: p }; });
    var action = S.editId ? 'resubmit' : 'createReq';
    var payload = { fields: fields, photos: photos, sign: sign };
    if (S.editId) payload.id = S.editId;
    api(action, payload, false, '送出中…').then(function (r) {
      setData(r);
      S.doneId = S.editId || r.result.id;
      S.editId = ''; S.form = null; S.photos = [];
      render();
      window.scrollTo(0, 0);
    }, function () {});
  }

  function viewDone() {
    var t = byId(S.doneId);
    return '<div class="done-box"><div class="big">已送出 ' + esc(S.doneId) + '</div>' +
      (t ? '<p>' + esc(t.item) + '　' + amtText(t) + '<br>目前：<b>' + esc(t.status) + '</b>' +
        (t.status === '待初審' ? '（' + esc(t.reviewRole) + '）' : t.reviewSkip ? '（' + esc(skipText(t)) + '）' : '') + '</p>' : '') +
      '<p class="muted small">審核結果會由行政組打電話通知你；也可以在「我的請購」查看進度。</p>' +
      '<button class="btn primary" id="again">再請購一筆</button></div>';
  }

  // ===== 明細 =====
  function openDetail(id) {
    S.detailId = id;
    var t = byId(id);
    openModal(t ? detailHtml(t, null) : '<div class="center muted">讀取中…</div>');
    api('getReq', { id: id }, !!t, '讀取中…').then(function (d) {
      if (S.detailId !== id) return;
      $mbody.innerHTML = detailHtml(d.req, d);
      bindDetail(d.req, d);
    }, function () { if (S.detailId === id && !t) closeModal(); });
  }

  function kv(label, v) { return v ? '<dt>' + label + '</dt><dd>' + esc(v) + '</dd>' : ''; }
  function kvH(label, html) { return html ? '<dt>' + label + '</dt><dd>' + html + '</dd>' : ''; }

  function detailHtml(t, d) {
    var c = C();
    var h = '<h2><span class="muted" style="font-weight:500">' + esc(t.id) + '</span>' + esc(t.item) +
      '<span class="tag s-' + esc(t.status) + '">' + esc(t.status) + '</span>' +
      (t.urgency === '急件' ? '<span class="tag u-急件">急件</span>' : '') + '</h2>';
    if (t.status === '退回補件') h += '<div class="note bad">' + esc(t.fixStage) + '退回補件（' + esc(t.fixBy) + '）：' + esc(t.fixReason) +
      (t.expireDate ? '<br><span class="small">' + md(t.expireDate) + ' 前沒補件，系統會自動結案</span>' : '') + '</div>';
    if (t.status === '不同意') h += '<div class="note bad">' + esc(t.rejectStage) + '不同意（' + esc(t.rejectBy) + '）：' + esc(t.rejectReason) + '</div>';
    if (t.reapprove === 'Y') h += '<div class="note bad">實際購買金額 ' + money(t.buyTotal) + ' 超過原核准級距（' + money(t.approvedAmount) + '），重新核示</div>';
    if (t.status === '待驗收' && t.checkNote) h += '<div class="note">上次驗收不符：' + esc(t.checkNote) + '</div>';
    if (t.status === '待採購' && t.checkNote) h += '<div class="note bad">驗收不符：' + esc(t.checkNote) + '</div>';

    h += '<dl class="kv">' +
      kv('請購類型', c.types[t.type]) +
      kv('請購人', t.requesterName + '（' + t.unit + '）　' + md(t.reqDate)) +
      kvH('手機', isBoss() ? '<a class="link" href="tel:' + esc(t.requesterPhone) + '">' + esc(t.requesterPhone) + '</a>' : '') +
      kv('報修單號', t.repairNo ? t.repairNo + '（' + t.repairCheck + '）' : '') +
      kv('分類', t.type === 'C' ? typeShort(t) : '') +
      kv(t.type === 'C' ? '品牌／型號' : t.type === 'A' ? '型號或規格' : '型號', t.spec) +
      kv(t.type === 'C' ? '規格／包裝' : '包裝規格', t.packSpec) +
      kv('數量', t.qty + ' ' + t.qtyUnit) +
      kv('預估單價', money(t.estPrice)) + kv('預估總金額', money(t.estTotal)) +
      kv('存放地點', t.location) +
      kv('故障情形', t.faultDesc) + kv('使用時機', t.usage) + kv('目前庫存', t.stock) +
      kv('用途', t.purposes ? t.purposes + (t.purposeOther ? '（' + t.purposeOther + '）' : '') : '') +
      kv('申請原因', t.reason) + kv('團隊討論', t.discussed === 'Y' ? '是。' + t.discussion : '') + kv('預期效益', t.benefit) +
      '</dl>';

    var rv = kv('初審', t.reviewBy ? t.reviewBy + '　' + t.reviewResult + '　' + mdt(t.reviewAt) + (t.reviewComment ? '\n' + t.reviewComment : '') : (t.reviewRole ? '' : skipText(t))) +
      kv('比價金額', money(t.quoteAmount)) + kv('廠商', t.quoteVendor) + kv('比價結果', t.quoteResult) + kv('評估意見', t.quoteOpinion) +
      kv('比價', t.quoteBy ? t.quoteBy + '　' + t.quoteDecision + '　' + mdt(t.quoteAt) : '') +
      kv('主任核示', t.dirBy ? t.dirBy + '　' + t.dirResult + '　' + mdt(t.dirAt) + (t.dirComment ? '\n' + t.dirComment : '') : '') +
      kv('副部長核示', t.vpBy ? t.vpBy + '　' + t.vpResult + '　' + mdt(t.vpAt) + (t.vpComment ? '\n' + t.vpComment : '') : '') +
      kv('核准金額', money(t.approvedAmount)) +
      kv('總部請購單', t.hqNo ? t.hqNo + '　送交 ' + md(t.hqDate) + '（' + t.hqBy + '）' : '');
    if (rv) h += '<div class="sec">審核</div><dl class="kv">' + rv + '</dl>';

    var buy = kv('購買品項', t.buyItem) + kv('廠商／平台', [t.buyVendor, t.buyContact].filter(Boolean).join('　')) +
      kv('品牌型號', t.buyBrand) + kv('購買數量', t.buyQty ? t.buyQty + ' ' + t.buyUnit : '') +
      kv('實際單價', money(t.buyPrice)) + kv('實際總金額', money(t.buyTotal)) + kv('購買日期', t.buyDate ? md(t.buyDate) : '') +
      kv('採購方式', t.buyMethod ? t.buyMethod + (t.buyShop ? '：' + t.buyShop : '') : '') +
      kv('發票', t.invType ? t.invType + '　' + (t.invNo || '') + '　' + (t.invDate ? md(t.invDate) : '') : '') +
      kv('含稅總金額', money(t.invTotal)) + kv('差異原因', t.diffReason) +
      kv('驗收', t.checkBy ? t.checkBy + '　' + mdt(t.checkAt) : '');
    if (buy && !(d && t.actions.indexOf('purchase') >= 0)) h += '<div class="sec">採購</div><dl class="kv">' + buy + '</dl>';

    if (!d) return h + '<div class="muted small" style="margin-top:12px">讀取中…</div>';

    var canAdd = t.actions.indexOf('addPhotos') >= 0;
    h += '<div class="sec">照片</div><div class="photos" id="dPhotos">' + d.files.map(function (p) {
      var src = S.fileCache[p.id];
      return '<div class="ph' + (src ? '' : ' load') + '" data-pid="' + esc(p.id) + '">' + (src ? '<img src="' + src + '">' : '載入中') + '<span class="k">' + esc(p.kind) + '</span></div>';
    }).join('') + (canAdd ? '<label class="addph" for="dPhoto"><b>＋</b>加照片</label>' : '') + '</div>' +
      '<input type="file" id="dPhoto" accept="image/*" multiple class="hidden">';
    if (!d.files.length && !canAdd) h += '<div class="muted small">沒有照片</div>';

    h += actionHtml(t);

    h += '<div class="sec">簽名紀錄</div><ul class="timeline">' + d.signs.map(function (s) {
      return '<li><b>' + esc(s.step) + '</b>　' + esc(s.by) + '　' + esc(s.decision) + ' <span class="t">' + mdt(s.at) + '</span>' +
        ' <button class="link small" data-sign="' + esc(s.id) + '">看簽名</button>' +
        (s.comment ? '<div class="small">' + esc(s.comment) + '</div>' : '') + '</li>';
    }).join('') + '</ul>';
    h += '<div class="sec">處理紀錄</div><ul class="timeline">' + d.history.map(function (x) {
      return '<li><b>' + esc(x.to) + '</b>　' + esc(x.by) + ' <span class="t">' + mdt(x.at) + '</span>' +
        (x.comment ? '<div class="small">' + esc(x.comment) + '</div>' : '') + '</li>';
    }).join('') + '</ul>';

    h += '<div id="ask"></div><div class="foot" id="dFoot">';
    if (t.actions.indexOf('cancelReq') >= 0) h += '<button class="btn danger" id="dCancel">撤回</button>';
    if (t.status === '已結案' || t.status === '已送總部') h += '<button class="btn" id="dPrint">列印請購單</button>';
    h += '<button class="btn" id="dClose">關閉</button></div>';
    return h;
  }

  // 各關的操作區
  function actOf(t) {
    var a = S.act[t.id];
    if (!a) {
      a = S.act[t.id] = { decision: '', comment: '', fields: {} };
      ['quoteAmount', 'quoteVendor', 'quoteResult', 'quoteOpinion'].forEach(function (k) { a.fields[k] = t[k] || ''; });
      ['buyItem', 'buyVendor', 'buyContact', 'buyBrand', 'buyQty', 'buyUnit', 'buyPrice', 'buyTotal', 'buyDate', 'buyMethod', 'buyShop',
        'invType', 'invNo', 'invDate', 'invPretax', 'invTax', 'invTotal', 'invBuyerId', 'diffReason'].forEach(function (k) { a.fields[k] = t[k] || ''; });
      if (!a.fields.buyItem) a.fields.buyItem = t.item;
      if (!a.fields.buyQty) a.fields.buyQty = t.qty;
      if (!a.fields.buyUnit) a.fields.buyUnit = t.qtyUnit;
      if (!a.fields.buyVendor) a.fields.buyVendor = t.quoteVendor || '';
      if (!a.fields.invBuyerId) a.fields.invBuyerId = C().buyerId;
      if (!a.fields.buyDate) a.fields.buyDate = today();
      a.hqNo = ''; a.hqDate = today(); a.invPhotos = []; a.chkPhotos = [];
    }
    return a;
  }
  function aIn(t, k, label, opts) {
    opts = opts || {};
    var v = actOf(t).fields[k] || '';
    var lab = '<label>' + label + (opts.req ? '<span class="req">*</span>' : '<span class="opt">選填</span>') + '</label>';
    if (opts.area) return lab + '<textarea data-a="' + k + '">' + esc(v) + '</textarea>';
    if (opts.sel) return lab + '<select data-a="' + k + '"><option value="">請選擇</option>' + opts.sel.map(function (o) {
      return '<option' + (v === o ? ' selected' : '') + '>' + esc(o) + '</option>';
    }).join('') + '</select>';
    return lab + '<input type="' + (opts.date ? 'date' : 'text') + '"' + (opts.num ? ' inputmode="decimal"' : '') + ' data-a="' + k + '" value="' + esc(v) + '">';
  }
  function decisionHtml(t, stepName) {
    var a = actOf(t);
    return '<label>' + stepName + '結果<span class="req">*</span></label><div class="choices">' +
      [['approve', '同意'], ['fix', '退回補件'], ['reject', '不同意']].map(function (x) {
        return '<button type="button" class="choice dc-' + x[0] + (a.decision === x[0] ? ' on' : '') + '" data-dec="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div>' +
      '<label>意見' + (a.decision && a.decision !== 'approve' ? '<span class="req">*</span>' : '<span class="opt">選填</span>') + '</label>' +
      '<textarea id="actComment" placeholder="' + (a.decision === 'fix' ? '請寫要補什麼' : a.decision === 'reject' ? '請寫不同意的原因' : '') + '">' + esc(a.comment) + '</textarea>';
  }

  function actionHtml(t) {
    var acts = t.actions, c = C(), a;
    var h = '';
    function box(title, inner, btn) {
      return '<div class="actbox"><div class="ptitle">' + title + '</div>' + inner +
        '<label>簽名<span class="req">*</span></label>' + signPad('sigAct') +
        '<button class="btn primary block" id="actGo" style="margin-top:12px">' + btn + '</button></div>';
    }
    var amt = amountOf(t);
    if (acts.indexOf('review') >= 0) h += box('初審（' + esc(t.reviewRole) + '）', decisionHtml(t, '初審'), '送出初審');
    if (acts.indexOf('quote') >= 0) {
      a = actOf(t);
      h += box('費用評估及比價', decisionHtml(t, '比價') +
        (a.decision === 'approve' ? '<div class="grid2"><div>' + aIn(t, 'quoteAmount', '比價後採購金額（元）', { req: true, num: true }) + '</div><div>' +
          aIn(t, 'quoteVendor', '廠商名稱', { req: true }) + '</div></div>' +
          aIn(t, 'quoteResult', '報價／比價結果', { req: true, area: true }) + aIn(t, 'quoteOpinion', '評估意見', { area: true }) +
          '<div class="hint" id="qLevel">' + levelText(Number(a.fields.quoteAmount) || 0) + '</div>' : ''), '送出比價');
    }
    if (acts.indexOf('dirApprove') >= 0) h += box('主任核示　' + money(amt), (t.reapprove === 'Y' ? '' : '<div class="hint">' + levelText(Number(amt)) + '</div>') + decisionHtml(t, '核示'), '送出核示');
    if (acts.indexOf('vpApprove') >= 0) h += box('副部長核示　' + money(amt), '<div class="hint">' + levelText(Number(amt)) + '</div>' + decisionHtml(t, '核示'), '送出核示');
    if (acts.indexOf('sendHQ') >= 0) {
      a = actOf(t);
      h += '<div class="actbox"><div class="ptitle">送總部採購評估</div>' +
        '<div class="hint">超過 ' + c.limitVp.toLocaleString() + ' 元，另立總部請購單，附上本單送總部。</div>' +
        '<label>總部請購單編號<span class="req">*</span></label><input type="text" id="hqNo" value="' + esc(a.hqNo) + '">' +
        '<label>送交總部日期<span class="req">*</span></label><input type="date" id="hqDate" value="' + esc(a.hqDate) + '">' +
        '<button class="btn primary block" id="hqGo" style="margin-top:12px">登錄並結案</button></div>';
    }
    if (acts.indexOf('purchase') >= 0) {
      a = actOf(t);
      var f = a.fields;
      h += '<div class="actbox"><div class="ptitle">購買資訊及發票（核准金額 ' + money(t.approvedAmount) + '）</div>' +
        aIn(t, 'buyItem', '購買品項名稱', { req: true }) +
        '<div class="grid2"><div>' + aIn(t, 'buyVendor', '購買廠商名稱／平台', { req: true }) + '</div><div>' + aIn(t, 'buyContact', '廠商聯絡方式') + '</div></div>' +
        aIn(t, 'buyBrand', '產品品牌／型號') +
        '<div class="grid2 g3"><div>' + aIn(t, 'buyQty', '購買數量', { req: true, num: true }) + '</div><div>' + aIn(t, 'buyUnit', '單位', { req: true }) + '</div><div>' +
        aIn(t, 'buyPrice', '實際單價', { req: true, num: true }) + '</div></div>' +
        '<div class="grid2"><div>' + aIn(t, 'buyTotal', '實際購買總金額', { req: true, num: true }) + '</div><div>' + aIn(t, 'buyDate', '購買日期', { req: true, date: true }) + '</div></div>' +
        '<label>採購方式<span class="req">*</span></label><div class="choices">' + c.buyMethods.map(function (m) {
          return '<button type="button" class="choice' + (f.buyMethod === m ? ' on' : '') + '" data-bm="' + m + '">' + m + '</button>';
        }).join('') + '</div>' +
        (f.buyMethod && f.buyMethod !== '廠商報價' ? aIn(t, 'buyShop', '網路購物平台／實體店鋪名稱', { req: true }) : '') +
        '<label>發票類型<span class="req">*</span></label><div class="choices">' + c.invTypes.map(function (m) {
          return '<button type="button" class="choice' + (f.invType === m ? ' on' : '') + '" data-it="' + m + '">' + m + '</button>';
        }).join('') + '</div>' +
        '<div class="grid2"><div>' + aIn(t, 'invNo', '發票／收據號碼', { req: f.invType === '統一發票' }) + '</div><div>' + aIn(t, 'invDate', '開立日期', { req: true, date: true }) + '</div></div>' +
        '<div class="grid2 g3"><div>' + aIn(t, 'invPretax', '未稅金額', { num: true }) + '</div><div>' + aIn(t, 'invTax', '營業稅額', { num: true }) + '</div><div>' +
        aIn(t, 'invTotal', '含稅總金額', { req: true, num: true }) + '</div></div>' +
        aIn(t, 'invBuyerId', '買受人統一編號') +
        '<div class="hint" id="diffHint"></div>' + aIn(t, 'diffReason', '金額差異原因', { area: true }) +
        '<label>發票／收據照片<span class="req">*</span></label>' + photoStrip(a.invPhotos, 'data-irm', 'invPhoto', '拍發票') +
        '<div class="hint">已上傳的發票照片在上方「照片」區。</div>' +
        '<label>行政組承辦人簽名<span class="req">*</span></label>' + signPad('sigAct') +
        '<div class="acts2"><button class="btn" id="buySave">先暫存</button><button class="btn primary" id="buyGo">送出，通知驗收</button></div></div>';
    }
    if (acts.indexOf('checkGoods') >= 0) {
      a = actOf(t);
      h += '<div class="actbox"><div class="ptitle">到貨驗收</div>' +
        '<div class="hint">請確認品項、數量和請購的一樣。</div><div class="choices">' +
        [['ok', '相符'], ['no', '不符']].map(function (x) {
          return '<button type="button" class="choice' + (a.decision === x[0] ? ' on' : '') + '" data-chk="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' +
        (a.decision === 'no' ? '<label>哪裡不符<span class="req">*</span></label><textarea id="actComment">' + esc(a.comment) + '</textarea>' : '') +
        '<label>驗收照片<span class="req">*</span></label>' + photoStrip(a.chkPhotos, 'data-crm', 'chkPhoto', '拍到貨照片') +
        '<div class="hint">請拍到貨的東西' + (a.decision === 'no' ? '，不符的地方要拍清楚' : '') + '。</div>' +
        '<label>簽名<span class="req">*</span></label>' + signPad('sigAct') +
        '<button class="btn primary block" id="chkGo" style="margin-top:12px">送出驗收</button></div>';
    }
    if (acts.indexOf('resubmit') >= 0) h += '<div class="actbox"><div class="ptitle">退回補件</div><button class="btn primary block" id="goFix">修改後重送</button></div>';
    if (acts.indexOf('called') >= 0) {
      h += '<div class="actbox"><div class="ptitle">待電話通知請購人：' + esc(t.callNeed) + '</div>' +
        '<div>' + esc(t.requesterName) + '　<a class="link" href="tel:' + esc(t.requesterPhone) + '">' + esc(t.requesterPhone) + '</a></div>' +
        '<button class="btn primary block" id="calledGo" style="margin-top:10px">已通知</button></div>';
    }
    return h;
  }

  function bindDetail(t, d) {
    document.getElementById('dClose').onclick = closeModal;
    all('[data-pid]', $mbody).forEach(function (el) {
      var pid = el.getAttribute('data-pid');
      if (S.fileCache[pid]) { el.onclick = function () { viewPhoto(S.fileCache[pid]); }; return; }
      api('getFile', { fileId: pid }, true).then(function (r) {
        S.fileCache[pid] = r.dataUrl;
        el.className = 'ph'; el.innerHTML = '<img src="' + r.dataUrl + '">' + el.innerHTML.replace('載入中', '');
        el.onclick = function () { viewPhoto(r.dataUrl); };
      }, function () { el.innerHTML = '讀取失敗'; });
    });
    all('[data-sign]', $mbody).forEach(function (b) {
      b.onclick = function () {
        var sid = b.getAttribute('data-sign');
        if (S.fileCache[sid]) { viewPhoto(S.fileCache[sid]); return; }
        api('getFile', { fileId: sid, sign: true }, false, '讀取簽名…').then(function (r) { S.fileCache[sid] = r.dataUrl; viewPhoto(r.dataUrl); }, function () {});
      };
    });
    var dp = document.getElementById('dPhoto');
    if (dp) dp.onchange = function (e) {
      var tmp = [];
      addFiles(e.target.files, tmp, 5, function () {
        api('addPhotos', { id: t.id, photos: tmp.map(function (p) { return { dataUrl: p }; }) }, false, '上傳中…').then(function (r) {
          setData(r); toast('已加照片'); openDetail(t.id);
        }, function () {});
      });
      e.target.value = '';
    };
    var cx = document.getElementById('dCancel');
    if (cx) cx.onclick = function () {
      ask({ title: '確定撤回 ' + t.id + '？', danger: true, ok: '撤回', onOk: function () {
        api('cancelReq', { id: t.id }, false, '撤回中…').then(function (r) { after(r, '已撤回'); }, function () {});
      } });
    };
    var pr = document.getElementById('dPrint');
    if (pr) pr.onclick = function () { printReq(t.id); };

    // 操作區
    var a = S.act[t.id];
    function redraw() { $mbody.innerHTML = detailHtml(t, d); bindDetail(t, d); var b = $mbody.querySelector('.actbox'); if (b) b.scrollIntoView({ block: 'start' }); }
    all('[data-dec]', $mbody).forEach(function (b) { b.onclick = function () { actOf(t).decision = b.getAttribute('data-dec'); redraw(); }; });
    all('[data-chk]', $mbody).forEach(function (b) { b.onclick = function () { actOf(t).decision = b.getAttribute('data-chk'); redraw(); }; });
    all('[data-bm]', $mbody).forEach(function (b) { b.onclick = function () { actOf(t).fields.buyMethod = b.getAttribute('data-bm'); redraw(); }; });
    all('[data-it]', $mbody).forEach(function (b) { b.onclick = function () { actOf(t).fields.invType = b.getAttribute('data-it'); redraw(); }; });
    var cm = document.getElementById('actComment');
    if (cm) cm.oninput = function () { actOf(t).comment = cm.value; };
    all('[data-a]', $mbody).forEach(function (el) {
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
        var k = el.getAttribute('data-a');
        actOf(t).fields[k] = el.value;
        if (k === 'quoteAmount') { var q = document.getElementById('qLevel'); if (q) q.textContent = levelText(Number(el.value.replace(/,/g, '')) || 0); }
        if (k === 'buyTotal') diffHint();
      });
    });
    function diffHint() {
      var el = document.getElementById('diffHint');
      if (!el) return;
      var f = actOf(t).fields, n = Number(String(f.buyTotal).replace(/,/g, '')), ap = Number(t.approvedAmount) || 0;
      if (!f.buyTotal || !isFinite(n)) { el.textContent = ''; return; }
      var dlt = n - ap;
      el.innerHTML = dlt === 0 ? '和核准金額相同' : '和核准金額差 ' + (dlt > 0 ? '+' : '') + dlt.toLocaleString() + ' 元，請填差異原因' +
        (tierOf(n) > tierOf(ap) ? '<br><b class="bad">超過核准級距，送出後會回主任重新核示</b>' : '');
    }
    diffHint();
    var ip = document.getElementById('invPhoto');
    if (ip) ip.onchange = function (e) { addFiles(e.target.files, actOf(t).invPhotos, 5, redraw); e.target.value = ''; };
    all('[data-irm]', $mbody).forEach(function (b) { b.onclick = function () { actOf(t).invPhotos.splice(+b.getAttribute('data-irm'), 1); redraw(); }; });
    var cp = document.getElementById('chkPhoto');
    if (cp) cp.onchange = function (e) { addFiles(e.target.files, actOf(t).chkPhotos, 5, redraw); e.target.value = ''; };
    all('[data-crm]', $mbody).forEach(function (b) { b.onclick = function () { actOf(t).chkPhotos.splice(+b.getAttribute('data-crm'), 1); redraw(); }; });
    all('.actbox .photos img[data-view]', $mbody).forEach(function (im) { im.onclick = function () { viewPhoto(im.src); }; });
    bindSign('sigAct');

    var go = document.getElementById('actGo');
    if (go) go.onclick = function () {
      var x = actOf(t);
      if (!x.decision) { toast('請選結果', true); return; }
      if (x.decision !== 'approve' && !x.comment.trim()) { toast(x.decision === 'fix' ? '請寫要補什麼' : '請寫不同意的原因', true); return; }
      var sign = signData('sigAct');
      if (!sign) { toast('請簽名', true); return; }
      var act = t.actions.indexOf('review') >= 0 ? 'review' : t.actions.indexOf('quote') >= 0 ? 'quote' : t.actions.indexOf('dirApprove') >= 0 ? 'dirApprove' : 'vpApprove';
      api(act, { id: t.id, decision: x.decision, comment: x.comment, fields: x.fields, sign: sign }, false, '送出中…').then(function (r) {
        delete S.act[t.id];
        after(r, '已送出（' + ({ approve: '同意', fix: '退回補件', reject: '不同意' }[x.decision]) + '）');
      }, function () {});
    };
    var hq = document.getElementById('hqGo');
    if (hq) hq.onclick = function () {
      api('sendHQ', { id: t.id, hqNo: document.getElementById('hqNo').value, hqDate: document.getElementById('hqDate').value }, false, '登錄中…')
        .then(function (r) { delete S.act[t.id]; after(r, '已登錄，結案'); }, function () {});
    };
    function buy(submit) {
      var x = actOf(t);
      var payload = { id: t.id, fields: x.fields, photos: x.invPhotos.map(function (p) { return { dataUrl: p }; }) };
      if (submit) {
        payload.sign = signData('sigAct');
        if (!payload.sign) { toast('請簽名', true); return; }
      }
      api(submit ? 'purchase' : 'savePurchase', payload, false, submit ? '送出中…' : '暫存中…').then(function (r) {
        if (submit) { delete S.act[t.id]; after(r, '已送出'); }
        else { x.invPhotos = []; setData(r); toast('已暫存'); openDetail(t.id); }
      }, function () {});
    }
    var bs = document.getElementById('buySave'); if (bs) bs.onclick = function () { buy(false); };
    var bg = document.getElementById('buyGo'); if (bg) bg.onclick = function () { buy(true); };
    var ck = document.getElementById('chkGo');
    if (ck) ck.onclick = function () {
      var x = actOf(t);
      if (!x.decision) { toast('請選相符或不符', true); return; }
      if (x.decision === 'no' && !x.comment.trim()) { toast('請寫哪裡不符', true); return; }
      if (!x.chkPhotos.length) { toast('請拍驗收照片', true); return; }
      var sign = signData('sigAct');
      if (!sign) { toast('請簽名', true); return; }
      api('checkGoods', { id: t.id, ok: x.decision === 'ok', note: x.comment, sign: sign, photos: x.chkPhotos.map(function (p) { return { dataUrl: p }; }) }, false, '送出中…').then(function (r) {
        delete S.act[t.id]; after(r, x.decision === 'ok' ? '驗收完成，已結案' : '已退回行政組');
      }, function () {});
    };
    var gf = document.getElementById('goFix');
    if (gf) gf.onclick = function () {
      var f = blankForm();
      Object.keys(f).forEach(function (k) { if (t[k] !== undefined) f[k] = t[k]; });
      f.purposes = t.purposes ? t.purposes.split('、') : [];
      S.form = f; S.editId = t.id; S.photos = []; S.doneId = '';
      closeModal(); S.tab = 'new'; render(); window.scrollTo(0, 0);
    };
    var cg = document.getElementById('calledGo');
    if (cg) cg.onclick = function () {
      api('called', { id: t.id }, false, '更新中…').then(function (r) { after(r, '已記錄通知'); }, function () {});
    };
    if (a === undefined) {}   // 保留暫存
  }
  function tierOf(n) { var c = C(); return n <= c.limitDir ? 1 : n <= c.limitVp ? 2 : 3; }

  function ask(opts) {
    var box = document.getElementById('ask');
    box.innerHTML = '<div class="askbox' + (opts.danger ? ' bad' : '') + '"><b>' + esc(opts.title) + '</b>' + (opts.body || '') +
      '<div class="foot"><button class="btn" id="askNo">取消</button><button class="btn ' + (opts.danger ? 'danger' : 'primary') + '" id="askOk">' + esc(opts.ok || '確定') + '</button></div></div>';
    document.getElementById('dFoot').classList.add('hidden');
    box.scrollIntoView({ block: 'center' });
    document.getElementById('askNo').onclick = function () { box.innerHTML = ''; document.getElementById('dFoot').classList.remove('hidden'); };
    document.getElementById('askOk').onclick = function () { opts.onOk(); };
  }

  function after(r, msg) { setData(r); toast(msg); closeModal(); render(); }

  // ===== 列印（比照紙本請購暨採購紀錄表） =====
  function printReq(id) {
    api('getPrint', { id: id }, false, '準備列印…').then(function (p) {
      $print.innerHTML = printHtml(p.req, p.signs, p.photos || {}) +
        '<div class="pbar noprint"><button class="btn" id="pClose">關閉</button><button class="btn primary" id="pGo">列印／存成 PDF</button></div>';
      $print.className = 'print';
      document.body.classList.add('printing');
      document.getElementById('pClose').onclick = function () { $print.className = 'print hidden'; $print.innerHTML = ''; document.body.classList.remove('printing'); };
      document.getElementById('pGo').onclick = function () {
        var old = document.title;
        document.title = '請購單_' + id;
        window.print();
        document.title = old;
      };
    }, function () {});
  }

  function printHtml(t, sg, ph) {
    var c = C();
    function box(on) { return on ? '☑' : '☐'; }
    function row(label, v) { return '<tr><th>' + label + '</th><td>' + esc(v == null ? '' : v) + '</td></tr>'; }
    function sign(step) {
      var s = sg[step];
      if (!s) return '<div class="psign"><div class="pimg"></div><div class="pby">　</div></div>';
      return '<div class="psign"><div class="pimg">' + (s.img ? '<img src="' + s.img + '">' : '') + '</div>' +
        '<div class="pby">' + esc(s.by) + '　' + esc(s.decision) + '　' + roc(s.at) + '</div>' +
        (s.comment ? '<div class="pcm">意見：' + esc(s.comment) + '</div>' : '') + '</div>';
    }
    // 左邊照片、右邊簽名
    function photoRow(title, list, signTitle, step) {
      list = list || [];
      return '<div class="prow"><div class="pphotos"><div class="pst">' + title + '</div><div class="pimgs n' + Math.min(list.length, 4) + '">' +
        (list.length ? list.map(function (src) { return '<img src="' + src + '">'; }).join('') : '<span class="muted small">（沒有照片）</span>') +
        '</div></div><div><div class="pst">' + signTitle + '</div>' + sign(step) + '</div></div>';
    }
    var ps = t.purposes ? t.purposes.split('、') : [];
    var h = '<div class="paper">' +
      '<h1>芊馨園護理之家　請購暨採購紀錄表</h1>' +
      '<div class="pmeta">表單編號：' + esc(t.id) + '　　填表日期：' + roc(t.reqDate) + '　　緊急程度：' + esc(t.urgency) + '</div>' +
      '<h2>第一部分　請購人基本資料</h2><table class="pt">' +
      row('請購單位', t.unit) + row('請購人姓名', t.requesterName) + row('聯絡方式', t.requesterPhone) + '</table>' +
      '<h2>第二部分　請購項目及需求內容</h2>' +
      '<div class="pline">請購類型：' + ['A', 'B', 'C'].map(function (k) { return box(t.type === k) + ' ' + k + '. ' + c.types[k]; }).join('　') + '</div>' +
      '<table class="pt">';
    if (t.type === 'A') {
      h += row('報修單號', t.repairNo + '（' + t.repairCheck + '）') + row('物品名稱', t.item) + row('型號或規格', t.spec) +
        row('存放地點', t.location) + row('故障情形及補充說明', t.faultDesc);
    } else if (t.type === 'B') {
      h += row('耗材名稱', t.item) + row('型號', t.spec) + row('包裝規格', t.packSpec) + row('使用時機', t.usage) +
        row('存放地點', t.location) + row('目前庫存／預估剩餘量', t.stock);
    } else {
      h += row('請購項目分類', t.category + (t.categoryOther ? '：' + t.categoryOther : '')) + row('項目名稱', t.item) +
        row('品牌／型號', t.spec) + row('規格／包裝規格', t.packSpec) + row('使用／存放地點', t.location);
    }
    h += row('請購數量', t.qty + ' ' + t.qtyUnit) + (t.type === 'B' ? row('預估金額', '既有耗材免填，依比價金額') : row('預估單價', money(t.estPrice)) + row('預估總金額', money(t.estTotal))) + '</table>';
    if (t.type === 'C') {
      h += '<div class="pline">請購用途：' + c.purposes.map(function (p) { return box(ps.indexOf(p) >= 0) + ' ' + p; }).join('　') +
        (t.purposeOther ? '（' + esc(t.purposeOther) + '）' : '') + '</div>' +
        '<table class="pt">' + row('申請原因及目前遇到的問題', t.reason) +
        row('是否經過團隊討論或評估', t.discussed === 'Y' ? '是' : '否') + row('討論／評估內容', t.discussion) +
        row('預期添購後可以達成的效果', t.benefit) + '</table>';
    }
    h += '<div class="psigns"><div><div class="pst">請購人簽章</div>' + sign('請購人') + '</div></div>' +
      '<h2>第三部分　主管核示及採購評估</h2>' +
      '<div class="psigns">' +
      '<div><div class="pst">一、初審' + (t.reviewRole ? '（' + esc(t.reviewRole) + '）' : '（' + esc(skipText(t)) + '）') + '</div>' + sign('初審') + '</div>' +
      '<div><div class="pst">二、行政組長費用評估及比價</div>' + sign('比價') + '</div></div>' +
      '<table class="pt">' + row('比價後採購金額', money(t.quoteAmount)) + row('廠商名稱', t.quoteVendor) +
      row('報價／比價結果', t.quoteResult) + row('評估意見', t.quoteOpinion) + '</table>' +
      '<div class="psigns"><div><div class="pst">三、主任核示</div>' + sign('主任核示') + '</div>' +
      '<div><div class="pst">副部長核示（超過 ' + c.limitDir.toLocaleString() + ' 元）</div>' + sign('副部長核示') + '</div></div>';
    if (t.hqNo) h += '<table class="pt">' + row('總部請購單編號', t.hqNo) + row('送交總部日期', roc(t.hqDate)) + row('承辦人', t.hqBy) + '</table>';
    if (t.buyTotal) {
      h += '<h2>第四部分　購買資訊及發票紀錄</h2><table class="pt">' +
        row('購買品項名稱', t.buyItem) + row('購買廠商名稱／平台', t.buyVendor) + row('廠商聯絡方式', t.buyContact) +
        row('產品品牌／型號', t.buyBrand) + row('購買數量', t.buyQty + ' ' + t.buyUnit) + row('實際單價', money(t.buyPrice)) +
        row('實際購買總金額', money(t.buyTotal)) + row('購買日期', roc(t.buyDate)) +
        row('採購方式', t.buyMethod + (t.buyShop ? '：' + t.buyShop : '')) + '</table>' +
        '<table class="pt">' + row('發票類型', t.invType) + row('發票／收據號碼', t.invNo) + row('開立日期', roc(t.invDate)) +
        row('未稅金額', money(t.invPretax)) + row('營業稅額', money(t.invTax)) + row('含稅總金額', money(t.invTotal)) +
        row('買受人統一編號', t.invBuyerId) + '</table>' +
        '<table class="pt">' + row('核准金額', money(t.approvedAmount)) + row('實際購買金額', money(t.buyTotal)) +
        row('金額差異', money(Number(t.buyTotal) - Number(t.approvedAmount))) + row('差異原因', t.diffReason) + '</table>' +
        photoRow('發票／收據照片', ph.invoice, '行政組承辦人簽章', '採購承辦') +
        photoRow('驗收照片', ph.check, '請購人驗收簽名', '驗收');
    }
    h += '<div class="pfoot">本單由芊馨園請購暨採購系統產生　列印時間 ' + esc(new Date().toLocaleString('zh-TW')) + '</div></div>';
    return h;
  }

  // ===== 統計 =====
  function viewStats() {
    if (!S.st.from) { S.st.from = today().slice(0, 8) + '01'; S.st.to = today(); }
    var h = '<div class="toolbar"><input type="date" id="sFrom" value="' + S.st.from + '"> ～ <input type="date" id="sTo" value="' + S.st.to + '">' +
      '<button class="btn sm" id="sGo">查詢</button></div>';
    var d = S.sData;
    if (!d) return h + '<div class="muted small">讀取中…</div>';
    h += '<div class="tiles">' +
      '<div class="tile"><div class="tl">請購件數</div><div class="tv">' + d.valid + '</div><div class="ts">另有 ' + (d.total - d.valid) + ' 件不同意、撤回或逾期</div></div>' +
      '<div class="tile"><div class="tl">核准（預估）金額</div><div class="tv">' + money(d.est) + '</div></div>' +
      '<div class="tile"><div class="tl">實際購買金額</div><div class="tv">' + money(d.actual) + '</div></div></div>';
    function tbl(title, rows) {
      return '<div class="panel"><div class="ptitle">' + title + '</div><table class="tbl"><tr><th>項目</th><th>件數</th><th>核准／預估</th><th>實際</th></tr>' +
        (rows.length ? rows.map(function (r) {
          return '<tr><td>' + esc(r.name) + '</td><td>' + r.n + '</td><td>' + money(r.est) + '</td><td>' + (r.bought ? money(r.actual) : '－') + '</td></tr>';
        }).join('') : '<tr><td colspan="4" class="muted">沒有資料</td></tr>') + '</table></div>';
    }
    h += '<div class="panels">' + tbl('依單位', d.byUnit) + tbl('依分類', d.byCategory) + '</div>';
    return h;
  }
  function bindStats() {
    var go = function () {
      S.st.from = document.getElementById('sFrom').value; S.st.to = document.getElementById('sTo').value;
      api('stats', { from: S.st.from, to: S.st.to }, false, '統計中…').then(function (d) { S.sData = d; render(); }, function () {});
    };
    document.getElementById('sGo').onclick = go;
    if (!S.sData) go();
  }

  // ===== 帳號（主任） =====
  function viewUsers() {
    var list = (S.data.users || []).slice().sort(function (a, b) { return (a.active === b.active ? 0 : a.active ? -1 : 1) || a.unit.localeCompare(b.unit) || a.name.localeCompare(b.name); });
    return '<div class="toolbar"><button class="btn primary sm" id="uNew">＋新增帳號</button></div>' +
      '<table class="tbl users"><tr><th>姓名</th><th>單位</th><th>角色</th><th>Email</th></tr>' + list.map(function (u) {
        return '<tr data-uid="' + esc(u.id) + '" class="' + (u.active ? '' : 'off') + '"><td>' + esc(u.name) + '<div class="small muted">' + esc(u.phone) + '</div></td><td>' +
          esc(u.unit) + '</td><td>' + esc(u.role) + '</td><td class="small">' + esc(u.email) + (u.active ? '' : '<br>停用') + '</td></tr>';
      }).join('') + '</table>' +
      '<div class="muted small" style="margin-top:8px">護理組的單由護理長初審；社工、廚房由行政組長初審；行政組免初審。主管要填 Email 才收得到通知。</div>';
  }
  function bindUsers() {
    document.getElementById('uNew').onclick = function () { userForm(null); };
    all('[data-uid]', $app).forEach(function (r) {
      r.onclick = function () { userForm((S.data.users || []).filter(function (u) { return u.id === r.getAttribute('data-uid'); })[0]); };
    });
  }
  function userForm(u) {
    var c = C();
    var x = u || { name: '', phone: '', role: '一般', unit: '', email: '', active: true };
    openModal('<h2>' + (u ? '修改帳號' : '新增帳號') + '</h2>' +
      '<label>姓名</label><input type="text" id="uName" value="' + esc(x.name) + '">' +
      '<label>手機</label><input type="tel" id="uPhone" inputmode="numeric" value="' + esc(x.phone) + '">' +
      '<label>單位</label><select id="uUnit"><option value="">請選擇</option>' + c.units.map(function (v) { return '<option' + (x.unit === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select>' +
      '<label>角色</label><select id="uRole">' + c.roles.map(function (v) { return '<option' + (x.role === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select>' +
      '<label>Email<span class="opt">主管必填</span></label><input type="text" id="uEmail" inputmode="email" value="' + esc(x.email) + '">' +
      (u ? '<label class="chk" style="margin-top:12px"><input type="checkbox" id="uActive"' + (x.active ? ' checked' : '') + '>啟用</label>' : '') +
      '<div class="foot">' + (u ? '<button class="btn" id="uReset">重設驗證</button>' : '') +
      '<button class="btn" id="uCx">取消</button><button class="btn primary" id="uOk">儲存</button></div>');
    document.getElementById('uCx').onclick = closeModal;
    var rs = document.getElementById('uReset');
    if (rs) rs.onclick = function () {
      api('resetLogin', { id: u.id }, false, '處理中…').then(function (r) { after(r, '已重設，' + u.name + ' 要重新驗證'); }, function () {});
    };
    document.getElementById('uOk').onclick = function () {
      var p = { name: document.getElementById('uName').value, phone: document.getElementById('uPhone').value,
        unit: document.getElementById('uUnit').value, role: document.getElementById('uRole').value, email: document.getElementById('uEmail').value };
      if (u) { p.id = u.id; p.active = document.getElementById('uActive').checked; }
      api(u ? 'updateUser' : 'createUser', p, false, '儲存中…').then(function (r) { after(r, '已儲存'); }, function () {});
    };
  }

  // ===== 啟動 =====
  render();
  refresh();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  setInterval(function () { if (!document.hidden) refresh(); }, 120000);
})();
