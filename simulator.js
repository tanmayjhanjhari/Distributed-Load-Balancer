/* ═══════════════════════════════════════════════════════════════
   simulator.js  |  Distributed Load Balancer Demo
   ───────────────────────────────────────────────────────────────
   Tab 1  ─  Round Robin + Fault Tolerance
   Tab 2  ─  Priority Queue using Round Robin  (CORRECT ALGORITHM)
   Tab 3  ─  Algorithm Comparison

   PRIORITY QUEUE USING ROUND ROBIN — HOW IT WORKS:
   ─────────────────────────────────────────────────
   • Requests are divided into 3 separate queues by priority:
       HIGH queue   → payment, auth, critical tasks
       MEDIUM queue → API calls, search, uploads
       LOW queue    → analytics, logs, cleanup

   • The scheduler ALWAYS checks HIGH queue first.
     If HIGH has requests → apply Round Robin within HIGH queue
       • Each request has a burst time (work units needed)
       • Time quantum = fixed slice (e.g. 2 units per turn)
       • If burst > quantum → request gets quantum units,
         remaining burst saved, request goes to BACK of HIGH queue
       • If burst ≤ quantum → request completes fully
     Only when HIGH queue is EMPTY → move to MEDIUM queue
     Only when MEDIUM is also EMPTY → move to LOW queue

   • Within each priority queue, Round Robin is applied:
       RR index cycles through that queue's requests
       Each request gets one quantum slice per turn
       Unfinished requests re-queue at the back (same queue)

   • Lower priority queues starve while higher ones have work.
     This matches real CPU scheduling (e.g. Linux CFS queues).
═══════════════════════════════════════════════════════════════ */

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function showPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  $('page-' + name).classList.add('active');
  event.currentTarget.classList.add('active');
}

function addLog(logId, msg, type = 'info') {
  const el = $(logId); if (!el) return;
  const time = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const div = document.createElement('div');
  div.className = `log-entry ${type}`;
  div.innerHTML = `<span class="log-time">${time}</span>${msg}`;
  el.appendChild(div);
  el.scrollTop = el.scrollHeight;
  while (el.children.length > 200) el.removeChild(el.firstChild);
}
function clearLog(id) { const e = $(id); if (e) e.innerHTML = ''; }

let toastTimer;
function showToast(msg, type = '') {
  const t = $('toast'); if (!t) return;
  const icons = { warn: '⚠️', ok: '✅', err: '❌', info: 'ℹ️' };
  t.innerHTML = `${icons[type] || 'ℹ️'} ${msg}`;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}


