// ZAGoldFlow live gold ticker.
//
// Same sources and the same arithmetic as the app (lib/src/features/gold_prices):
//   1. Reverb public channel `gold-prices`, event `gold-price.updated` — server
//      quotes, already margined. A tick is the board for 90 s.
//   2. Public board every 60 s while the socket is quiet:
//        21k spot = (gold ounce / 35.55) × USD, rounded up to 5
//        18k = raw 21k × 6/7, 24k = raw 21k × 24/21, same rounding
//        buy = spot − 20, sell = spot + 30 (gold); silver 999 −1 / +2
//      Other karats (22, 14) = 24k quote × karat / 24, like karatByValue().
//   Gold pound = 8 g of 21k.
// Keep these constants in step with gold_prices_repository.dart.
(() => {
  const root = document.documentElement;
  const el = document.getElementById('ticker');
  if (!el) return;

  const CFG = {
    boardBase: 'https://sewaradmin.cloud/api',
    socket: 'wss://erb.sewaradmin.cloud/app/3a58f98620fa03ed81c5?protocol=7&client=zgf-web&version=1.0.0&flash=false',
    channel: 'gold-prices',
    event: 'gold-price.updated',
    pollMs: 60_000,
    socketFreshMs: 90_000,
    staleMs: 150_000,
    timeoutMs: 15_000,
    cacheKey: 'zgf-gold-v1',
    speed: 42, // px per second
  };
  const M = { goldBuy: 20, goldSell: 30, silverBuy: 1, silverSell: 2 };

  const T = {
    ar: {
      region: 'أسعار الذهب الآن', live: 'مباشر', stale: 'متأخر', loading: 'جاري التحميل…',
      error: 'الأسعار مش متاحة دلوقتي، هنحاول تاني', updated: 'تحديث',
      buy: 'اشتري', sell: 'بيع', egp: 'ج.م', usdUnit: '$',
      k24: 'عيار ٢٤', k22: 'عيار ٢٢', k21: 'عيار ٢١', k18: 'عيار ١٨', k14: 'عيار ١٤',
      pound: 'الجنيه الذهب', ounce: 'أونصة الذهب', usd: 'دولار الصاغة', silver: 'فضة ٩٩٩ / جرام',
      pause: 'إيقاف حركة الشريط', play: 'تشغيل حركة الشريط',
      note: 'أسعار استرشادية للجرام بالجنيه، وممكن تختلف عن سعر المحل',
    },
    en: {
      region: 'Live gold prices', live: 'LIVE', stale: 'DELAYED', loading: 'Loading…',
      error: 'Prices are unavailable right now — retrying', updated: 'Updated',
      buy: 'Buy', sell: 'Sell', egp: 'EGP', usdUnit: '$',
      k24: '24K', k22: '22K', k21: '21K', k18: '18K', k14: '14K',
      pound: 'Gold pound', ounce: 'Gold ounce', usd: 'USD (gold market)', silver: 'Silver 999 / g',
      pause: 'Pause the ticker', play: 'Play the ticker',
      note: 'Indicative per-gram prices in EGP; your shop’s price may differ',
    },
  };

  // Ticker rows: id, label key, kind. `pair` shows buy + sell, `one` a single value.
  const ROWS = [
    ['g24', 'k24', 'pair'], ['g22', 'k22', 'pair'], ['g21', 'k21', 'pair'],
    ['g18', 'k18', 'pair'], ['g14', 'k14', 'pair'], ['pound', 'pound', 'pair'],
    ['ounce', 'ounce', 'one'], ['usd', 'usd', 'one'], ['silver', 'silver', 'pair'],
  ];

  // ---------- pricing (port of the Dart repository) ----------
  const num = (v) => { const n = typeof v === 'string' ? parseFloat(v) : v; return Number.isFinite(n) ? n : null; };
  const ceil5 = (v) => (v <= 0 ? 0 : Math.ceil(v / 5) * 5);
  const shift = (p, d) => { if (p <= 0) return 0; const n = p + d; return n < 0 ? 0 : n; };
  const quoted = (price, buyM, sellM) => ({ price, buy: shift(price, -buyM), sell: shift(price, sellM), dir: 'flat', delta: null });

  function fromBoard(global, sagha) {
    const g = global?.data ?? global, s = sagha?.data ?? sagha;
    const ounce = num(g?.gold_ounce_usd), usd = num(s?.sagha_usd_price);
    if (!ounce || ounce <= 0 || !usd || usd <= 0) throw new Error('board: missing ounce or dollar');
    const raw21 = (ounce / 35.55) * usd;
    const silverOz = num(g?.silver_ounce_usd);
    return {
      ounce, usd, silverOz: silverOz > 0 ? silverOz : null,
      g24: quoted(ceil5(raw21 * 24 / 21), M.goldBuy, M.goldSell),
      g21: quoted(ceil5(raw21), M.goldBuy, M.goldSell),
      g18: quoted(ceil5(raw21 * 6 / 7), M.goldBuy, M.goldSell),
      silver: silverOz > 0 ? quoted(Math.ceil((silverOz / 31.55) * usd), M.silverBuy, M.silverSell) : null,
    };
  }

  function wireQuote(q) {
    const price = num(q?.price_egp), buy = num(q?.buy_price_egp), sell = num(q?.sell_price_egp);
    if (price == null || buy == null || sell == null) return null;
    const dir = q.direction === 'up' || q.direction === 'down' ? q.direction : 'flat';
    return { price, buy, sell, dir, delta: num(q.delta_egp) };
  }
  // Same lookup order as GoldPrice._entityOf.
  function entityOf(j) {
    if (!j || typeof j !== 'object') return null;
    const has = (o) => o && typeof o === 'object' && wireQuote(o.gold_21);
    if (has(j)) return j;
    if (has(j.gold_price)) return j.gold_price;
    if (has(j.data)) return j.data;
    if (has(j.data?.gold_price)) return j.data.gold_price;
    return null;
  }
  function fromTick(payload) {
    const e = entityOf(payload);
    if (!e) return null;
    const g24 = wireQuote(e.gold_24), g21 = wireQuote(e.gold_21), g18 = wireQuote(e.gold_18);
    if (!g24 || !g21 || !g18) return null;
    return {
      ounce: num(e.ounce_usd) || null, usd: num(e.usd_to_egp_rate) || null,
      silverOz: num(e.silver_ounce_usd) || null, g24, g21, g18, silver: wireQuote(e.silver_999),
    };
  }

  // The arrow shows the last move and stays until the price moves again,
  // so an unchanged poll does not wipe it.
  const directed = (next, prev) => {
    if (!next || !prev || next.dir !== 'flat') return next;
    if (prev.price === next.price) return { ...next, dir: prev.dir, delta: prev.delta };
    const delta = next.price - prev.price;
    return { ...next, delta, dir: delta > 0 ? 'up' : 'down' };
  };
  const scalar = (value, prev) => {
    if (value == null) return null;
    if (!prev || prev.value == null) return { value, dir: 'flat', delta: null };
    if (prev.value === value) return { value, dir: prev.dir, delta: prev.delta };
    return { value, dir: value > prev.value ? 'up' : 'down', delta: value - prev.value };
  };
  const scaled = (q, f) => q && { price: q.price * f, buy: q.buy * f, sell: q.sell * f, dir: q.dir, delta: q.delta == null ? null : q.delta * f };

  // Board → rows the ticker paints. `prev` is the last board on screen.
  // Arrows compare like with like: the socket quotes and the public board can
  // differ by rounding and margin, and that gap is not a market move.
  function merge(next, prev, source) {
    const p = prev || {};
    const q = prev && prev.src === source ? prev : {};
    const g24 = directed(next.g24, q.g24), g21 = directed(next.g21, q.g21), g18 = directed(next.g18, q.g18);
    return {
      src: source, g24, g21, g18,
      g22: scaled(g24, 22 / 24), g14: scaled(g24, 14 / 24), pound: scaled(g21, 8),
      silver: next.silver ? directed(next.silver, q.silver) : p.silver || null,
      ounce: scalar(next.ounce ?? p.ounce?.value ?? null, q.ounce),
      usd: scalar(next.usd ?? p.usd?.value ?? null, q.usd),
    };
  }

  // ---------- state ----------
  let board = null, confirmedAt = 0, socketTickAt = 0, failed = false;
  try {
    const c = JSON.parse(localStorage.getItem(CFG.cacheKey) || 'null');
    if (c?.board?.g21) { board = flatten(c.board); confirmedAt = 0; }
  } catch (_) { /* storage blocked or corrupt */ }
  function flatten(b) { // a cached board has no live movement
    const out = {};
    for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' ? { ...v, dir: 'flat', delta: null } : v;
    return out;
  }
  const save = () => { try { localStorage.setItem(CFG.cacheKey, JSON.stringify({ board, at: Date.now() })); } catch (_) { /* ignore */ } };

  function accept(next, source) {
    if (!next) return;
    board = merge(next, board, source);
    confirmedAt = Date.now();
    if (source === 'socket') socketTickAt = confirmedAt;
    failed = false;
    save(); paint(true);
  }

  // ---------- network: public board ----------
  async function getJson(path) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), CFG.timeoutMs);
    try {
      const r = await fetch(CFG.boardBase + path, { signal: ctl.signal, headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  let loading = null;
  function loadBoard() {
    if (document.hidden || Date.now() - socketTickAt < CFG.socketFreshMs) return Promise.resolve();
    if (loading) return loading;
    loading = Promise.all([getJson('/gold-prices/live-global/'), getJson('/gold-prices/sagha-usd/')])
      .then(([g, s]) => { if (Date.now() - socketTickAt >= CFG.socketFreshMs) accept(fromBoard(g, s), 'board'); })
      .catch((e) => { failed = true; console.warn('[ticker] board', e?.message || e); paint(false); })
      .finally(() => { loading = null; });
    return loading;
  }

  // ---------- network: Reverb (Pusher protocol 7), public channel ----------
  let ws = null, attempt = 0, retryTimer = 0, pingTimer = 0, pongTimer = 0, activity = 30_000;
  function connect() {
    if (ws || document.hidden || !('WebSocket' in window)) return;
    try { ws = new WebSocket(CFG.socket); } catch (_) { return scheduleReconnect(); }
    ws.onmessage = (m) => {
      armPing();
      let f; try { f = JSON.parse(m.data); } catch (_) { return; }
      const data = typeof f.data === 'string' ? safeParse(f.data) : f.data;
      switch (f.event) {
        case 'pusher:connection_established':
          attempt = 0;
          if (data?.activity_timeout) activity = Math.min(120, data.activity_timeout) * 1000;
          send({ event: 'pusher:subscribe', data: { channel: CFG.channel } });
          break;
        case 'pusher:ping': send({ event: 'pusher:pong', data: {} }); break;
        case 'pusher:error': console.warn('[ticker] socket', data); break;
        case CFG.event: if (f.channel === CFG.channel) accept(fromTick(data), 'socket'); break;
      }
    };
    ws.onclose = () => { ws = null; clearTimeout(pingTimer); clearTimeout(pongTimer); scheduleReconnect(); };
    ws.onerror = () => { try { ws?.close(); } catch (_) { /* ignore */ } };
  }
  const safeParse = (s) => { try { return JSON.parse(s); } catch (_) { return null; } };
  const send = (o) => { try { ws?.readyState === 1 && ws.send(JSON.stringify(o)); } catch (_) { /* ignore */ } };
  function armPing() { // client-side keepalive per the Pusher protocol
    clearTimeout(pingTimer); clearTimeout(pongTimer);
    pingTimer = setTimeout(() => {
      send({ event: 'pusher:ping', data: {} });
      pongTimer = setTimeout(() => { try { ws?.close(); } catch (_) { /* ignore */ } }, 30_000);
    }, activity);
  }
  function scheduleReconnect() {
    clearTimeout(retryTimer);
    if (document.hidden) return;
    const delay = Math.min(30_000, 1000 * 2 ** attempt++) * (0.7 + Math.random() * 0.6);
    retryTimer = setTimeout(connect, delay);
  }
  function disconnect() {
    clearTimeout(retryTimer); clearTimeout(pingTimer); clearTimeout(pongTimer);
    if (ws) { ws.onclose = null; try { ws.close(); } catch (_) { /* ignore */ } ws = null; }
  }

  // ---------- view ----------
  const $ = (sel) => el.querySelector(sel);
  const track = $('.ticker__track'), viewport = $('.ticker__viewport');
  const statusEl = $('.ticker__status'), timeEl = $('.ticker__time'), pauseBtn = $('.ticker__pause');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const lang = () => (root.lang === 'en' ? 'en' : 'ar');
  const fmt = {};
  const nf = (digits) => {
    const k = lang() + digits;
    return fmt[k] ||= new Intl.NumberFormat(lang() === 'ar' ? 'ar-EG' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  };
  const tf = () => fmt['t' + lang()] ||= new Intl.DateTimeFormat(lang() === 'ar' ? 'ar-EG' : 'en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' });

  const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let cells = []; // [{id, kind, buy, sell, one, chg, item}]

  function build() {
    const t = T[lang()];
    cells = [];
    track.replaceChildren();
    for (let copy = 0; copy < 2; copy++) {
      const ul = node('ul', 'ticker__group');
      if (copy) { ul.setAttribute('aria-hidden', 'true'); ul.inert = true; }
      for (const [id, key, kind] of ROWS) {
        const li = node('li', 'tk'); li.dataset.k = id;
        li.append(node('span', 'tk__label', t[key]));
        const c = { id, kind, item: li };
        if (kind === 'pair') {
          for (const side of ['sell', 'buy']) { // «اشتري» = sell quote (customer pays), «بيع» = buy quote
            const pair = node('span', 'tk__pair');
            pair.append(node('span', 'tk__side', side === 'sell' ? t.buy : t.sell));
            c[side] = node('b', 'tk__v', '—');
            pair.append(c[side]);
            li.append(pair);
          }
          li.append(node('span', 'tk__unit', t.egp));
        } else {
          c.one = node('b', 'tk__v', '—');
          li.append(c.one, node('span', 'tk__unit', id === 'ounce' ? t.usdUnit : t.egp));
        }
        c.chg = node('span', 'tk__chg'); c.chg.dataset.dir = 'flat';
        li.append(c.chg);
        ul.append(li);
        cells.push(c);
      }
      track.append(ul);
    }
    el.setAttribute('aria-label', t.region);
    timeEl.title = t.note;
    syncPause();
  }

  function paint(fresh) {
    const t = T[lang()];
    const state = board ? (Date.now() - confirmedAt < CFG.staleMs ? 'live' : 'stale') : failed ? 'error' : 'loading';
    el.dataset.state = state;
    statusEl.textContent = state === 'live' ? t.live : state === 'stale' ? t.stale : '';
    if (!board) {
      viewport.dataset.msg = state === 'error' ? t.error : t.loading;
      timeEl.textContent = '';
      return;
    }
    delete viewport.dataset.msg;
    for (const c of cells) {
      const q = board[c.id];
      if (c.kind === 'pair') {
        // A quote with no spread is one price: show it once, without buy/sell labels.
        const single = q && Math.round(q.buy) === Math.round(q.sell);
        c.item.classList.toggle('is-single', !!single);
        set(c.sell, q ? nf(0).format(Math.round(q.sell)) : '—', fresh, q?.dir);
        set(c.buy, q ? nf(0).format(Math.round(q.buy)) : '—', fresh, q?.dir);
      } else {
        set(c.one, q ? nf(2).format(q.value) : '—', fresh, q?.dir);
      }
      const dir = q?.dir || 'flat';
      c.chg.dataset.dir = dir;
      c.chg.textContent = dir === 'flat' || q.delta == null ? '' : (dir === 'up' ? '▲ ' : '▼ ') + nf(c.kind === 'one' ? 2 : 0).format(Math.abs(c.kind === 'one' ? q.delta : Math.round(q.delta)));
    }
    timeEl.textContent = confirmedAt ? `${t.updated} ${tf().format(new Date(confirmedAt))}` : '';
    measure();
  }
  function set(n, text, fresh, dir) {
    if (n.textContent === text) return;
    const had = n.textContent !== '—';
    n.textContent = text;
    if (fresh && had && !reduced.matches) {
      n.classList.remove('is-up', 'is-down'); void n.offsetWidth; // restart the flash
      n.classList.add(dir === 'down' ? 'is-down' : 'is-up');
    }
  }

  let lastW = 0;
  function measure() {
    const g = track.firstElementChild;
    if (!g) return;
    const w = g.getBoundingClientRect().width;
    if (Math.abs(w - lastW) < 1) return;
    lastW = w;
    track.style.setProperty('--tk-dur', `${Math.max(20, w / CFG.speed).toFixed(1)}s`);
  }

  // WCAG 2.2.2: anything that moves for more than 5 s can be paused.
  let paused = false;
  try { paused = localStorage.getItem('zgf-ticker-paused') === '1'; } catch (_) { /* ignore */ }
  function syncPause() {
    const t = T[lang()];
    el.classList.toggle('is-paused', paused);
    pauseBtn.setAttribute('aria-pressed', String(paused));
    pauseBtn.setAttribute('aria-label', paused ? t.play : t.pause);
    pauseBtn.title = paused ? t.play : t.pause;
  }
  pauseBtn.addEventListener('click', () => {
    paused = !paused; syncPause();
    try { localStorage.setItem('zgf-ticker-paused', paused ? '1' : '0'); } catch (_) { /* ignore */ }
  });

  // ---------- lifecycle ----------
  let poll = 0, clock = 0;
  function start() {
    connect(); loadBoard();
    clearInterval(poll); poll = setInterval(loadBoard, CFG.pollMs);
    clearInterval(clock); clock = setInterval(() => paint(false), 15_000); // live → delayed when quiet
  }
  function stop() { clearInterval(poll); clearInterval(clock); disconnect(); }
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  addEventListener('online', () => { attempt = 0; if (!document.hidden) start(); });
  new MutationObserver(() => { build(); lastW = 0; paint(false); }).observe(root, { attributes: true, attributeFilter: ['lang'] });
  addEventListener('resize', () => { lastW = 0; measure(); }, { passive: true });
  document.fonts?.ready.then(() => { lastW = 0; measure(); });

  build(); paint(false);
  if (!document.hidden) start();
})();
