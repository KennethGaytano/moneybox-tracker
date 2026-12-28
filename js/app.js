(function () {
  const BLOCK_SIZE = 100;
  const MAX_DROPS = 5000;
  const STORAGE_KEY = 'moneybox_custom_v2';
  const LEGACY_STORAGE_KEY = 'moneybox_32000_v1';
  const THEME_KEY = 'moneybox_theme_v1';

  const CHECK_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 8.5 6.5 12 13 4.5"/></svg>';

  let config = { currency: '₱', target: 32000, drop: 20 };
  let totalDrops = Math.ceil(config.target / config.drop);
  let totalBlocks = Math.ceil(totalDrops / BLOCK_SIZE);
  let checked = new Uint8Array(totalDrops);
  let blockDates = {};
  let activityLog = [];
  let undoStack = [];
  const MAX_ACTIVITY = 50;
  let currentFilter = 'all';
  let currentActivityFilter = 'all';
  let hasSavedGoal = false;

  const gridEl = document.getElementById('blocks-grid');
  const jumpSelect = document.getElementById('jump-block');
  const deductBtn = document.getElementById('btn-deduct-1');
  const dashDeductBtn = document.getElementById('dash-deduct-1');
  const undoBtn = document.getElementById('btn-undo');
  const dashUndoBtn = document.getElementById('dash-undo');
  const toastContainer = document.getElementById('toast-container');
  const saveNote = document.getElementById('save-note');
  const resetModal = document.getElementById('reset-modal');
  const installAppBtn = document.getElementById('btn-install-app');
  const installModal = document.getElementById('install-modal');
  const installSteps = document.getElementById('install-steps');
  const installCloseBtn = document.getElementById('btn-install-close');

  const inputCurrency = document.getElementById('input-currency');
  const inputTarget = document.getElementById('input-target');
  const inputDrop = document.getElementById('input-drop');
  const inputKeep = document.getElementById('input-keep-progress');
  const goalPreview = document.getElementById('goal-preview');
  const applyGoalBtn = document.getElementById('btn-goal-apply');

  const navDrawer = document.getElementById('nav-drawer');
  const drawerBackdrop = document.getElementById('drawer-backdrop');
  const menuOpenBtn = document.getElementById('btn-menu-open');
  const menuCloseBtn = document.getElementById('btn-menu-close');
  const topbarPageLabel = document.getElementById('topbar-page-label');
  const themeToggleBtn = document.getElementById('btn-theme-toggle');
  const PAGE_LABELS = { dashboard: 'Home', checklist: 'Checklist', activity: 'Activity', goal: 'Goal setup', settings: 'Settings' };

  function todayLabel() {
    return new Date().toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function timeStampLabel() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function formatMoney(n) {
    return config.currency + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  function dropValue(idx) {
    if (idx === totalDrops - 1) {
      const rem = config.target - (totalDrops - 1) * config.drop;
      return rem > 0 ? rem : config.drop;
    }
    return config.drop;
  }

  function cumulativeAt(dropNum) {
    if (dropNum >= totalDrops) return config.target;
    return dropNum * config.drop;
  }

  function blockBounds(b) {
    const start = (b - 1) * BLOCK_SIZE;
    const end = Math.min(start + BLOCK_SIZE, totalDrops);
    return { start, end, size: end - start };
  }

  function getMilestoneTargets() {
    return [0.25, 0.5, 0.75, 1.0].map(pct => ({
      pct: Math.round(pct * 100),
      amount: Math.round(config.target * pct)
    }));
  }

  function computeSaved(arr) {
    let sum = 0;
    for (let i = 0; i < totalDrops; i++) {
      if (arr[i]) sum += dropValue(i);
    }
    return sum;
  }

  function recalcDimensions() {
    totalDrops = Math.max(1, Math.ceil(config.target / config.drop));
    totalBlocks = Math.ceil(totalDrops / BLOCK_SIZE);
  }

  /* Theme */
  function applyTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    const themeMeta = document.getElementById('theme-color-meta');
    if (themeMeta) themeMeta.setAttribute('content', next === 'dark' ? '#141415' : '#f7f6f2');
    const label = next === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    themeToggleBtn.setAttribute('aria-label', label);
    themeToggleBtn.title = label;
  }

  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    applyTheme(savedTheme === 'dark' ? 'dark' : 'light');
  } catch (err) {
    applyTheme('light');
  }

  themeToggleBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (err) {}
  });

  /* Drawer */
  function openDrawer() {
    navDrawer.classList.add('open');
    drawerBackdrop.classList.add('open');
    menuOpenBtn.setAttribute('aria-expanded', 'true');
    menuCloseBtn.focus();
  }

  function closeDrawer(restoreFocus) {
    navDrawer.classList.remove('open');
    drawerBackdrop.classList.remove('open');
    menuOpenBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuOpenBtn.focus();
  }

  menuOpenBtn.addEventListener('click', openDrawer);
  menuCloseBtn.addEventListener('click', () => closeDrawer(true));
  drawerBackdrop.addEventListener('click', () => closeDrawer(true));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (resetModal.classList.contains('open')) {
      resetModal.classList.remove('open');
      document.getElementById('btn-reset').focus();
    } else if (installModal && installModal.classList.contains('open')) {
      installModal.classList.remove('open');
      menuOpenBtn.focus();
    } else if (navDrawer.classList.contains('open')) {
      closeDrawer(true);
    }
  });

  let navTransitionToken = 0;
  let currentPageId = null;

  function syncTabIndicator(group, instant) {
    if (!group) return;
    const active = group.querySelector('.tab-btn.active');
    if (!active || active.offsetWidth === 0) return;
    let ind = group.querySelector('.tab-indicator');
    if (!ind) {
      ind = document.createElement('span');
      ind.className = 'tab-indicator';
      ind.setAttribute('aria-hidden', 'true');
      group.insertBefore(ind, group.firstChild);
      group.classList.add('has-indicator');
      instant = true;
    }
    if (instant) {
      const prevTransition = ind.style.transition;
      ind.style.transition = 'none';
      ind.style.width = active.offsetWidth + 'px';
      ind.style.transform = 'translateX(' + active.offsetLeft + 'px)';
      void ind.offsetWidth;
      ind.style.transition = prevTransition;
    } else {
      ind.style.width = active.offsetWidth + 'px';
      ind.style.transform = 'translateX(' + active.offsetLeft + 'px)';
    }
  }

  function syncAllTabIndicators(instant) {
    document.querySelectorAll('.tab-group').forEach((g) => syncTabIndicator(g, instant));
  }

  window.addEventListener('resize', () => syncAllTabIndicators(true));

  function navigateTo(pageId, immediate) {
    closeDrawer();
    const target = document.getElementById('page-' + pageId);
    if (!target) return;

    document.querySelectorAll('.nav-btn').forEach(btn => {
      const active = btn.dataset.page === pageId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const nextLabel = PAGE_LABELS[pageId] || 'Home';
    if (topbarPageLabel.textContent !== nextLabel) {
      topbarPageLabel.textContent = nextLabel;
      if (!immediate) {
        topbarPageLabel.classList.remove('swap');
        void topbarPageLabel.offsetWidth;
        topbarPageLabel.classList.add('swap');
      }
    }

    if (pageId === 'goal') {
      inputCurrency.value = config.currency;
      inputTarget.value = hasSavedGoal ? config.target : 0;
      inputDrop.value = config.drop;
      updateGoalPreview();
    }

    if (currentPageId === pageId && target.classList.contains('active')) {
      syncAllTabIndicators(true);
      return;
    }

    const token = ++navTransitionToken;
    const activePage = document.querySelector('.page.active');
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const showTarget = () => {
      if (token !== navTransitionToken) return;
      document.querySelectorAll('.page').forEach(p => {
        p.classList.remove('leaving');
        p.classList.toggle('active', p === target);
      });
      currentPageId = pageId;
      if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: immediate || reduced ? 'instant' : 'smooth' });
      }
      requestAnimationFrame(() => syncAllTabIndicators(true));
    };

    if (immediate || reduced || !activePage || activePage === target) {
      showTarget();
      return;
    }

    document.querySelectorAll('.page.leaving').forEach(p => p.classList.remove('leaving'));
    activePage.classList.remove('active');
    activePage.classList.add('leaving');
    setTimeout(showTarget, 130);
  }

  /* Persistence */
  function loadState() {
    try {
      let raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      hasSavedGoal = true;

      if (data.config && data.config.target > 0 && data.config.drop > 0) {
        config = {
          currency: typeof data.config.currency === 'string' && data.config.currency ? data.config.currency : '₱',
          target: Number(data.config.target),
          drop: Number(data.config.drop)
        };
      }
      recalcDimensions();
      checked = new Uint8Array(totalDrops);

      if (typeof data.bits === 'string') {
        const len = Math.min(data.bits.length, totalDrops);
        for (let i = 0; i < len; i++) checked[i] = data.bits[i] === '1' ? 1 : 0;
      }
      if (data.blockDates && typeof data.blockDates === 'object') blockDates = data.blockDates;
      if (Array.isArray(data.activityLog)) activityLog = data.activityLog.slice(0, MAX_ACTIVITY);
    } catch (err) {
      saveNote.textContent = 'Session only';
    }
  }

  function saveState() {
    hasSavedGoal = true;
    try {
      let bits = '';
      for (let i = 0; i < totalDrops; i++) bits += checked[i] ? '1' : '0';
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        config,
        bits,
        blockDates,
        activityLog,
        updatedAt: new Date().toISOString()
      }));
      saveNote.textContent = 'Saved ' + timeStampLabel();
    } catch (err) {
      saveNote.textContent = 'Session only';
    }
  }

  function logActivity(label, kind) {
    activityLog.unshift({
      label,
      kind: kind || 'neutral',
      time: todayLabel() + ' · ' + timeStampLabel()
    });
    if (activityLog.length > MAX_ACTIVITY) activityLog.length = MAX_ACTIVITY;
    renderActivity();
  }

  function renderActivity() {
    const dashWrap = document.getElementById('dash-activity-cards');
    const list = document.getElementById('activity-list');
    const countEl = document.getElementById('activity-count');
    const clearBtn = document.getElementById('btn-clear-activity');

    if (clearBtn) clearBtn.disabled = activityLog.length === 0;

    // Dashboard: display only 3 most recent activity cards
    if (dashWrap) {
      dashWrap.innerHTML = '';
      if (!activityLog.length) {
        const p = document.createElement('p');
        p.className = 'activity-empty';
        p.textContent = 'No drops recorded yet';
        dashWrap.appendChild(p);
      } else {
        activityLog.slice(0, 3).forEach(item => {
          const card = document.createElement('div');
          card.className = 'activity-mini-card';
          const cls = item.kind === 'plus' ? 'act-label plus' : (item.kind === 'minus' ? 'act-label minus' : 'act-label');
          card.innerHTML = '<span class="' + cls + '"></span><span class="act-time"></span>';
          card.firstChild.textContent = item.label;
          card.lastChild.textContent = item.time;
          dashWrap.appendChild(card);
        });
      }
    }

    // Activity page: full filtered log
    if (list) {
      list.innerHTML = '';
      const filtered = currentActivityFilter === 'all'
        ? activityLog
        : activityLog.filter(item => item.kind === currentActivityFilter);
      if (countEl) {
        countEl.textContent = filtered.length + ' ' + (filtered.length === 1 ? 'entry' : 'entries');
      }
      if (!filtered.length) {
        const p = document.createElement('p');
        p.className = 'activity-empty';
        p.textContent = activityLog.length ? 'No matching activity entries' : 'No drops recorded yet';
        list.appendChild(p);
      } else {
        filtered.forEach(item => {
          const li = document.createElement('li');
          li.className = 'activity-item';
          const cls = item.kind === 'plus' ? 'act-label plus' : (item.kind === 'minus' ? 'act-label minus' : 'act-label');
          li.innerHTML = '<span class="' + cls + '"></span><span class="act-time"></span>';
          li.firstChild.textContent = item.label;
          li.lastChild.textContent = item.time;
          list.appendChild(li);
        });
      }
    }
  }

  function showToast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    toastContainer.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 2200);
  }

  function burstConfetti() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.getElementById('confetti-canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width = window.innerWidth;
    const h = canvas.height = window.innerHeight;
    const colors = ['#1b5e3c', '#4cc38a', '#d4d0c5', '#85858b'];
    const pieces = Array.from({ length: 64 }, () => ({
      x: w * 0.5 + (Math.random() - 0.5) * 180,
      y: h * 0.25,
      vx: (Math.random() - 0.5) * 8,
      vy: -Math.random() * 7 - 2,
      size: 4 + Math.random() * 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.2,
      life: 1
    }));
    let frame = 0;
    function tick() {
      frame++;
      ctx.clearRect(0, 0, w, h);
      let alive = false;
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22;
        p.rot += p.vr;
        p.life -= 0.012;
        if (p.life > 0 && p.y < h + 20) {
          alive = true;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
          ctx.restore();
        }
      }
      if (alive && frame < 130) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    }
    requestAnimationFrame(tick);
  }

  function countChecked() {
    let total = 0;
    for (let i = 0; i < totalDrops; i++) total += checked[i];
    return total;
  }

  function countBlock(b) {
    const { start, end } = blockBounds(b);
    let c = 0;
    for (let i = start; i < end; i++) c += checked[i];
    return c;
  }

  function blockValueSum(b) {
    const { start, end } = blockBounds(b);
    let sum = 0;
    for (let i = start; i < end; i++) if (checked[i]) sum += dropValue(i);
    return sum;
  }

  function isBlockLocked(b) {
    if (b <= 1) return false;
    const prev = blockBounds(b - 1);
    return countBlock(b - 1) < prev.size;
  }

  function syncBlockDate(b) {
    const { size } = blockBounds(b);
    const cnt = countBlock(b);
    if (cnt === size && !blockDates[b]) blockDates[b] = todayLabel();
    else if (cnt < size && blockDates[b]) delete blockDates[b];
  }

  function checkMilestones(prevSaved, newSaved) {
    for (const ms of getMilestoneTargets()) {
      if (prevSaved < ms.amount && newSaved >= ms.amount) {
        const msg = ms.pct === 100
          ? 'Goal reached — ' + formatMoney(config.target)
          : ms.pct + '% milestone reached — ' + formatMoney(ms.amount);
        showToast(msg);
        if (ms.pct === 100) burstConfetti();
      }
    }
  }

  function updateConfigChrome() {
    document.title = formatMoney(config.target) + ' — Moneybox';
    document.getElementById('sidebar-target').textContent = formatMoney(config.target) + ' target';
    document.getElementById('dash-title').textContent = formatMoney(config.target) + ' moneybox';
    document.getElementById('dash-subtitle').textContent =
      totalDrops.toLocaleString('en-US') + ' drops at ' + formatMoney(config.drop) + ' each';
    document.getElementById('checklist-subtitle').textContent =
      'Select a square to record a ' + formatMoney(config.drop) + ' drop — complete each block to unlock the next';
    document.getElementById('stat-target-sub').textContent = 'of ' + formatMoney(config.target);
    document.getElementById('stat-total-drops-sub').textContent = 'of ' + totalDrops.toLocaleString('en-US') + ' boxes';
    document.getElementById('btn-add-1').textContent = '+1 drop (' + formatMoney(config.drop) + ')';
    document.getElementById('dash-add-1').textContent = '+1 drop (' + formatMoney(config.drop) + ')';
    document.getElementById('btn-add-5').textContent = '+5 (' + formatMoney(config.drop * 5) + ')';
    document.getElementById('btn-add-10').textContent = '+10 (' + formatMoney(config.drop * 10) + ')';
    document.getElementById('dash-add-5').textContent = '+5 (' + formatMoney(config.drop * 5) + ')';
    document.getElementById('dash-add-10').textContent = '+10 (' + formatMoney(config.drop * 10) + ')';
    deductBtn.textContent = '−1 drop (−' + formatMoney(config.drop) + ')';
    dashDeductBtn.textContent = '−1 drop';
    document.getElementById('tab-all').textContent = 'All (' + totalBlocks + ')';
    document.getElementById('progress-bar-role').setAttribute('aria-valuemax', String(totalDrops));

    const msRow = document.getElementById('milestones-row');
    msRow.innerHTML = '';
    getMilestoneTargets().forEach((ms, idx) => {
      const div = document.createElement('div');
      div.className = 'milestone-cell';
      div.id = 'ms-' + idx;
      div.innerHTML = '<strong>' + ms.pct + '%</strong><span>' + formatMoney(ms.amount) + '</span>';
      msRow.appendChild(div);
    });
  }

  function applyChanges(changes, toastMsg, logKind) {
    if (!changes.length) return;
    const prevSaved = computeSaved(checked);
    const touchedBlocks = new Set();

    for (const ch of changes) {
      checked[ch.idx] = ch.next;
      touchedBlocks.add(Math.floor(ch.idx / BLOCK_SIZE) + 1);
    }
    undoStack.push(changes);
    if (undoStack.length > 40) undoStack.shift();

    touchedBlocks.forEach(syncBlockDate);
    const newSaved = computeSaved(checked);

    if (toastMsg) logActivity(toastMsg, logKind);
    saveState();
    updateStats();
    for (let b = 1; b <= totalBlocks; b++) updateBlockUI(b);
    if (currentFilter !== 'all') renderBlocks();

    if (toastMsg) showToast(toastMsg);
    checkMilestones(prevSaved, newSaved);
    const noUndo = undoStack.length === 0;
    undoBtn.disabled = noUndo;
    dashUndoBtn.disabled = noUndo;
  }

  function addNextDrops(count) {
    const changes = [];
    let addedValue = 0;
    for (let i = 0; i < totalDrops && changes.length < count; i++) {
      if (!checked[i]) {
        changes.push({ idx: i, prev: 0, next: 1 });
        addedValue += dropValue(i);
      }
    }
    if (!changes.length) {
      showToast('All drops are checked');
      return;
    }
    applyChanges(
      changes,
      '+' + changes.length + ' drop' + (changes.length > 1 ? 's' : '') + ' (' + formatMoney(addedValue) + ')',
      'plus'
    );
  }

  function deductLastDrops(count) {
    const changes = [];
    let removedValue = 0;
    for (let i = totalDrops - 1; i >= 0 && changes.length < count; i--) {
      if (checked[i]) {
        changes.push({ idx: i, prev: 1, next: 0 });
        removedValue += dropValue(i);
      }
    }
    if (!changes.length) {
      showToast('No drops to deduct');
      return;
    }
    applyChanges(
      changes,
      '−' + changes.length + ' drop' + (changes.length > 1 ? 's' : '') + ' (−' + formatMoney(removedValue) + ')',
      'minus'
    );
  }

  function undoLast() {
    if (!undoStack.length) return;
    const batch = undoStack.pop();
    const touchedBlocks = new Set();
    for (const ch of batch) {
      checked[ch.idx] = ch.prev;
      touchedBlocks.add(Math.floor(ch.idx / BLOCK_SIZE) + 1);
    }
    touchedBlocks.forEach(syncBlockDate);
    logActivity('Undid ' + batch.length + ' box' + (batch.length > 1 ? 'es' : ''), 'neutral');
    saveState();
    updateStats();
    for (let b = 1; b <= totalBlocks; b++) updateBlockUI(b);
    if (currentFilter !== 'all') renderBlocks();
    const noUndo = undoStack.length === 0;
    undoBtn.disabled = noUndo;
    dashUndoBtn.disabled = noUndo;
    showToast('Undid last change');
  }

  function populateJumpSelect() {
    jumpSelect.innerHTML = '<option value="">Jump to block</option>';
    for (let b = 1; b <= totalBlocks; b++) {
      const { end } = blockBounds(b);
      const opt = document.createElement('option');
      opt.value = 'block-' + b;
      opt.textContent = 'Block ' + b + ' (' + formatMoney(cumulativeAt(end)) + ')';
      jumpSelect.appendChild(opt);
    }
  }

  let statsInitialized = false;

  function triggerAnim(el, cls, durationMs) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    clearTimeout(el._animTimer);
    el._animTimer = setTimeout(() => el.classList.remove(cls), durationMs);
  }

  function setKpiText(id, value) {
    const el = document.getElementById(id);
    if (!el) return;
    const changed = statsInitialized && el.textContent !== value;
    el.textContent = value;
    if (changed) triggerAnim(el, 'bump', 280);
  }

  function updateStats() {
    const total = countChecked();
    const saved = computeSaved(checked);
    const remDrops = totalDrops - total;
    const remMoney = Math.max(0, config.target - saved);
    const ratio = config.target > 0 ? Math.min(1, saved / config.target) : 0;
    const pctInt = Math.round(ratio * 100);

    let blocksDone = 0;
    let nextBlock = totalBlocks;
    let foundNext = false;
    for (let b = 1; b <= totalBlocks; b++) {
      const { size } = blockBounds(b);
      if (countBlock(b) === size) {
        blocksDone++;
      } else if (!foundNext) {
        nextBlock = b;
        foundNext = true;
      }
    }

    setKpiText('stat-saved', formatMoney(saved));
    setKpiText('stat-drops', total.toLocaleString('en-US'));
    setKpiText('stat-remaining', formatMoney(remMoney));
    document.getElementById('stat-remaining-drops').textContent = remDrops.toLocaleString('en-US') + ' drops left';
    setKpiText('stat-blocks-done', blocksDone + ' / ' + totalBlocks);
    document.getElementById('stat-percent').textContent = pctInt + '% complete';
    statsInitialized = true;
    document.getElementById('progress-label').textContent =
      total.toLocaleString('en-US') + ' / ' + totalDrops.toLocaleString('en-US');
    document.getElementById('progress-pct').textContent = pctInt + '%';
    document.getElementById('progress-fill').style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    document.getElementById('progress-bar-role').setAttribute('aria-valuenow', String(total));

    const summary = document.getElementById('dash-summary-line');
    if (total === 0) summary.textContent = 'No drops logged yet';
    else if (remDrops === 0) summary.textContent = 'Target reached';
    else summary.textContent = formatMoney(remMoney) + ' left vs goal';

    const nb = blockBounds(nextBlock);
    const nbCnt = countBlock(nextBlock);
    document.getElementById('next-block-title').textContent =
      remDrops === 0 ? 'All blocks complete' : 'Block ' + nextBlock + ' · ' + formatMoney(cumulativeAt(nb.end));
    document.getElementById('next-block-sub').textContent =
      pad3(nbCnt) + ' / ' + pad3(nb.size) + ' checked';

    deductBtn.disabled = total === 0;
    dashDeductBtn.disabled = total === 0;

    getMilestoneTargets().forEach((ms, idx) => {
      const cell = document.getElementById('ms-' + idx);
      if (cell) cell.classList.toggle('reached', saved >= ms.amount);
    });
  }

  function updateBlockUI(b) {
    const card = document.getElementById('block-' + b);
    if (!card) return;
    const { start, end, size } = blockBounds(b);
    const cnt = countBlock(b);
    const wasDone = card.classList.contains('completed');
    const isDone = cnt === size;
    const locked = isBlockLocked(b);

    card.classList.toggle('completed', isDone);
    card.classList.toggle('locked', locked);
    if (isDone && !wasDone) {
      triggerAnim(card, 'just-completed', 640);
    }
    card.querySelector('.block-count').textContent = pad3(cnt) + ' / ' + pad3(size);
    card.querySelector('.block-mini-fill').style.transform = 'scaleX(' + (cnt / size).toFixed(4) + ')';

    const doneBadge = card.querySelector('.tag-done');
    if (doneBadge) doneBadge.style.display = isDone ? 'inline-block' : 'none';
    const lockedBadge = card.querySelector('.tag-locked');
    if (lockedBadge) lockedBadge.style.display = (locked && !isDone) ? 'inline-block' : 'none';

    const dateEl = card.querySelector('.block-date');
    if (dateEl) {
      if (locked && cnt === 0) {
        dateEl.textContent = 'Complete block ' + (b - 1) + ' first';
      } else {
        dateEl.textContent = blockDates[b]
          ? 'Completed ' + blockDates[b]
          : formatMoney(blockValueSum(b)) + ' in block';
      }
    }

    const fillBtn = card.querySelector('.btn-fill-block');
    const clearBtn = card.querySelector('.btn-clear-block');
    if (fillBtn) fillBtn.disabled = isDone || locked;
    if (clearBtn) clearBtn.disabled = cnt === 0;

    const newlyChecked = [];
    for (let i = start; i < end; i++) {
      const btn = card.querySelector('[data-idx="' + i + '"]');
      if (btn) {
        const wasOn = btn.classList.contains('checked');
        const on = checked[i] === 1;
        btn.classList.toggle('checked', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.disabled = locked && !on;
        btn.setAttribute('aria-disabled', (locked && !on) ? 'true' : 'false');
        if (on && !wasOn) newlyChecked.push(btn);
      }
    }
    if (newlyChecked.length > 0 && newlyChecked.length <= 25) {
      newlyChecked.forEach((btn) => {
        btn.classList.remove('pop');
        btn.classList.add('pop');
        clearTimeout(btn._popTimer);
        btn._popTimer = setTimeout(() => btn.classList.remove('pop'), 260);
      });
    }
  }

  function makeDropButton(idx, locked) {
    const val = dropValue(idx);
    const isRem = val !== config.drop;
    const dropNum = idx + 1;
    const cum = cumulativeAt(dropNum);
    const on = checked[idx] === 1;
    const isDisabled = Boolean(locked && !on);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'drop-box' + (on ? ' checked' : '') + (isRem ? ' remainder-box' : '');
    btn.dataset.idx = String(idx);
    btn.disabled = isDisabled;
    btn.setAttribute('aria-disabled', isDisabled ? 'true' : 'false');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', 'Drop ' + dropNum + ', ' + formatMoney(val) + ', ' + formatMoney(cum) + ' total');
    btn.title = '#' + dropNum + ' · ' + formatMoney(val) + (isRem ? ' (remainder)' : '') + ' · ' + formatMoney(cum);
    btn.innerHTML = CHECK_SVG;
    return btn;
  }

  function buildBlockCard(b) {
    const { start, end, size } = blockBounds(b);
    const cnt = countBlock(b);
    const isDone = cnt === size;
    const locked = isBlockLocked(b);
    const targetCumulative = formatMoney(cumulativeAt(end));

    const card = document.createElement('section');
    card.className = 'block-card' + (isDone ? ' completed' : '') + (locked ? ' locked' : '');
    card.id = 'block-' + b;

    const header = document.createElement('div');
    header.className = 'block-header';
    header.innerHTML =
      '<div>' +
        '<div class="block-title">' +
          'Block ' + b + ' · ' + targetCumulative +
          ' <span class="tag-quiet tag-done" style="display:' + (isDone ? 'inline-block' : 'none') + '">Done</span>' +
          ' <span class="tag-quiet tag-locked" style="display:' + (locked && !isDone ? 'inline-block' : 'none') + '">Locked</span>' +
        '</div>' +
        '<div class="block-sub">#' + pad3(start + 1) + '–' + pad3(end) + '</div>' +
      '</div>' +
      '<div class="block-count">' + pad3(cnt) + ' / ' + pad3(size) + '</div>';
    card.appendChild(header);

    const mini = document.createElement('div');
    mini.className = 'block-mini-bar';
    mini.innerHTML = '<div class="block-mini-fill" style="transform:scaleX(' + (cnt / size).toFixed(4) + ')"></div>';
    card.appendChild(mini);

    if (size === BLOCK_SIZE) {
      const quad = document.createElement('div');
      quad.className = 'quad-container';
      const qStarts = [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9]];
      for (let rowHalf = 0; rowHalf < 2; rowHalf++) {
        for (let colHalf = 0; colHalf < 2; colHalf++) {
          const sg = document.createElement('div');
          sg.className = 'subgrid';
          for (let r = 0; r < 5; r++) {
            const rowOffset = (rowHalf * 5 + r) * 10;
            for (let c = 0; c < 5; c++) {
              sg.appendChild(makeDropButton(start + rowOffset + qStarts[colHalf][c], locked));
            }
          }
          quad.appendChild(sg);
        }
      }
      card.appendChild(quad);
    } else {
      const pg = document.createElement('div');
      pg.className = 'partial-grid';
      for (let i = start; i < end; i++) pg.appendChild(makeDropButton(i, locked));
      card.appendChild(pg);
    }

    const footerText = (locked && cnt === 0)
      ? 'Complete block ' + (b - 1) + ' first'
      : (blockDates[b] ? 'Completed ' + blockDates[b] : formatMoney(blockValueSum(b)) + ' in block');

    const footer = document.createElement('div');
    footer.className = 'block-footer';
    footer.innerHTML =
      '<span class="block-date">' + footerText + '</span>' +
      '<div class="block-actions">' +
        '<button type="button" class="btn btn-sm btn-fill-block" data-block="' + b + '"' + ((isDone || locked) ? ' disabled' : '') + '>Fill ' + size + '</button>' +
        '<button type="button" class="btn btn-sm btn-clear-block" data-block="' + b + '"' + (cnt === 0 ? ' disabled' : '') + '>Clear</button>' +
      '</div>';
    card.appendChild(footer);

    return card;
  }

  function renderBlocks() {
    gridEl.innerHTML = '';
    let shown = 0;
    for (let b = 1; b <= totalBlocks; b++) {
      const { size } = blockBounds(b);
      const cnt = countBlock(b);
      const isDone = cnt === size;
      if (currentFilter === 'active' && isDone) continue;
      if (currentFilter === 'done' && !isDone) continue;
      gridEl.appendChild(buildBlockCard(b));
      shown++;
    }
    if (shown === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML =
        '<p>' + (currentFilter === 'done' ? 'No completed blocks yet' : 'Every block is complete') + '</p>' +
        '<button type="button" class="btn btn-primary" id="btn-show-all">Show all blocks</button>';
      gridEl.appendChild(empty);
      document.getElementById('btn-show-all').addEventListener('click', () => setFilter('all'));
    }
  }

  function setFilter(filter) {
    currentFilter = filter;
    const buttons = document.querySelectorAll('.tab-btn[data-filter]');
    let group = null;
    buttons.forEach(btn => {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      if (!group) group = btn.closest('.tab-group');
    });
    syncTabIndicator(group, false);
    renderBlocks();
    triggerAnim(gridEl, 'filter-swap', 260);
  }

  function updateGoalPreview() {
    const cur = inputCurrency.value || '₱';
    const t = Number(inputTarget.value);
    const d = Number(inputDrop.value);
    const fmt = (n) => cur + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

    if (t === 0 && Number.isFinite(d) && d > 0) {
      goalPreview.className = 'preview-box';
      goalPreview.textContent = 'Enter a target amount or choose a preset above';
      applyGoalBtn.disabled = true;
      return;
    }
    if (!Number.isFinite(t) || !Number.isFinite(d) || t <= 0 || d <= 0) {
      goalPreview.className = 'preview-box error';
      goalPreview.textContent = 'Target and drop amount must both be greater than 0';
      applyGoalBtn.disabled = true;
      return;
    }
    if (d > t) {
      goalPreview.className = 'preview-box error';
      goalPreview.textContent = 'Drop amount must be less than or equal to the target';
      applyGoalBtn.disabled = true;
      return;
    }
    const drops = Math.ceil(t / d);
    if (drops > MAX_DROPS) {
      goalPreview.className = 'preview-box error';
      goalPreview.textContent = drops.toLocaleString('en-US') + ' boxes exceeds the ' + MAX_DROPS.toLocaleString('en-US') + ' limit';
      applyGoalBtn.disabled = true;
      return;
    }
    const blocks = Math.ceil(drops / BLOCK_SIZE);
    const rem = t - (drops - 1) * d;
    const hasRem = rem !== d;

    goalPreview.className = 'preview-box';
    goalPreview.innerHTML =
      '<strong>' + fmt(t) + ' ÷ ' + fmt(d) + ' = ' + drops.toLocaleString('en-US') + ' drop' + (drops > 1 ? 's' : '') + '</strong>' +
      ' across ' + blocks + ' block' + (blocks > 1 ? 's' : '') +
      (hasRem ? ' (last dashed box: ' + fmt(rem) + ')' : '');
    applyGoalBtn.disabled = false;
  }

  function applyNewGoal() {
    const cur = inputCurrency.value || '₱';
    const t = Number(inputTarget.value);
    const d = Number(inputDrop.value);
    if (!Number.isFinite(t) || !Number.isFinite(d) || t <= 0 || d <= 0 || d > t) return;
    const newDrops = Math.ceil(t / d);
    if (newDrops > MAX_DROPS) return;

    const keepProgress = inputKeep.checked && hasSavedGoal;
    const oldChecked = checked;

    config = { currency: cur, target: t, drop: d };
    recalcDimensions();
    checked = new Uint8Array(totalDrops);

    if (keepProgress) {
      const copyLen = Math.min(oldChecked.length, totalDrops);
      for (let i = 0; i < copyLen; i++) checked[i] = oldChecked[i];
    }

    blockDates = {};
    for (let b = 1; b <= totalBlocks; b++) syncBlockDate(b);
    undoStack = [];
    undoBtn.disabled = true;
    dashUndoBtn.disabled = true;

    logActivity('Goal set to ' + formatMoney(config.target) + ' (' + formatMoney(config.drop) + '/drop)', 'neutral');
    saveState();
    updateConfigChrome();
    populateJumpSelect();
    updateStats();
    setFilter('all');
    document.body.classList.remove('onboarding');
    document.getElementById('goal-page-heading').textContent = 'Goal setup';
    document.getElementById('goal-page-sub').textContent = 'Choose a target amount and drop value to build the checklist';
    applyGoalBtn.textContent = 'Generate checklist';
    navigateTo('dashboard');
    showToast('Checklist ready — ' + totalDrops.toLocaleString('en-US') + ' drops');
  }

  /* Navigation listeners */
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.page));
  });
  document.getElementById('dash-open-checklist').addEventListener('click', () => navigateTo('checklist'));
  document.getElementById('dash-go-goal').addEventListener('click', () => navigateTo('goal'));

  /* Grid event delegation */
  gridEl.addEventListener('click', (e) => {
    const dropBtn = e.target.closest('.drop-box');
    if (dropBtn) {
      const idx = Number(dropBtn.dataset.idx);
      const b = Math.floor(idx / BLOCK_SIZE) + 1;
      const prev = checked[idx];
      const next = prev ? 0 : 1;
      if (next === 1 && isBlockLocked(b)) {
        showToast('Complete block ' + (b - 1) + ' first');
        return;
      }
      const val = dropValue(idx);
      applyChanges(
        [{ idx, prev, next }],
        (next ? 'Checked #' : 'Unchecked #') + (idx + 1) + ' (' + (next ? '+' : '−') + formatMoney(val) + ')',
        next ? 'plus' : 'minus'
      );
      return;
    }
    const fillBtn = e.target.closest('.btn-fill-block');
    if (fillBtn) {
      const b = Number(fillBtn.dataset.block);
      if (isBlockLocked(b)) {
        showToast('Complete block ' + (b - 1) + ' first');
        return;
      }
      const { start, end } = blockBounds(b);
      const changes = [];
      let valSum = 0;
      for (let i = start; i < end; i++) {
        if (!checked[i]) {
          changes.push({ idx: i, prev: 0, next: 1 });
          valSum += dropValue(i);
        }
      }
      applyChanges(changes, 'Filled block ' + b + ' (+' + formatMoney(valSum) + ')', 'plus');
      return;
    }
    const clearBtn = e.target.closest('.btn-clear-block');
    if (clearBtn) {
      const b = Number(clearBtn.dataset.block);
      const { start, end } = blockBounds(b);
      const changes = [];
      for (let i = start; i < end; i++) {
        if (checked[i]) changes.push({ idx: i, prev: 1, next: 0 });
      }
      applyChanges(changes, 'Cleared block ' + b, 'minus');
    }
  });

  /* Goal setup events */
  applyGoalBtn.addEventListener('click', applyNewGoal);
  document.getElementById('btn-goal-cancel').addEventListener('click', () => navigateTo('dashboard'));
  inputCurrency.addEventListener('change', updateGoalPreview);
  inputTarget.addEventListener('input', updateGoalPreview);
  inputDrop.addEventListener('input', updateGoalPreview);

  document.getElementById('target-presets').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-target]');
    if (!chip) return;
    inputTarget.value = chip.dataset.target;
    updateGoalPreview();
  });
  document.getElementById('drop-presets').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-drop]');
    if (!chip) return;
    inputDrop.value = chip.dataset.drop;
    updateGoalPreview();
  });

  /* Quick actions */
  document.getElementById('btn-add-1').addEventListener('click', () => addNextDrops(1));
  document.getElementById('dash-add-1').addEventListener('click', () => addNextDrops(1));
  document.getElementById('btn-add-5').addEventListener('click', () => addNextDrops(5));
  document.getElementById('dash-add-5').addEventListener('click', () => addNextDrops(5));
  document.getElementById('btn-add-10').addEventListener('click', () => addNextDrops(10));
  document.getElementById('dash-add-10').addEventListener('click', () => addNextDrops(10));
  deductBtn.addEventListener('click', () => deductLastDrops(1));
  dashDeductBtn.addEventListener('click', () => deductLastDrops(1));
  undoBtn.addEventListener('click', undoLast);
  dashUndoBtn.addEventListener('click', undoLast);

  document.querySelectorAll('.tab-btn[data-filter]').forEach(btn => {
    btn.addEventListener('click', () => setFilter(btn.dataset.filter));
  });

  document.querySelectorAll('.tab-btn[data-act-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      currentActivityFilter = btn.dataset.actFilter;
      let group = null;
      document.querySelectorAll('.tab-btn[data-act-filter]').forEach(b => {
        const active = b.dataset.actFilter === currentActivityFilter;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
        if (!group) group = b.closest('.tab-group');
      });
      syncTabIndicator(group, false);
      renderActivity();
      triggerAnim(document.getElementById('activity-list'), 'filter-swap', 260);
    });
  });

  document.getElementById('dash-open-activity').addEventListener('click', () => navigateTo('activity'));

  document.getElementById('btn-clear-activity').addEventListener('click', () => {
    if (!activityLog.length) return;
    activityLog = [];
    saveState();
    renderActivity();
    showToast('Activity history cleared');
  });

  jumpSelect.addEventListener('change', () => {
    const id = jumpSelect.value;
    if (!id) return;
    if (currentFilter !== 'all') setFilter('all');
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    jumpSelect.value = '';
  });

  /* Settings: export, import, print, reset */
  document.getElementById('btn-export').addEventListener('click', () => {
    let bits = '';
    for (let i = 0; i < totalDrops; i++) bits += checked[i] ? '1' : '0';
    const payload = JSON.stringify({
      app: 'moneybox_custom',
      version: 4,
      exportedAt: new Date().toISOString(),
      config,
      bits,
      blockDates,
      activityLog
    }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'moneybox-' + config.target + '-backup.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Backup downloaded');
  });

  const importInput = document.getElementById('import-file');
  document.getElementById('btn-import').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', () => {
    const file = importInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (typeof data.bits !== 'string') {
          showToast('Invalid backup file');
          return;
        }
        config = (data.config && data.config.target > 0 && data.config.drop > 0)
          ? {
              currency: typeof data.config.currency === 'string' && data.config.currency ? data.config.currency : '₱',
              target: Number(data.config.target),
              drop: Number(data.config.drop)
            }
          : { currency: '₱', target: 32000, drop: 20 };
        recalcDimensions();
        checked = new Uint8Array(totalDrops);
        const len = Math.min(data.bits.length, totalDrops);
        for (let i = 0; i < len; i++) checked[i] = data.bits[i] === '1' ? 1 : 0;
        blockDates = (data.blockDates && typeof data.blockDates === 'object') ? data.blockDates : {};
        activityLog = Array.isArray(data.activityLog) ? data.activityLog.slice(0, MAX_ACTIVITY) : [];
        undoStack = [];
        undoBtn.disabled = true;
        dashUndoBtn.disabled = true;
        saveState();
        updateConfigChrome();
        populateJumpSelect();
        updateStats();
        renderActivity();
        setFilter('all');
        showToast('Backup restored');
      } catch (err) {
        showToast('Could not read backup file');
      }
    };
    reader.readAsText(file);
    importInput.value = '';
  });

  document.getElementById('btn-print').addEventListener('click', () => {
    navigateTo('checklist');
    setTimeout(() => window.print(), 120);
  });

  document.getElementById('btn-reset').addEventListener('click', () => { resetModal.classList.add('open'); document.getElementById('btn-reset-cancel').focus(); });
  document.getElementById('btn-reset-cancel').addEventListener('click', () => { resetModal.classList.remove('open'); document.getElementById('btn-reset').focus(); });
  resetModal.addEventListener('click', (e) => {
    if (e.target === resetModal) resetModal.classList.remove('open');
  });
  document.getElementById('btn-reset-confirm').addEventListener('click', () => {
    checked.fill(0);
    blockDates = {};
    activityLog = [];
    undoStack = [];
    undoBtn.disabled = true;
    dashUndoBtn.disabled = true;
    saveState();
    updateStats();
    renderActivity();
    renderBlocks();
    resetModal.classList.remove('open');
    showToast('All boxes cleared');
  });

  /* Init */
  loadState();
  recalcDimensions();
  updateConfigChrome();
  populateJumpSelect();
  updateStats();
  renderActivity();
  renderBlocks();

  if (!hasSavedGoal) {
    document.body.classList.add('onboarding');
    document.getElementById('goal-page-heading').textContent = 'Set moneybox goal';
    document.getElementById('goal-page-sub').textContent = 'Enter a target amount and drop value to build your checklist';
    applyGoalBtn.textContent = 'Start tracking';
    navigateTo('goal', true);
  } else {
    navigateTo('dashboard', true);
  }

  /* Install app button (nav drawer) */
  let deferredInstallPrompt = null;

  function isStandaloneApp() {
    return (
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  }

  function appendStep(parts) {
    const li = document.createElement('li');
    parts.forEach((part) => {
      if (typeof part === 'string') {
        li.appendChild(document.createTextNode(part));
      } else {
        const strong = document.createElement('strong');
        strong.textContent = part.bold;
        li.appendChild(strong);
      }
    });
    installSteps.appendChild(li);
  }

  function openInstallModal() {
    installSteps.innerHTML = '';
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);

    if (location.protocol === 'file:') {
      appendStep(['Open the hosted ', { bold: 'https://' }, ' version of Moneybox in your browser.']);
      appendStep(['Tap ', { bold: 'Install app' }, ' again to save it for offline use.']);
    } else if (isIOS) {
      appendStep(['Tap the ', { bold: 'Share' }, ' button in Safari.']);
      appendStep(['Scroll down and tap ', { bold: 'Add to Home Screen' }, '.']);
      appendStep(['Tap ', { bold: 'Add' }, ' to launch Moneybox offline like an app.']);
    } else if (isAndroid) {
      appendStep(['Open your browser menu (', { bold: '⋮' }, ').']);
      appendStep(['Tap ', { bold: 'Install app' }, ' or ', { bold: 'Add to Home screen' }, '.']);
      appendStep(['Confirm to keep Moneybox available offline.']);
    } else {
      appendStep(['Click the ', { bold: 'Install' }, ' icon in your browser address bar, or open the browser menu.']);
      appendStep(['Choose ', { bold: 'Install Moneybox' }, ' (or ', { bold: 'Add to Dock' }, ' on Safari).']);
      appendStep(['Open Moneybox anytime from your apps list, even offline.']);
    }

    installModal.classList.add('open');
    installCloseBtn.focus();
  }

  function updateInstallButtonVisibility() {
    if (!installAppBtn) return;
    installAppBtn.hidden = isStandaloneApp();
  }

  if (installAppBtn) {
    updateInstallButtonVisibility();

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallButtonVisibility();
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      installAppBtn.hidden = true;
      showToast('Moneybox installed');
    });

    installAppBtn.addEventListener('click', async () => {
      closeDrawer(false);
      if (deferredInstallPrompt) {
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = null;
        try {
          await promptEvent.prompt();
          const choice = await promptEvent.userChoice;
          if (choice && choice.outcome === 'accepted') {
            installAppBtn.hidden = true;
            showToast('Moneybox installed');
          }
        } catch (err) {
          openInstallModal();
        }
      } else {
        openInstallModal();
      }
    });
  }

  if (installCloseBtn && installModal) {
    installCloseBtn.addEventListener('click', () => {
      installModal.classList.remove('open');
      menuOpenBtn.focus();
    });
    installModal.addEventListener('click', (e) => {
      if (e.target === installModal) installModal.classList.remove('open');
    });
  }

  /* Offline PWA service worker */
  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1')
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              showToast('Update ready — reload to apply');
            }
          });
        });
      }).catch(() => {});
    });
  }

  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }
})();
  