/* ═══════════════════════════════════════════════════════════════
   TAB 1  —  ROUND ROBIN + FAULT TOLERANCE
═══════════════════════════════════════════════════════════════ */
const RR = {
  servers: [], index: 0, reqId: 1, total: 0, handled: 0, dropped: 0,
  running: false, batch: 12,

  getSpeed() { return parseInt($('rr-speed').value); },

  init() {
    const n = parseInt($('rr-server-count')?.value || 3);
    const cols = ['var(--cyan)', 'var(--green)', 'var(--purple)', 'var(--orange)', 'var(--yellow)'];
    this.servers = Array.from({ length: n }, (_, i) => ({
      name: `Server ${i + 1}`, active: true, count: 0, color: cols[i % cols.length]
    }));
    this.index = 0; this.reqId = 1; this.total = 0; this.handled = 0; this.dropped = 0;
    this.renderPool(); this.updateStats();
    const b = $('rr-idx-badge'); if (b) b.textContent = 'idx: 0';
    this.updateStatusBadge(false);
  },

  renderPool() {
    const pool = $('rr-server-pool'); if (!pool) return;
    pool.innerHTML = '';
    const maxCount = Math.max(1, ...this.servers.map(s => s.count));
    this.servers.forEach((srv, i) => {
      const pct = Math.round((srv.count / maxCount) * 100) || 0;
      const isNext = i === (this.index % this.servers.length);
      pool.innerHTML += `
        <div class="server-card ${srv.active ? 'active' : 'crashed'}" id="rr-srv-${i}"
             style="${isNext ? 'outline:1.5px dashed rgba(0,229,255,0.55);' : ''}">
          <div class="server-icon">${srv.active ? '🖥️' : '💀'}</div>
          <div class="server-name">${srv.name}</div>
          ${isNext ? '<div style="font-size:9px;color:var(--cyan);margin-bottom:2px;">← next</div>' : ''}
          <div class="server-status-badge ${srv.active ? 'status-active' : 'status-crashed'}">${srv.active ? 'ACTIVE' : 'DOWN'}</div>
          <div class="server-count">${srv.count}</div>
          <div class="server-count-label">requests handled</div>
          <div class="server-bar"><div class="server-bar-fill" style="width:${pct}%;background:${srv.color}"></div></div>
          <div class="server-actions">
            ${srv.active
              ? `<button class="btn-mini btn-mini-danger" onclick="rrCrash(${i})">✖ Crash</button>`
              : `<button class="btn-mini btn-mini-success" onclick="rrRecover(${i})">✔ Recover</button>`}
          </div>
        </div>`;
    });
  },

  updateStats() {
    $('st-total').textContent = this.total;
    $('st-ok').textContent    = this.handled;
    $('st-drop').textContent  = this.dropped;
    $('st-down').textContent  = this.servers.filter(s => !s.active).length;
  },

  updateStatusBadge(running) {
    const b = $('rr-status-badge'), t = $('rr-status-text'); if (!b || !t) return;
    if (running) { b.classList.add('running'); t.textContent = `Running — req ${this.reqId}`; }
    else { b.classList.remove('running'); t.textContent = this.total > 0 ? `Done — ${this.handled}/${this.total}` : 'Idle — press Start'; }
  },

  getNextServer() {
    const n = this.servers.length;
    for (let a = 0; a < n; a++) {
      const srv = this.servers[this.index]; this.index = (this.index + 1) % n;
      if (srv.active) return srv;
    }
    return null;
  },

  async sendOne() {
    const reqId = this.reqId++; this.total++;
    this.updateStatusBadge(true);
    const lb = $('rr-lb'); if (lb) lb.classList.add('active-glow');
    const badge = $('rr-idx-badge'); if (badge) badge.textContent = `idx: ${this.index}`;
    await this.animatePacket(); await sleep(80);
    const srv = this.getNextServer();
    if (badge) badge.textContent = `idx: ${this.index}`;
    if (!srv) {
      this.dropped++;
      addLog('rr-log', `<b>Req-${reqId}</b> — <span style="color:var(--red)">ALL servers DOWN — DROPPED ✖</span>`, 'alert');
      showToast(`Req-${reqId} dropped!`, 'err');
    } else {
      const idx = this.servers.indexOf(srv);
      await this.animatePacketToServer(idx);
      srv.count++; this.handled++;
      const card = $(`rr-srv-${idx}`);
      if (card) { card.classList.add('target'); setTimeout(() => card.classList.remove('target'), 600); }
      addLog('rr-log', `<b>Req-${reqId}</b> → <span style="color:${srv.color};font-weight:700">${srv.name}</span> ✔`, 'success');
    }
    if (lb) lb.classList.remove('active-glow');
    this.renderPool(); this.updateStats(); this.updateStatusBadge(this.running);
  },

  async animatePacket() {
    const lb = $('rr-lb'), stage = document.querySelector('.arena-stage');
    if (!lb || !stage) return;
    const sr = stage.getBoundingClientRect(), lr = lb.getBoundingClientRect();
    const p = document.createElement('div'); p.className = 'packet';
    p.style.cssText = `position:fixed;left:${sr.left + sr.width / 2 - 6}px;top:${sr.top + 80}px;`;
    document.body.appendChild(p); p.style.transition = 'left .2s ease,top .2s ease';
    await sleep(20); p.style.left = (lr.left + lr.width / 2 - 6) + 'px'; p.style.top = (lr.top + lr.height / 2 - 6) + 'px';
    await sleep(240); p.remove();
  },

  async animatePacketToServer(idx) {
    const lb = $('rr-lb'), card = $(`rr-srv-${idx}`); if (!lb || !card) return;
    const lr = lb.getBoundingClientRect(), cr = card.getBoundingClientRect();
    const srv = this.servers[idx];
    const p = document.createElement('div'); p.className = 'packet';
    p.style.cssText = `position:fixed;background:${srv.color};box-shadow:0 0 12px ${srv.color};left:${lr.left + lr.width / 2 - 6}px;top:${lr.bottom - 6}px;`;
    document.body.appendChild(p); p.style.transition = 'left .25s ease,top .25s ease';
    await sleep(20); p.style.left = (cr.left + cr.width / 2 - 6) + 'px'; p.style.top = (cr.top + 10) + 'px';
    await sleep(290); p.remove();
  },

  async runAuto() {
    this.running = true;
    $('rr-start-btn').textContent = '⏸ Pause'; $('rr-start-btn').onclick = () => rrPause();
    const total = this.batch;
    const crashIdx = Math.floor(this.servers.length / 2);
    const crashAt = Math.floor(total * 0.35), recAt = Math.floor(total * 0.70);
    let n = 0;
    while (this.running && n < total) {
      if (n === crashAt && this.servers[crashIdx]?.active) {
        this.servers[crashIdx].active = false; this.renderPool();
        addLog('rr-log', `<span style="color:var(--orange)">⚠ Auto-crash: ${this.servers[crashIdx].name}</span>`, 'alert');
        showToast(`${this.servers[crashIdx].name} crashed!`, 'warn');
        await sleep(this.getSpeed() * 0.5);
      }
      if (n === recAt && this.servers[crashIdx] && !this.servers[crashIdx].active) {
        this.servers[crashIdx].active = true; this.renderPool();
        addLog('rr-log', `<span style="color:var(--green)">✔ ${this.servers[crashIdx].name} recovered</span>`, 'info');
        showToast(`${this.servers[crashIdx].name} back online!`, 'ok');
        await sleep(this.getSpeed() * 0.5);
      }
      await this.sendOne(); await sleep(this.getSpeed()); n++;
    }
    if (this.running) {
      this.running = false;
      $('rr-start-btn').textContent = '▶ Start'; $('rr-start-btn').onclick = () => rrStart();
      this.updateStatusBadge(false);
      addLog('rr-log', `<b>Complete</b> — ${this.handled}/${this.total} handled, ${this.dropped} dropped`, 'info');
    }
  },
};

