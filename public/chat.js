// Chat Claude Code trên điện thoại: danh sách, nội dung, xin phép, chọn model và quyền. app.js mở trang này và cho mượn các hàm chung.
const $ = (id) => document.getElementById(id);
const STATE = { run: 'Đang chạy', wait: 'Chờ bạn trả lời', done: 'Đã xong', cut: 'Dừng giữa chừng' };
// Claude hỏi trong VS Code mà điện thoại không trả lời được: phải làm gì để lần sau được.
const FIX = {
  reopen: 'Claude đang hỏi trong VS Code. Chat này mở từ trước khi nối với điện thoại nên lần này phải trả lời ở máy. Xong việc, tải lại cửa sổ VS Code (Reload Window) rồi mở lại chat, từ đó câu hỏi sẽ hiện cả ở đây.',
  setup: 'Claude đang hỏi trong VS Code. Máy chưa bật dùng chung chat nên phải trả lời ở máy. Cách bật ở mục Chat Claude Code trong hướng dẫn.',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createChat({ api, page, el, toast, recall, remember, bare, toggleVoice, endVoice }) {
  let id = null;          // chat đang xem, null là chat mới
  let last = null;        // lần đọc gần nhất
  let ctl = null;         // đang theo dõi danh sách hoặc một chat
  let options = null;
  let rows = [];
  let mark = '';
  let states = null;
  let folder = '';
  let stopping = false;
  let beforePlan = '';    // quyền của chat đang xem trước khi bật Lập kế hoạch
  const unseen = new Set();
  const drafts = new Map();
  const choice = { mode: '', model: '', effort: '', auto: false }; // lựa chọn cho chat mới, hoặc cho tin kế tiếp của chat đang nghỉ
  let pics = [];
  let docs = [];

  const span = (className, textContent) => el('span', { className, textContent });
  const button = (textContent, className, onclick) => el('button', { type: 'button', textContent, className, onclick });

  /** Gọi máy. Lỗi có lời giải thích thì ném ra đúng lời đó. */
  async function call(path, body, { signal, timeout = 30_000 } = {}) {
    const res = await api(`/api/${path}`, { body, signal, timeout });
    const got = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(got.say ?? 'Máy Mac không nhận yêu cầu này.'), { told: true, status: res.status });
    return got;
  }
  const why = (err) => (err.told ? err.message : 'Chưa nối được tới máy Mac. Thử lại nhé.');

  // --- Danh sách ---
  const ago = (now, at) => {
    const s = Math.max(0, now - at);
    return s < 60 ? 'vừa xong' : s < 3600 ? `${Math.round(s / 60)} phút trước` : s < 86400 ? `${Math.round(s / 3600)} giờ trước` : `${Math.round(s / 86400)} ngày trước`;
  };
  const lasted = (s) => (s < 60 ? `${Math.max(1, s)} giây` : s < 3600 ? `${Math.floor(s / 60)} phút` : `${Math.floor(s / 3600)} giờ ${Math.floor((s % 3600) / 60)} phút`);

  function news(got) {
    ({ chats: rows, mark } = got);
    const before = states;
    states = new Map(rows.map((c) => [c.id, c.state]));
    for (const c of rows) {
      const old = before?.get(c.id);
      if (c.state === 'run' || (c.id === id && !$('chat').hidden)) unseen.delete(c.id);
      else if (c.open && old && old !== c.state && (old === 'run' || c.state === 'wait')) {
        unseen.add(c.id);
        if ($('claude').hidden) toast(c.state === 'wait' ? `${c.name}: đang chờ bạn trả lời` : `${c.name}: đã xong`);
      }
    }
    const n = rows.filter((c) => c.state === 'wait' || unseen.has(c.id)).length;
    $('chat-count').textContent = n;
    $('chat-count').hidden = !n;
    if (!$('chat-list').hidden) drawList(got.now);
  }

  function drawList(now) {
    $('chat-filter').hidden = rows.length < 6;
    const want = bare($('chat-filter').value.trim());
    const show = rows.filter((c) => !want || bare(`${c.name} ${c.folder}`).includes(want));
    const row = (c) => el('button', { type: 'button', className: 'chat-row', onclick: () => open(c.id) },
      el('b', { textContent: c.name }),
      el('small', { textContent: [c.folder, c.state === 'run' && c.since ? `chạy được ${lasted(now - c.since)}` : ago(now, c.at)].filter(Boolean).join(', ') }),
      ...(c.state !== 'done' || unseen.has(c.id) ? [span(`state ${c.state}`, unseen.has(c.id) && c.state === 'done' ? 'Vừa xong' : STATE[c.state])] : []),
      ...(c.state === 'run' && c.doing ? [el('p', { textContent: c.doing })] : c.say ? [el('p', { textContent: c.say })] : []));
    const part = (title, list) => (list.length ? [el('h2', { textContent: title }), ...list.map(row)] : []);
    $('chat-rows').replaceChildren(...part('Đang mở', show.filter((c) => c.open)), ...part('Gần đây', show.filter((c) => !c.open)),
      ...(show.length ? [] : [el('p', { className: 'hint', textContent: want ? 'Không có chat nào khớp.' : 'Chưa có chat nào. Bấm Chat mới để giao việc cho Claude.' })]));
  }

  // --- Mức dùng trong 5 giờ và trong tuần. Hiện ở đầu danh sách chat và ở ngăn thông tin máy ---
  let use = { state: 'asking' };
  let useAt = -Infinity;
  function resets(at) {
    const d = new Date(at * 1000);
    const time = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    return d - Date.now() < 86_400_000 ? `Đặt lại lúc ${time}` : `Đặt lại ${time} ${d.toLocaleDateString('vi-VN', { weekday: 'long' })}`;
  }
  function useBox(name, w) {
    const bar = el('i');
    bar.style.width = `${w?.used ?? 0}%`;
    return el('div', {}, el('small', { textContent: `Đã dùng trong ${name}` }), el('b', { textContent: w ? `${w.used}%` : '–' }), el('span', { className: w?.used >= 85 ? 'meter tired' : 'meter' }, bar),
      el('small', { textContent: w ? (w.reset ? resets(w.reset) : 'Chưa bắt đầu tính') : use.state === 'asking' ? 'Đang hỏi Claude' : 'Chưa hỏi được Claude' }));
  }
  function drawUse() {
    $('claude-use').hidden = $('chat-use').hidden = use.state === 'none';
    const all = [['5 giờ', use.five], ['tuần', use.week]].filter(([, w]) => w || use.state !== 'ok');
    for (const box of document.querySelectorAll('.usage')) box.replaceChildren(...all.map(([name, w]) => useBox(name, w)));
  }
  /** Gọi bao nhiêu lần cũng được, 30 giây mới hỏi máy một lần. Tài khoản không có giới hạn này thì thôi hỏi. */
  async function usage() {
    if (use.state === 'none' || performance.now() - useAt < 30_000) return;
    useAt = performance.now();
    drawUse();
    try { use = await call('chat/usage'); } catch { use = { state: 'lost' }; }
    drawUse();
  }

  async function list() {
    leave();
    const mine = ctl = new AbortController();
    $('chat').hidden = true;
    $('chat-list').hidden = false;
    drawList(Date.now() / 1000);
    for (let first = true; ctl === mine; first = false) {
      usage();
      try { news(await call(`chats?mark=${mark}${first ? '' : '&wait=1'}`, null, { signal: mine.signal })); $('chat-note').textContent = ''; }
      catch (err) { if (mine.signal.aborted) return; $('chat-note').textContent = why(err); await sleep(2000); }
      while (document.hidden && ctl === mine) await sleep(400);
    }
  }

  function leave() {
    endVoice(); // chữ đang đọc không được rơi sang chat khác
    if (!$('chat').hidden) drafts.set(id, $('chat-text').value);
    ctl?.abort();
    ctl = null;
  }

  // --- Một chat ---
  async function open(which) {
    leave();
    id = which;
    last = null;
    options = null;
    pics = [];
    docs = [];
    stopping = false;
    beforePlan = '';
    Object.assign(choice, { mode: '', model: '', effort: '', auto: false });
    unseen.delete(id);
    $('chat-list').hidden = true;
    $('chat').hidden = false;
    $('chat-log').replaceChildren(el('div', { id: 'chat-items' }), el('div', { id: 'chat-live' }));
    $('chat-ask').replaceChildren();
    delete $('chat-ask').dataset.key; // mở lại đúng chat đang chờ thì phải vẽ lại câu hỏi
    $('chat-text').value = drafts.get(id) ?? '';
    $('chat-name').textContent = id ? rows.find((c) => c.id === id)?.name ?? '' : 'Chat mới';
    $('chat-state').textContent = id ? 'Đang đọc' : '';
    $('chat-code').hidden = !id;
    $('chat-folder-row').hidden = Boolean(id);
    drawTray();
    grow();
    const mine = ctl = new AbortController();
    call(`chat/options?id=${id ?? ''}`, null, { signal: mine.signal }).then((o) => {
      if (ctl !== mine) return;
      options = o;
      if (!id) {
        for (const k in o.first) choice[k] ||= o.first[k]; // chọn sẵn, trừ thứ người dùng đã kịp chọn
        folder = o.folders.some((f) => f.path === recall('chat-folder')) ? recall('chat-folder') : o.folders[0]?.path ?? '';
        $('chat-folder').replaceChildren(...o.folders.map((f) => el('option', { value: f.path, textContent: f.name })));
        $('chat-folder').value = folder;
        if (!o.folders.length) say('Máy chưa có chat Claude Code nào nên chưa biết thư mục. Mở Claude Code trên máy một lần trước nhé.');
      }
      drawHow();
    }).catch((err) => { if (ctl === mine) say(why(err)); });
    drawHow();
    if (!id) return;
    let have = 0;
    let seen = '';
    let steps = null;
    while (ctl === mine) {
      try {
        const c = await call(`chat?id=${id}&have=${have}&mark=${seen}`, null, { signal: mine.signal });
        if (ctl !== mine) return;
        const log = $('chat-log');
        const stick = !last || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        if (c.from < have || !last) { $('chat-items').replaceChildren(...(c.cut ? [el('p', { className: 'note', textContent: 'Chat dài nên chỉ hiện phần gần đây.' })] : [])); steps = null; }
        for (const i of c.items) {
          if (i.k === 'do') { if (!steps) $('chat-items').append(steps = stepBox()); steps.add(i); } else { steps = null; $('chat-items').append(bubble(i)); }
        }
        have = c.size;
        seen = c.mark;
        last = c;
        drawLive();
        drawAsks();
        drawHead();
        if (stick) log.scrollTop = log.scrollHeight;
        else if (c.items.length) $('chat-down').dataset.new = '1';
        drawJump();
      } catch (err) {
        if (mine.signal.aborted) return;
        $('chat-state').textContent = why(err);
        await sleep(2000);
      }
      while (document.hidden && ctl === mine) await sleep(400);
    }
  }

  const running = () => last && last.state !== 'done' && last.state !== 'cut' && last.where === 'phone';

  function drawHead() {
    if (!last) return drawGo();
    $('chat-name').textContent = last.name;
    $('chat-state').textContent = [last.state === 'run' ? last.doing || 'Đang chạy' : last.state === 'done' ? last.folder : STATE[last.state],
      last.state === 'run' && last.since && lasted(Math.max(1, last.now - last.since)), last.live?.tasks.length && `${last.live.tasks.length} việc chạy nền`].filter(Boolean).join(', ');
    const when = new Date(last.auto.at * 1000).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const held = last.auto.at ? `Bị gián đoạn. Máy sẽ tự chạy tiếp lúc ${when}.` : last.auto.why === 'gave' ? 'Đã thử chạy tiếp nhiều lần mà chưa được. Nhắn để làm tiếp.'
      : last.shared ? 'Dùng chung với VS Code' : last.where === 'code' ? 'Đang mở trong VS Code' : last.where === 'other' ? 'Đang mở trong cửa sổ lệnh trên máy, ở đây chỉ đọc được.' : '';
    $('chat-held').textContent = held;
    $('chat-held').hidden = !held;
    if (last.state !== 'run') stopping = false;
    drawHow();
    return drawGo();
  }

  /** Đang chạy mà ô nhắn trống thì nút Gửi thành nút Dừng. */
  function drawGo() {
    const stop = running() && !$('chat-text').value.trim() && !pics.length && !docs.length;
    $('chat-go').textContent = stop ? (stopping ? 'Đang dừng' : 'Dừng') : 'Gửi';
    $('chat-go').dataset.stop = stop ? '1' : '';
    return stop;
  }

  function drawLive() {
    const l = last.live;
    $('chat-live').replaceChildren(...(l ? [...l.mine.map((t) => { const b = mineBox(t); b.classList.add('sending'); return b; }),
      ...l.texts.map((t) => el('div', { className: 'ai' }, ...rich(t))), ...(l.notice ? [el('p', { className: 'note warn', textContent: l.notice })] : [])] : []));
  }

  // --- Claude hỏi ---
  function drawAsks() {
    const asks = last.live?.asks ?? [];
    const key = [...asks.map((a) => a.id), last.fix].join();
    if ($('chat-ask').dataset.key === key) return;
    $('chat-ask').dataset.key = key;
    $('chat-ask').replaceChildren(...asks.slice(0, 1).map((a) => (a.kind === 'ask' ? questions(a) : permission(a))),
      ...(asks.length > 1 ? [el('p', { className: 'hint', textContent: `Còn ${asks.length - 1} việc nữa chờ bạn.` })] : []),
      ...(FIX[last.fix] ? [el('p', { className: 'ask', textContent: FIX[last.fix] })] : []));
  }
  async function answer(a, act, more = {}) {
    for (const b of $('chat-ask').querySelectorAll('button')) b.disabled = true;
    try { await call('chat/answer', { id, ask: a.id, do: act, ...more }); return true; } catch (err) {
      toast(why(err));
      for (const b of $('chat-ask').querySelectorAll('button')) b.disabled = false;
      return false;
    }
  }
  /** Cùng các phần và cùng thứ tự với khung xin phép của VS Code. */
  function permission(a) {
    const plan = a.kind === 'plan';
    const picks = [[plan ? 'Duyệt' : 'Có', 'allow'], ...(a.always ? [[a.always, 'always']] : []), [plan ? 'Chưa duyệt' : 'Không', 'deny']];
    const own = el('input', { placeholder: 'Bảo Claude làm khác', maxLength: 4000, enterKeyHint: 'send' });
    own.setAttribute('aria-label', 'Bảo Claude làm khác');
    const tell = el('form', { className: 'pick', onsubmit: (e) => { e.preventDefault(); const text = own.value.trim(); if (text) answer(a, 'deny', { text }); else own.focus(); } },
      span('num', picks.length + 1), own, el('button', { textContent: 'Gửi' }));
    return el('div', { className: 'ask' }, el('b', { textContent: plan ? a.name : a.title }), plan ? el('div', { className: 'ai scroll' }, ...rich(a.detail)) : code(a.detail),
      ...(a.say ? [el('p', { className: 'hint', textContent: a.say })] : []),
      ...(a.why ? [el('div', { className: 'why' }, ...(a.why.hook ? [el('b', { textContent: 'Hook báo:' })] : []), el('p', { textContent: a.why.text }))] : []),
      el('div', { className: 'picks' }, ...picks.map(([text, act], i) => el('button', { type: 'button', className: `pick${i ? '' : ' go'}`, onclick: () => answer(a, act) }, span('num', i + 1), span('', text))), tell));
  }
  function questions(a) {
    const picked = new Map();
    const send = button('Trả lời', 'go', () => answer(a, 'allow', { answers: Object.fromEntries([...picked].map(([q, set]) => [q, [...set].join(', ')])) }));
    send.disabled = true;
    const box = el('div', { className: 'ask' });
    for (const q of a.questions) {
      const set = new Set();
      const own = el('input', { placeholder: 'Câu trả lời khác', maxLength: 1000 });
      const all = q.options.map((o) => {
        const b = el('button', { type: 'button', className: 'option' }, el('b', { textContent: o.label }), ...(o.description ? [el('small', { textContent: o.description })] : []));
        b.setAttribute('aria-pressed', 'false');
        b.onclick = () => { const on = !set.has(o.label); if (!q.multiSelect) { set.clear(); own.value = ''; } if (on) set.add(o.label); else set.delete(o.label); draw(); };
        return [o.label, b];
      });
      const draw = () => {
        for (const [label, b] of all) b.setAttribute('aria-pressed', set.has(label));
        if (set.size) picked.set(q.question, set); else picked.delete(q.question);
        send.disabled = picked.size < a.questions.length;
      };
      own.oninput = () => { for (const s of [...set]) if (!q.multiSelect || !q.options.some((o) => o.label === s)) set.delete(s); if (own.value.trim()) set.add(own.value.trim()); draw(); };
      box.append(el('b', { textContent: q.question }), ...all.map(([, b]) => b), own);
    }
    box.append(el('div', { className: 'actions' }, send, button('Bỏ qua', '', () => answer(a, 'deny'))));
    return box;
  }

  // --- Vẽ nội dung. Chỉ dùng textContent nên nội dung chat không thể chèn mã vào trang ---
  function code(text) {
    return el('pre', {}, ...text.split('\n').map((l) => span(l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'cut' : '', `${l}\n`)));
  }
  function codeBox(text) {
    const b = button('Chép', 'copy', async () => {
      try { await navigator.clipboard.writeText(text); b.textContent = 'Đã chép'; } catch { b.textContent = 'Chưa chép được'; }
      setTimeout(() => { b.textContent = 'Chép'; }, 1500);
    });
    return el('div', { className: 'code' }, el('pre', { textContent: text }), b);
  }
  /** Nhóm việc Claude làm liền nhau: hiện 3 việc mới nhất, chạm vào một việc để xem đã chạy gì và ra sao. */
  function stepBox() {
    const more = button('', 'more', () => { box.classList.toggle('all'); label(); });
    const box = el('div', { className: 'steps' }, more);
    const label = () => { const n = box.querySelectorAll('.do').length - 3; more.hidden = n < 1; more.textContent = box.classList.contains('all') ? 'Thu gọn' : `Xem ${n} việc trước đó`; };
    box.add = (i) => {
      const chat = id;
      const b = button(i.t, '', async () => {
        if (b.getAttribute('aria-expanded') === 'true') { b.setAttribute('aria-expanded', 'false'); b.nextSibling?.remove(); return; }
        b.setAttribute('aria-expanded', 'true');
        try {
          const got = await call(`chat/step?id=${chat}&step=${encodeURIComponent(i.id)}`);
          if (b.getAttribute('aria-expanded') !== 'true') return;
          b.nextSibling?.remove();
          b.after(el('div', {}, ...(got.in ? [code(got.in)] : []), el('small', { textContent: got.out ? (got.bad ? 'Báo lỗi' : 'Kết quả') : 'Chưa có kết quả' }), ...(got.out ? [el('pre', { textContent: got.out })] : [])));
        } catch (err) { b.setAttribute('aria-expanded', 'false'); toast(why(err)); }
      });
      b.setAttribute('aria-expanded', 'false');
      box.append(el('div', { className: 'do' }, b));
      label();
    };
    return box;
  }
  /** Tệp gửi kèm nằm ở cuối tin dưới dạng đường dẫn: chỉ hiện tên cho dễ đọc. */
  function mineBox(text) {
    const lines = text.split('\n');
    const names = [];
    for (let m; (m = /^@"?.*[/\\]tep-gui-claude[/\\]([^"/\\]+)"?$/.exec(lines.at(-1) ?? '')); lines.pop()) names.unshift(m[1]);
    const said = lines.join('\n').trim();
    return el('div', { className: 'me' }, ...(said ? [span('', said)] : []), ...names.map((n) => span('doc', n)));
  }
  function bubble(i) {
    if (i.k === 'note') return el('p', { className: 'note', textContent: i.t });
    if (i.k === 'me') return mineBox(i.t);
    if (i.k === 'ask') return el('div', { className: 'ai' }, el('b', { textContent: i.t }), el('ul', {}, ...i.options.map((o) => el('li', { textContent: o }))));
    return el('div', { className: 'ai' }, ...rich(i.t));
  }
  function inline(node, text) {
    for (const p of text.split(/(`[^`\n]+`|\*\*[^\n]+?\*\*|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s)<>]+)/)) {
      if (!p) continue;
      const link = /^\[(.+)\]\((.+)\)$/.exec(p) ?? (/^https?:/.test(p) ? [p, p, p] : null);
      if (/^`.+`$/.test(p)) node.append(el('code', { textContent: p.slice(1, -1) }));
      else if (/^\*\*.+\*\*$/.test(p)) node.append(inline(el('b'), p.slice(2, -2)));
      else if (link && /^https?:/.test(link[2])) node.append(el('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer', textContent: link[1] }));
      else node.append(link ? link[1] : p);
    }
    return node;
  }
  function rich(text) {
    const out = [];
    const lines = text.split('\n');
    let para = [];
    const flush = () => { if (para.length) out.push(inline(el('p'), para.join('\n'))); para = []; };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const item = /^(\s*)(?:[-*]|(\d+)\.)\s+(.*)/.exec(l);
      if (/^\s*```/.test(l)) {
        flush();
        const body = [];
        while (++i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i]);
        out.push(codeBox(body.join('\n')));
      } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push(el('hr')); }
      else if (/^#{1,6} /.test(l)) { flush(); out.push(inline(el('h3'), l.replace(/^#+ /, ''))); }
      else if (/^\s*\|.*\|\s*$/.test(l)) {
        flush();
        const t = el('table');
        for (let head = true; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) {
          if (!/^[\s|:-]+$/.test(lines[i])) t.append(el('tr', {}, ...lines[i].trim().slice(1, -1).split('|').map((c) => inline(el(head ? 'th' : 'td'), c.trim()))));
          head = false;
        }
        i--;
        out.push(el('div', { className: 'wide' }, t));
      } else if (item) {
        flush();
        const tag = item[2] ? 'ol' : 'ul';
        if (out.at(-1)?.tagName !== tag.toUpperCase()) out.push(el(tag));
        const li = inline(el('li', { className: item[1].length > 1 ? 'in' : '' }), item[3]);
        if (item[2]) li.value = Number(item[2]);
        out.at(-1).append(li);
      } else if (!l.trim()) flush();
      else para.push(l);
    }
    flush();
    return out;
  }

  // --- Ô nhắn ---
  const say = (text) => { $('chat-say').textContent = text; $('chat-say').hidden = !text; };
  function grow() { const t = $('chat-text'); t.style.height = 'auto'; t.style.height = `${Math.min(160, t.scrollHeight + 2)}px`; }
  function drawJump() {
    const log = $('chat-log');
    const far = log.scrollHeight - log.scrollTop - log.clientHeight > 300;
    $('chat-down').hidden = !far;
    if (!far) delete $('chat-down').dataset.new;
    $('chat-down').textContent = $('chat-down').dataset.new ? 'Có tin mới' : 'Về cuối';
  }
  function drawTray() {
    const chip = (name, drop) => el('span', { className: 'chip' }, span('', name), Object.assign(button('×', '', drop), { ariaLabel: `Bỏ ${name}` }));
    $('chat-tray').replaceChildren(...pics.map((p, i) => chip(`Ảnh ${i + 1}`, () => { pics = pics.filter((x) => x !== p); drawTray(); })),
      ...docs.map((d) => chip(d.saved ? d.name : `${d.name}: ${d.error ?? 'đang gửi'}`, () => { docs = docs.filter((x) => x !== d); drawTray(); })));
    $('chat-tray').hidden = !pics.length && !docs.length;
    drawGo();
  }
  /** Thu ảnh lại cho nhẹ: Claude cũng tự thu ảnh lớn hơn cỡ này. */
  async function shrink(file) {
    const p = await createImageBitmap(file);
    const k = Math.min(1, 1568 / Math.max(p.width, p.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(p.width * k), height: Math.round(p.height * k) });
    c.getContext('2d').drawImage(p, 0, 0, c.width, c.height);
    p.close();
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }
  async function addPics(files) {
    for (const f of files) {
      if (pics.length >= 4) { toast('Mỗi lần gửi tối đa 4 ảnh.'); break; }
      try { pics.push({ data: await shrink(f) }); } catch { toast(`Không đọc được ${f.name}.`); }
    }
    drawTray();
  }
  async function addDocs(files) {
    for (const f of files) {
      if (docs.length >= 10) { toast('Mỗi lần gửi tối đa 10 tệp.'); break; }
      const d = { name: f.name };
      docs.push(d);
      drawTray();
      try {
        if (f.size > 25 * 1024 * 1024) throw Object.assign(new Error('quá 25 MB'), { told: true });
        const res = await fetch(`/api/chat/file?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: page, body: f });
        const got = await res.json();
        if (!res.ok) throw Object.assign(new Error(got.say ?? 'chưa gửi được'), { told: true });
        d.saved = got.name;
      } catch (err) { d.error = err.told ? err.message : 'chưa gửi được'; }
      drawTray();
    }
  }

  let sending = false;
  async function send(take = false) {
    const text = $('chat-text').value.trim();
    if (sending) return;
    if (!text && !pics.length && !docs.length) { $('chat-text').focus(); return; }
    if (docs.some((d) => !d.saved)) { toast(docs.some((d) => d.error) ? 'Có tệp chưa gửi được. Bỏ ra rồi chọn lại.' : 'Chờ tệp gửi xong đã.'); return; }
    // Claude đang xin phép mà người dùng nhắn thì đó là lời dặn làm khác.
    const asking = last?.live?.asks.find((a) => a.kind !== 'ask');
    const chat = id;
    sending = true;
    $('chat-go').disabled = true;
    say('');
    try {
      if (asking && text && !pics.length && !docs.length) { if (!await answer(asking, 'deny', { text })) return; }
      else {
        const body = { text, pictures: pics.map((p) => p.data), files: docs.map((d) => d.saved), ...choice };
        if (!chat) {
          if (!folder) { say('Chọn thư mục trước nhé.'); return; }
          say('Đang mở chat mới trên máy…');
          const got = await call('chat/new', { ...body, folder }, { timeout: 90_000 }); // VS Code chưa mở thì phải chờ nó lên
          say('');
          if (got.note) toast(got.note);
          remember('chat-folder', folder);
          drafts.delete(null);
          if (id === null && !$('chat').hidden) { $('chat-text').value = ''; pics = []; docs = []; open(got.id); }
          return;
        }
        const { need } = await call('chat/say', { ...body, id: chat, take });
        if (need === 'busy') { say('Chat này đang chạy dở trong VS Code. Chờ xong rồi nhắn, hoặc bật phần dùng chung với VS Code.'); return; }
        if (need === 'take') {
          $('chat-ask').dataset.key = 'take';
          $('chat-ask').replaceChildren(el('div', { className: 'ask' }, el('b', { textContent: 'Chuyển chat này sang điện thoại?' }),
            el('p', { textContent: 'Chat đang mở trong VS Code. Chuyển rồi, Claude ở tab đó sẽ nghỉ. Nội dung không mất: khi xong, bấm VS Code ở trên để làm tiếp ở máy.' }),
            el('div', { className: 'actions' }, button('Chuyển và gửi', 'go', () => { $('chat-ask').replaceChildren(); $('chat-ask').dataset.key = ''; send(true); }), button('Thôi', '', () => { $('chat-ask').replaceChildren(); $('chat-ask').dataset.key = ''; }))));
          return;
        }
      }
      if (id !== chat) { drafts.delete(chat); return; }
      $('chat-text').value = '';
      drafts.delete(chat);
      pics = [];
      docs = [];
      drawTray();
      grow();
      $('chat-log').scrollTop = $('chat-log').scrollHeight;
    } catch (err) { say(why(err)); } finally { sending = false; $('chat-go').disabled = false; drawGo(); }
  }

  async function stop() {
    if (stopping) return;
    stopping = true;
    drawGo();
    try { await call('chat/halt', { id }); } catch (err) { stopping = false; toast(why(err)); drawGo(); }
  }

  // --- Model, mức suy nghĩ, quyền ---
  /** Lựa chọn đang có tác dụng: vừa chọn, rồi tới của chat đang chạy, rồi tới lần chạy trước. */
  const now = () => {
    const first = last && !last.where ? options?.first : null; // không nơi nào giữ chat: nhắn tiếp thì máy mở lại với model và mức nghĩ mặc định
    return { mode: choice.mode || last?.mode || 'default', model: choice.model || last?.picked.model || first?.model || '',
      effort: choice.effort || last?.picked.effort || first?.effort || '', auto: last ? last.auto.on : choice.auto };
  };
  const modelName = () => {
    const n = now();
    const ran = last?.ran.model ?? '';
    return options?.models.find((m) => m.value === n.model && n.model !== 'default')?.name || ran.replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2') || 'Model mặc định';
  };
  function drawHow() {
    const n = now();
    $('chat-how').replaceChildren(el('b', { textContent: modelName() }), el('small', { textContent: options?.modes.find((m) => m.value === n.mode)?.name ?? '' }));
    if ($('chat-set').open) drawSet();
  }
  function drawSet() {
    if (!options) return;
    const n = now();
    const group = (title, list, kind, current) => (list.length ? [el('h2', { textContent: title }), el('div', { className: 'options' }, ...list.map((o) => {
      const b = el('button', { type: 'button', className: 'option', disabled: Boolean(o.off), onclick: () => pick(kind, o.value) }, el('b', { textContent: o.name }), ...(o.say ? [el('small', { textContent: o.say })] : []));
      b.setAttribute('aria-pressed', o.value === current);
      return b;
    }))] : []);
    const m = options.models.find((x) => x.value === (n.model || 'default'));
    const auto = el('button', { type: 'button', className: 'row', onclick: () => pick('auto', !n.auto) }, el('span', {}, 'Tự chạy tiếp khi bị gián đoạn', el('small', { textContent: 'Rớt mạng, hết lượt hoặc máy tắt giữa chừng thì tự nhắn Claude làm tiếp.' })), el('span', { className: 'knob' }));
    auto.setAttribute('role', 'switch');
    auto.setAttribute('aria-checked', n.auto);
    $('chat-choices').replaceChildren(...group('Model', options.models.filter((x) => !x.old || x.value === n.model), 'model', n.model || 'default'),
      ...group('Claude nghĩ kỹ tới đâu', [{ value: 'default', name: 'Mặc định' }, ...options.efforts.filter((e) => !m || m.levels.includes(e.value))], 'effort', n.effort || 'default'),
      ...group('Quyền của Claude', options.modes, 'mode', n.mode), auto);
    if (options.modes.some((x) => x.off)) $('chat-choices').append(el('p', { className: 'hint', textContent: 'Toàn quyền chỉ bật được khi bạn đã cho phép trong cài đặt Claude Code của VS Code.' }));
  }
  async function pick(kind, value) {
    if (id && (running() || last?.where === 'phone' || kind === 'auto')) {
      try { Object.assign(last, await call('chat/set', { id, [kind]: value })); } catch (err) { toast(why(err)); }
    } else choice[kind] = value;
    drawHow();
  }

  // --- Tìm tệp dự án, lệnh ---
  let turn = 0;
  function find(kind) {
    $('chat-add').close();
    $('chat-find').dataset.kind = kind;
    $('chat-find-title').textContent = kind === 'file' ? 'Tệp trong dự án' : 'Lệnh và skill';
    $('chat-q').value = '';
    $('chat-found').replaceChildren();
    $('chat-find').showModal();
    drawFind();
  }
  async function drawFind() {
    const mine = ++turn;
    const q = $('chat-q').value.trim();
    let found = [];
    if ($('chat-find').dataset.kind === 'cmd') found = (options?.commands ?? []).filter((c) => bare(`${c.name} ${c.say}`).includes(bare(q))).slice(0, 80).map((c) => [`/${c.name}`, c.say, `/${c.name} `]);
    else {
      await sleep(200);
      if (mine !== turn) return;
      try { found = (await call(`chat/find?id=${id ?? ''}&folder=${encodeURIComponent(folder)}&q=${encodeURIComponent(q)}`)).files.map((f) => [f.path, '', `${f.put} `]); } catch (err) { toast(why(err)); }
      if (mine !== turn) return;
    }
    $('chat-found').replaceChildren(...found.map(([name, more, put]) => el('button', { type: 'button', className: 'option', onclick: () => {
      const t = $('chat-text');
      t.value = put.startsWith('/') ? put + t.value : `${t.value}${t.value && !/\s$/.test(t.value) ? ' ' : ''}${put}`;
      $('chat-find').close();
      grow();
      drawGo();
      t.focus();
    } }, el('b', { textContent: name }), ...(more ? [el('small', { textContent: more })] : []))), ...(found.length ? [] : [el('p', { className: 'hint', textContent: 'Không tìm thấy.' })]));
  }

  // --- Nối các nút ---
  $('chat-filter').oninput = () => drawList(Date.now() / 1000);
  $('chat-new').onclick = () => open(null);
  $('chat-back').onclick = () => list();
  $('chat-close').onclick = () => show(false);
  $('chat-folder').onchange = () => { folder = $('chat-folder').value; };
  $('chat-text').oninput = () => { grow(); drawGo(); };
  $('chat-form').onsubmit = (e) => { e.preventDefault(); endVoice(); if ($('chat-go').dataset.stop) stop(); else send(); };
  $('chat-mic').onclick = () => toggleVoice($('chat-text'), $('chat-mic'), $('chat-mic-hint'));
  $('chat-log').addEventListener('scroll', drawJump, { passive: true });
  $('chat-down').onclick = () => { $('chat-log').scrollTop = $('chat-log').scrollHeight; };
  $('chat-how').onclick = () => { drawSet(); $('chat-set').showModal(); };
  $('chat-plus').onclick = () => { $('chat-plan').setAttribute('aria-checked', now().mode === 'plan'); $('chat-add').showModal(); };
  $('chat-plan').onclick = () => { // tắt Lập kế hoạch thì về đúng quyền trước đó
    const { mode } = now();
    if (mode !== 'plan') beforePlan = mode;
    pick('mode', mode === 'plan' ? beforePlan || (id ? 'default' : options?.first.mode ?? 'default') : 'plan');
    $('chat-add').close();
  };
  for (const [name, input] of [['pic', 'chat-pics'], ['cam', 'chat-cam'], ['doc', 'chat-docs']]) {
    $(`chat-add-${name}`).onclick = () => { $('chat-add').close(); $(input).click(); };
    $(input).onchange = () => { const files = [...$(input).files]; $(input).value = ''; if (name === 'doc') addDocs(files); else addPics(files); };
  }
  $('chat-add-file').onclick = () => find('file');
  $('chat-add-cmd').onclick = () => find('cmd');
  $('chat-q').oninput = drawFind;
  for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
  $('chat-code').onclick = async () => {
    $('chat-code').disabled = true;
    try { await call('chat/open', { id }, { timeout: 60_000 }); toast('Đã mở chat này trong VS Code trên máy Mac.'); } catch (err) { toast(why(err)); }
    $('chat-code').disabled = false;
  };

  /** which: mở thẳng chat này, không qua danh sách. */
  function show(on, which) {
    $('claude').hidden = !on;
    document.body.classList.toggle('chatting', on);
    if (!on) leave(); else if (which) open(which); else list();
  }
  /** Đang xem màn hình thì thỉnh thoảng hỏi xem có chat nào vừa xong. */
  async function peek() { if ($('claude').hidden) try { news(await call(`chats?mark=${mark}`)); } catch { /* khung hình đã báo mất kết nối */ } }
  return { show, peek, usage };
}