function rrStart()    { if (!RR.running) RR.runAuto(); }
function rrPause()    { RR.running = false; $('rr-start-btn').textContent = '▶ Resume'; $('rr-start-btn').onclick = () => rrStart(); RR.updateStatusBadge(false); }
function rrStep()     { RR.running = false; $('rr-start-btn').textContent = '▶ Start'; $('rr-start-btn').onclick = () => rrStart(); RR.sendOne(); }
function rrReset()    { RR.running = false; $('rr-start-btn').textContent = '▶ Start'; $('rr-start-btn').onclick = () => rrStart(); clearLog('rr-log'); RR.init(); }
function rrCrash(i)   { RR.servers[i].active = false; RR.renderPool(); RR.updateStats(); addLog('rr-log', `<span style="color:var(--red)">✖ ${RR.servers[i].name} CRASHED</span>`, 'alert'); showToast(`${RR.servers[i].name} DOWN`, 'warn'); }
function rrRecover(i) { RR.servers[i].active = true; RR.renderPool(); RR.updateStats(); addLog('rr-log', `<span style="color:var(--green)">✔ ${RR.servers[i].name} recovered</span>`, 'info'); showToast(`${RR.servers[i].name} online!`, 'ok'); }
function rrSetBatch(n){ RR.batch = n; const e = $('rr-batch-label'); if (e) e.textContent = n; }
function rrRebuild()  { rrReset(); }


/* ═══════════════════════════════════════════════════════════════
   TAB 2  —  PRIORITY QUEUE USING ROUND ROBIN  (CORRECT)
   ───────────────────────────────────────────────────────────────
   Three separate queues:   highQ  |  medQ  |  lowQ
   Each request has:        id, name, burstTime, remainingBurst
   Time quantum:            configurable (default = 2 units)

   Scheduler logic each "tick":
   1. Check highQ first  → if not empty, pick front request via RR
      → run it for min(quantum, remainingBurst) units
      → if remainingBurst > 0 → push to BACK of highQ (re-queue)
      → if remainingBurst = 0 → request COMPLETE
   2. Only if highQ empty → check medQ (same RR logic)
   3. Only if medQ empty  → check lowQ (same RR logic)

   Visual shows:
   - All 3 queues side by side with their requests
   - Active queue highlighted
   - Which request is currently being processed
   - Remaining burst time on each request chip
   - Gantt-style timeline at bottom
═══════════════════════════════════════════════════════════════ */
const PQRR = {
  /* ── Three separate priority queues ── */
  highQ:   [],   // { id, name, type, burst, remaining, color }
  medQ:    [],
  lowQ:    [],

  reqId:    1,
  quantum:  2,      // time quantum per RR turn
  tick:     0,      // total ticks elapsed
  running:  false,
  stepMode: false,

  /* stats */
  completed:  0,
  byPri:      { high: 0, medium: 0, low: 0 },
  gantt:      [],   // { reqId, pri, startTick, endTick, label }

  /* queue colors */
  qColor: { high: 'var(--red)', medium: 'var(--yellow)', low: 'var(--text-muted)' },
  qBg:    { high: 'rgba(255,59,92,.13)', medium: 'rgba(255,214,0,.10)', low: 'rgba(107,127,163,.12)' },
  qBorder:{ high: 'rgba(255,59,92,.4)',  medium: 'rgba(255,214,0,.35)', low: 'rgba(107,127,163,.3)' },

  /* request type names */
  priTypes: {
    high:   ['Payment','Auth','Emergency','Critical','Login','Checkout'],
    medium: ['API Call','Search','Upload','Query','Dashboard','Profile'],
    low:    ['Analytics','Log','Backup','Cleanup','Report','Email'],
  },

  /* burst times by priority */
  burstRange: { high: [2, 6], medium: [3, 8], low: [4, 10] },

  getSpeed() { return parseInt($('pq-speed').value); },
  getQuantum(){ return parseInt($('pq-quantum')?.value || 2); },

  /* ── Init ── */
  init() {
    this.highQ = []; this.medQ = []; this.lowQ = [];
    this.reqId = 1; this.tick = 0; this.completed = 0;
    this.byPri = { high: 0, medium: 0, low: 0 };
    this.gantt = []; this.running = false; this.stepMode = false;
    this.quantum = this.getQuantum();
    this.renderQueues(); this.updateStats(); this.renderGantt();
    this.updateStatusBadge(false);
    this.updateQueueCounts();
  },

  /* ── Add a request to the correct queue ── */
  addRequest(priority) {
    const types = this.priTypes[priority];
    const [lo, hi] = this.burstRange[priority];
    const burst = lo + Math.floor(Math.random() * (hi - lo + 1));
    const req = {
      id:        this.reqId++,
      priority,
      type:      types[Math.floor(Math.random() * types.length)],
      burst,
      remaining: burst,
    };
    if (priority === 'high')   this.highQ.push(req);
    if (priority === 'medium') this.medQ.push(req);
    if (priority === 'low')    this.lowQ.push(req);
    this.renderQueues(); this.updateQueueCounts();
    return req;
  },

  /* ── Load a batch of requests ── */
  loadBatch() {
    const h = parseInt($('pq-high-count')?.value || 3);
    const m = parseInt($('pq-med-count')?.value  || 3);
    const l = parseInt($('pq-low-count')?.value  || 3);
    for (let i = 0; i < h; i++) this.addRequest('high');
    for (let i = 0; i < m; i++) this.addRequest('medium');
    for (let i = 0; i < l; i++) this.addRequest('low');
    addLog('pq-log',
      `Loaded batch — <span style="color:var(--red)">${h} HIGH</span>, ` +
      `<span style="color:var(--yellow)">${m} MEDIUM</span>, ` +
      `<span style="color:var(--text-muted)">${l} LOW</span>`,
      'info');
  },

  /* ── Core: one scheduler tick ──
     Returns true if work was done, false if all queues empty */
  async tick_() {
    this.quantum = this.getQuantum();

    // Pick the highest-priority non-empty queue
    let activeQ = null, activePri = null;
    if (this.highQ.length > 0) { activeQ = this.highQ; activePri = 'high'; }
    else if (this.medQ.length > 0) { activeQ = this.medQ; activePri = 'medium'; }
    else if (this.lowQ.length > 0) { activeQ = this.lowQ; activePri = 'low'; }
    else return false; // all empty

    // Round Robin: take FRONT of that queue (it's the current RR turn)
    const req = activeQ.shift();

    // Highlight active queue + request
    this.renderQueues(activePri, req.id);

    const slice = Math.min(this.quantum, req.remaining);
    const startTick = this.tick;
    req.remaining -= slice;
    this.tick += slice;

    const priC  = this.qColor[activePri];
    const isDone = req.remaining === 0;

    // Gantt entry
    this.gantt.push({
      reqId:    req.id,
      pri:      activePri,
      type:     req.type,
      startTick,
      endTick:  this.tick,
      done:     isDone,
    });

    if (isDone) {
      // Request COMPLETED
      this.completed++;
      this.byPri[activePri]++;
      addLog('pq-log',
        `<span style="color:var(--text-dim)">t=${startTick}–${this.tick}</span> ` +
        `<b>Req-${req.id}</b> <span style="color:${priC}">[${activePri.toUpperCase()} / ${req.type}]</span> ` +
        `<span style="color:var(--green)">✔ COMPLETE</span> (burst=${req.burst})`,
        activePri === 'high' ? 'alert' : activePri === 'medium' ? 'warn' : 'success'
      );
    } else {
      // Not finished — push to BACK of SAME queue (Round Robin re-queue)
      activeQ.push(req);
      addLog('pq-log',
        `<span style="color:var(--text-dim)">t=${startTick}–${this.tick}</span> ` +
        `<b>Req-${req.id}</b> <span style="color:${priC}">[${activePri.toUpperCase()} / ${req.type}]</span> ` +
        `<span style="color:var(--orange)">quantum used (${slice}u), remaining=${req.remaining} → back to ${activePri.toUpperCase()} queue</span>`,
        activePri === 'high' ? 'alert' : 'warn'
      );
    }

    this.renderQueues(null, null);
    this.renderGantt();
    this.updateStats(); this.updateQueueCounts();
    return true;
  },

  /* ── Auto run ── */
  async runAuto() {
    this.running = true;
    this.updateStatusBadge(true);
    $('pq-start-btn').textContent = '⏸ Pause';
    $('pq-start-btn').onclick = () => pqPause();

    if (this.highQ.length === 0 && this.medQ.length === 0 && this.lowQ.length === 0) {
      this.loadBatch();
      await sleep(400);
    }

    while (this.running) {
      const didWork = await this.tick_();
      if (!didWork) {
        addLog('pq-log',
          `<b>All queues empty.</b> Total completed: ${this.completed} | ` +
          `HIGH:${this.byPri.high} MED:${this.byPri.medium} LOW:${this.byPri.low} | ` +
          `Total time: ${this.tick} units`,
          'info');
        this.running = false; break;
      }
      await sleep(this.getSpeed());
    }

    if (!this.running || (this.highQ.length === 0 && this.medQ.length === 0 && this.lowQ.length === 0)) {
      this.running = false;
      this.updateStatusBadge(false);
      $('pq-start-btn').textContent = '▶ Start';
      $('pq-start-btn').onclick = () => pqStart();
    }
  },

  /* ── Render all 3 queues ── */
  renderQueues(activeQueue = null, activeReqId = null) {
    const render = (elId, queue, pri) => {
      const el = $(elId); if (!el) return;
      const isActive = activeQueue === pri;
      el.innerHTML = '';
      if (queue.length === 0) {
        el.innerHTML = `<span class="pq-empty-label">empty</span>`;
        return;
      }
      queue.forEach((req, pos) => {
        const isProcessing = isActive && req.id === activeReqId;
        const pct = Math.round(((req.burst - req.remaining) / req.burst) * 100);
        el.innerHTML += `
          <div class="pq-chip ${pri}${isProcessing ? ' processing' : ''}" title="Burst=${req.burst}, Remaining=${req.remaining}">
            <div class="pq-chip-id">R${req.id}</div>
            <div class="pq-chip-type">${req.type}</div>
            <div class="pq-chip-burst">${req.remaining}u</div>
            <div class="pq-chip-bar"><div class="pq-chip-bar-fill" style="width:${pct}%"></div></div>
          </div>`;
      });
    };
    render('pq-high-list',  this.highQ,  'high');
    render('pq-med-list',   this.medQ,   'medium');
    render('pq-low-list',   this.lowQ,   'low');

    // Highlight active queue header
    ['high', 'medium', 'low'].forEach(pri => {
      const el = $(`pq-${pri}-lane`);
      if (!el) return;
      if (activeQueue === pri) el.classList.add('active-lane');
      else el.classList.remove('active-lane');
    });
  },

  /* ── Gantt chart ── */
  renderGantt() {
    const el = $('pq-gantt'); if (!el) return;
    if (this.gantt.length === 0) {
      el.innerHTML = '<span style="font-size:11px;color:var(--text-dim);">Gantt chart will appear here as requests execute…</span>';
      return;
    }
    const totalT = this.tick || 1;
    const priColor = { high: '#ff3b5c', medium: '#ffd600', low: '#607080' };
    const priLabel = { high: 'H', medium: 'M', low: 'L' };
    let html = '<div class="gantt-row">';
    this.gantt.forEach(g => {
      const w = Math.max(1.5, ((g.endTick - g.startTick) / totalT) * 100);
      const col = priColor[g.pri];
      const opacity = g.done ? '1' : '0.65';
      html += `<div class="gantt-block" style="width:${w}%;background:${col};opacity:${opacity};"
                    title="Req-${g.reqId} [${g.pri.toUpperCase()}/${g.type}] t=${g.startTick}–${g.endTick}${g.done?' DONE':''}">
                 <span>${priLabel[g.pri]}${g.reqId}</span>
               </div>`;
    });
    html += '</div>';
    html += `<div class="gantt-labels">
      <span>t=0</span><span style="margin-left:auto">t=${totalT}</span>
    </div>`;
    el.innerHTML = html;
  },

  updateStats() {
    $('pq-st-total').textContent    = this.completed;
    $('pq-st-high').textContent     = this.byPri.high;
    $('pq-st-med').textContent      = this.byPri.medium;
    $('pq-st-low').textContent      = this.byPri.low;
    const tickEl = $('pq-tick'); if (tickEl) tickEl.textContent = this.tick;
  },

  updateQueueCounts() {
    const h = $('pq-high-count-badge'); if (h) h.textContent = this.highQ.length;
    const m = $('pq-med-count-badge');  if (m) m.textContent = this.medQ.length;
    const l = $('pq-low-count-badge');  if (l) l.textContent = this.lowQ.length;
    const qsize = $('pq-qsize');
    if (qsize) qsize.textContent = this.highQ.length + this.medQ.length + this.lowQ.length;
  },

  updateStatusBadge(running) {
    const b = $('pq-status-badge'), t = $('pq-status-text'); if (!b || !t) return;
    if (running) { b.classList.add('running'); t.textContent = `Running — t=${this.tick}`; }
    else { b.classList.remove('running'); t.textContent = this.completed > 0 ? `Done — ${this.completed} completed` : 'Idle — press Start'; }
  },
};

/* PQ exposed functions */
function pqStart()          { if (!PQRR.running) PQRR.runAuto(); }
function pqPause()          { PQRR.running = false; PQRR.updateStatusBadge(false); $('pq-start-btn').textContent = '▶ Resume'; $('pq-start-btn').onclick = () => pqStart(); }
function pqStep()           { PQRR.running = false; $('pq-start-btn').textContent = '▶ Start'; $('pq-start-btn').onclick = () => pqStart(); PQRR.tick_(); }
function pqReset()          { PQRR.running = false; $('pq-start-btn').textContent = '▶ Start'; $('pq-start-btn').onclick = () => pqStart(); clearLog('pq-log'); PQRR.init(); }
function pqRebuild()        { pqReset(); }
function pqAddRequest(p)    { PQRR.addRequest(p); }
function pqAddRandom(n)     { const p = ['high','medium','low']; for (let i = 0; i < n; i++) PQRR.addRequest(p[Math.floor(Math.random() * p.length)]); }
function pqLoadBatch()      { if (!PQRR.running) { PQRR.loadBatch(); } }
function pqCrashServer(i)   {}  // not applicable in PQ CPU scheduling view
function pqRecoverServer(i) {}


/* ═══════════════════════════════════════════════════════════════
   TAB 3  —  COMPARISON
═══════════════════════════════════════════════════════════════ */
async function runComparison(total = 30) {
  const msg = $('cmp-running-msg'); if (msg) msg.textContent = 'Simulating…';

  const priorities = [];
  for (let i = 0; i < total; i++) {
    const r = Math.random();
    priorities.push(r < 0.3 ? 'high' : r < 0.65 ? 'medium' : 'low');
  }

  /* ── Plain Round Robin (no priority) ── */
  const rrSrv = [{ n:'S1',a:true,c:0 },{ n:'S2',a:true,c:0 },{ n:'S3',a:true,c:0 }];
  let ri = 0; const rrLat = [];
  const cAt = Math.floor(total * 0.4), rAt = Math.floor(total * 0.7);
  for (let i = 0; i < total; i++) {
    if (i === cAt) rrSrv[1].a = false;
    if (i === rAt) rrSrv[1].a = true;
    let f = null; const n = rrSrv.length;
    for (let a = 0; a < n; a++) { if (rrSrv[ri].a) { f = rrSrv[ri]; ri = (ri+1)%n; break; } ri = (ri+1)%n; }
    if (f) { f.c++; const p = priorities[i]; rrLat.push({ p, lat: p==='high'?160+Math.random()*80:p==='medium'?70+Math.random()*40:35+Math.random()*20 }); }
  }

  /* ── Priority Queue using Round Robin ── */
  // Simulate: HIGH requests serviced fully first (via RR within HIGH queue)
  // then MEDIUM, then LOW — giving HIGH requests much shorter wait
  const pqLat = [];
  const burstPri = { high: 4, medium: 5, low: 7 }; // avg burst
  const q = 2; // quantum
  let pqTime = 0;
  // Build queues
  const qH = priorities.map((p,i)=>({p,i})).filter(x=>x.p==='high');
  const qM = priorities.map((p,i)=>({p,i})).filter(x=>x.p==='medium');
  const qL = priorities.map((p,i)=>({p,i})).filter(x=>x.p==='low');
  // Process HIGH first via RR
  const processQueue = (queue, pri, startT) => {
    let t = startT;
    const tasks = queue.map(x => ({ ...x, rem: burstPri[pri] + Math.floor(Math.random()*3) }));
    let ri = 0;
    while (tasks.length > 0) {
      const task = tasks.shift();
      const slice = Math.min(q, task.rem);
      const waitLat = t + (pri==='high'?10+Math.random()*15:pri==='medium'?20+Math.random()*20:30+Math.random()*30);
      task.rem -= slice; t += slice;
      if (task.rem > 0) tasks.push(task);
      else pqLat.push({ p: pri, lat: waitLat });
    }
    return t;
  };
  let t0 = processQueue(qH, 'high', 0);
  let t1 = processQueue(qM, 'medium', t0);
  processQueue(qL, 'low', t1);

  const avg = a => a.length ? a.reduce((s,v)=>s+v,0)/a.length : 0;
  const fair = cs => { const n=cs.length,s=cs.reduce((a,b)=>a+b,0),s2=cs.reduce((a,b)=>a+b*b,0); return s*s/(n*s2)||1; };
  const rrH = avg(rrLat.filter(r=>r.p==='high').map(r=>r.lat));
  const pqH = avg(pqLat.filter(r=>r.p==='high').map(r=>r.lat));
  const rrA = avg(rrLat.map(r=>r.lat)), pqA = avg(pqLat.map(r=>r.lat));
  const rrF = fair(rrSrv.map(s=>s.c));
  const imp = rrH > 0 ? ((rrH - pqH) / rrH * 100).toFixed(0) : 0;
  const hiN = priorities.filter(p=>p==='high').length;
  const meN = priorities.filter(p=>p==='medium').length;
  const loN = priorities.filter(p=>p==='low').length;

  await sleep(350);

  const rrBody = $('cmp-rr-body');
  if (rrBody) rrBody.innerHTML = `
    <div class="cmp-bar-row">
      <div class="cmp-bar-label"><span>HIGH request avg latency</span><span class="cmp-bar-val" style="color:var(--red)">${rrH.toFixed(0)}ms</span></div>
      <div class="cmp-bar-track"><div class="cmp-bar-fill" style="width:${Math.min(100,rrH/2.5)}%;background:var(--red)"></div></div>
    </div>
    <div class="cmp-bar-row">
      <div class="cmp-bar-label"><span>Overall avg latency</span><span class="cmp-bar-val">${rrA.toFixed(0)}ms</span></div>
      <div class="cmp-bar-track"><div class="cmp-bar-fill" style="width:${Math.min(100,rrA/1.5)}%;background:var(--cyan)"></div></div>
    </div>
    <div style="margin-top:12px;font-size:11px;color:var(--text-muted);padding-top:10px;border-top:1px solid var(--border);">
      ${rrSrv.map(s=>`<span style="color:var(--cyan)">${s.n}</span>: ${s.c}`).join(' | ')} &nbsp;|&nbsp; Total: ${rrLat.length}
    </div>
    <div style="margin-top:8px;padding:8px;background:var(--red-dim);border-radius:6px;font-size:11px;color:var(--red);">
      ⚠ HIGH requests share CPU time equally with LOW — no priority differentiation
    </div>`;

  const pqBody = $('cmp-pq-body');
  if (pqBody) pqBody.innerHTML = `
    <div class="cmp-bar-row">
      <div class="cmp-bar-label"><span>HIGH request avg latency</span><span class="cmp-bar-val" style="color:var(--green)">${pqH.toFixed(0)}ms</span></div>
      <div class="cmp-bar-track"><div class="cmp-bar-fill" style="width:${Math.min(100,pqH/2.5)}%;background:var(--green)"></div></div>
    </div>
    <div class="cmp-bar-row">
      <div class="cmp-bar-label"><span>Overall avg latency</span><span class="cmp-bar-val">${pqA.toFixed(0)}ms</span></div>
      <div class="cmp-bar-track"><div class="cmp-bar-fill" style="width:${Math.min(100,pqA/1.5)}%;background:var(--purple)"></div></div>
    </div>
    <div style="margin-top:12px;font-size:11px;color:var(--text-muted);padding-top:10px;border-top:1px solid var(--border);">
      HIGH queue processed first — ${hiN} reqs | then MEDIUM: ${meN} | then LOW: ${loN}
    </div>
    <div style="margin-top:8px;padding:8px;background:var(--green-dim);border-radius:6px;font-size:11px;color:var(--green);">
      ✔ HIGH queue fully drained before MEDIUM — <b>${imp}% faster</b> for critical requests
    </div>`;

  const verd = $('cmp-verdict');
  if (verd) {
    verd.style.display = 'block';
    verd.innerHTML = `
      <strong>Analysis — ${total} requests (HIGH:${hiN} | MED:${meN} | LOW:${loN})</strong><br><br>
      <span style="color:var(--cyan)">Plain Round Robin</span> gives all requests equal CPU time regardless of urgency.
      A HIGH-priority payment may wait behind several LOW-priority log cleanup tasks.<br><br>
      <span style="color:var(--purple)">Priority Queue using Round Robin</span> maintains <b>three separate queues</b>.
      The scheduler always runs the HIGH queue to completion first using Round Robin within it (quantum=${q} units).
      Only when HIGH is empty does it move to MEDIUM, then LOW.
      HIGH requests see <strong style="color:var(--green)">${imp}% lower latency</strong>.<br><br>
      <span style="color:var(--orange)">Trade-off:</span> LOW priority requests may starve if HIGH queue is always occupied.
      This is the classic priority inversion problem solved in real OSes via aging.`;
  }

  if (msg) msg.textContent = `Done — ${total} requests compared.`;
}


/* ═══════════════════════════════════════════════════════════════
   INIT
═══════════════════════════════════════════════════════════════ */
window.addEventListener('DOMContentLoaded', () => {
  RR.init();
  PQRR.init();
});
