(function () {
  const BLOCK_SIZE = 100;
  const MAX_DROPS = 5000;
  const MAX_ACTIVITY = 500;
  const MAX_ACTIVITY_DATES = 1500;
  const SUPPORTED_CURRENCIES = ['₱', '$', '€', '£'];
  const STORAGE_KEY = 'moneybox_goals_v1';
  const LEGACY_CUSTOM_KEY = 'moneybox_custom_v2';
  const LEGACY_FIXED_KEY = 'moneybox_32000_v1';
  const THEME_KEY = 'moneybox_theme_v1';

  const CHECK_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 8.5 6.5 12 13 4.5"/></svg>';
  const PAGE_LABELS = {
    dashboard: 'Home',
    checklist: 'Checklist',
    goals: 'Goals',
    activity: 'Activity',
    goal: 'Goal setup',
    settings: 'Settings'
  };

  /* Multi-goal state */
  let goals = [];
  let activeGoalId = null;

  /* Active goal working state (synced to active goal object) */
  let config = { currency: '₱', target: 32000, drop: 20 };
  let totalDrops = Math.ceil(config.target / config.drop);
  let totalBlocks = Math.ceil(totalDrops / BLOCK_SIZE);
  let checked = new Uint8Array(totalDrops);
  let blockDates = {};
  let activityLog = [];
  let activityDates = [];
  let sequentialLock = true;
  let undoStack = [];

  let currentFilter = 'all';
  let currentActivityFilter = 'all';
  let currentGoalsFilter = 'active';
  let hasSavedGoal = false;
  let goalFormMode = 'edit'; // 'onboarding' | 'create' | 'edit'
  let pendingImportGoals = null;
  let pendingDeleteGoalId = null;
  let statsInitialized = false;
  let showFirstVisitTutorial = false;

  /* DOM refs */
  const gridEl = document.getElementById('blocks-grid');
  const goalsGridEl = document.getElementById('goals-grid');
  const jumpSelect = document.getElementById('jump-block');
  const fabAddBtn = document.getElementById('fab-add-1');
  const fabAdd5Btn = document.getElementById('fab-add-5');
  const fabAdd10Btn = document.getElementById('fab-add-10');
  const deductBtn = document.getElementById('fab-deduct-1');
  const fabUndoBtn = document.getElementById('fab-undo');
  const quickActionFab = document.getElementById('quick-action-fab');
  const quickActionToggle = document.getElementById('quick-action-toggle');
  const toastContainer = document.getElementById('toast-container');
  const saveNote = document.getElementById('save-note');

  const inputGoalName = document.getElementById('input-goal-name');
  const inputCurrency = document.getElementById('input-currency');
  const inputTarget = document.getElementById('input-target');
  const inputDrop = document.getElementById('input-drop');
  const inputTargetDate = document.getElementById('input-target-date');
  const inputSeqLock = document.getElementById('input-seq-lock');
  const inputKeep = document.getElementById('input-keep-progress');
  const settingSeqLock = document.getElementById('setting-seq-lock');
  const goalPreview = document.getElementById('goal-preview');
  const applyGoalBtn = document.getElementById('btn-goal-apply');

  const navDrawer = document.getElementById('nav-drawer');
  const drawerBackdrop = document.getElementById('drawer-backdrop');
  const menuOpenBtn = document.getElementById('btn-menu-open');
  const menuCloseBtn = document.getElementById('btn-menu-close');
  const topbarPageLabel = document.getElementById('topbar-page-label');
  const themeToggleBtn = document.getElementById('btn-theme-toggle');
  const installAppBtn = document.getElementById('btn-install-app');

  /* Modals */
  const resetModal = document.getElementById('reset-modal');
  const clearActivityModal = document.getElementById('clear-activity-modal');
  const importModal = document.getElementById('import-modal');
  const deleteGoalModal = document.getElementById('delete-goal-modal');
  const leftoverModal = document.getElementById('leftover-modal');
  const leftoverDesc = document.getElementById('leftover-desc');
  const installModal = document.getElementById('install-modal');
  const installSteps = document.getElementById('install-steps');
  const installCloseBtn = document.getElementById('btn-install-close');
  const installGate = document.getElementById('install-gate');
  const installGateTitle = document.getElementById('install-gate-title');
  const installGateCopy = document.getElementById('install-gate-copy');
  const installGateActions = document.getElementById('install-gate-actions');
  const installGateBtn = document.getElementById('btn-install-gate');
  const installGateHelp = document.getElementById('btn-install-gate-help');
  const installGateInstructions = document.getElementById('install-gate-instructions');
  const installGateSteps = document.getElementById('install-gate-steps');
  const installGateStatus = document.getElementById('install-gate-status');
  const installGateNote = document.getElementById('install-gate-note');

  const ALL_MODALS = [resetModal, clearActivityModal, importModal, deleteGoalModal, leftoverModal, installModal].filter(Boolean);
  let activeModal = null;
  let lastModalReturnFocus = null;
  let pendingGoalEdit = null;

  /* Date & number helpers */
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  function isoDateKey(d) {
    const dt = d || new Date();
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }

  function parseIsoDate(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const parts = key.split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    if (Number.isNaN(dt.getTime())) return null;
    return dt;
  }

  function mondayWeekKey(dateObj) {
    const dt = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
    const day = dt.getDay(); // 0=Sun..6=Sat
    const diff = day === 0 ? -6 : 1 - day;
    dt.setDate(dt.getDate() + diff);
    return isoDateKey(dt);
  }

  function todayLabel() {
    return new Date().toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function timeStampLabel() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function normalizeCurrency(value) {
    const currency = typeof value === 'string' ? value.trim() : '';
    return SUPPORTED_CURRENCIES.includes(currency) ? currency : '₱';
  }

  function formatMoneyWith(currency, n) {
    return currency + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function formatMoney(n) {
    return formatMoneyWith(config.currency, n);
  }

  function formatShortDate(key) {
    const dt = parseIsoDate(key);
    if (!dt) return '';
    return dt.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function generateGoalId() {
    return 'goal-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function defaultGoalName(currency, target) {
    return formatMoneyWith(currency, target) + ' moneybox';
  }

  function sanitizeGoalName(name, currency, target) {
    const cleaned = typeof name === 'string' ? name.trim().slice(0, 40) : '';
    return cleaned || defaultGoalName(currency, target);
  }

  function bitsToArray(bits, drops) {
    const arr = new Uint8Array(drops);
    if (typeof bits === 'string') {
      const len = Math.min(bits.length, drops);
      for (let i = 0; i < len; i++) arr[i] = bits[i] === '1' ? 1 : 0;
    }
    return arr;
  }

  function arrayToBits(arr, drops) {
    let bits = '';
    for (let i = 0; i < drops; i++) bits += arr[i] ? '1' : '0';
    return bits;
  }

  function calcDropsFor(goal) {
    return Math.max(1, Math.ceil(goal.target / goal.drop));
  }

  function dropValueFor(goal, drops, idx) {
    if (idx === drops - 1) {
      const rem = goal.target - (drops - 1) * goal.drop;
      return rem > 0 ? rem : goal.drop;
    }
    return goal.drop;
  }

  function computeSavedForGoal(goal) {
    const drops = calcDropsFor(goal);
    const bits = typeof goal.bits === 'string' ? goal.bits : '';
    const len = Math.min(bits.length, drops);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < len; i++) {
      if (bits[i] === '1') {
        count++;
        sum += dropValueFor(goal, drops, i);
      }
    }
    return { saved: sum, count, drops };
  }

  function normalizeActivityDates(rawDates, rawLog, rawBlockDates) {
    const set = new Set();
    if (Array.isArray(rawDates)) {
      rawDates.forEach((d) => {
        if (parseIsoDate(d)) set.add(d);
      });
    }
    if (Array.isArray(rawLog)) {
      rawLog.forEach((item) => {
        if (!item) return;
        if (item.kind === 'plus' && parseIsoDate(item.date)) {
          set.add(item.date);
        } else if (item.kind === 'plus' && typeof item.time === 'string') {
          const parsed = new Date(item.time.split('·')[0].trim());
          if (!Number.isNaN(parsed.getTime())) set.add(isoDateKey(parsed));
        }
      });
    }
    if (set.size === 0 && rawBlockDates && typeof rawBlockDates === 'object') {
      Object.values(rawBlockDates).forEach((lbl) => {
        if (typeof lbl !== 'string') return;
        const parsed = new Date(lbl);
        if (!Number.isNaN(parsed.getTime())) set.add(isoDateKey(parsed));
      });
    }
    const sorted = Array.from(set).sort();
    return sorted.length > MAX_ACTIVITY_DATES ? sorted.slice(sorted.length - MAX_ACTIVITY_DATES) : sorted;
  }

  function sanitizeBlockDates(raw, maxBlocks) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    Object.keys(raw).forEach((key) => {
      if (!/^[1-9]\d*$/.test(key)) return;
      const blockNum = Number(key);
      if (!Number.isSafeInteger(blockNum) || blockNum < 1 || blockNum > maxBlocks) return;
      const value = raw[key];
      if (typeof value !== 'string') return;
      const trimmed = value.trim().slice(0, 40);
      if (!trimmed || !/^[\p{L}\p{N}\s.,:/\-()]+$/u.test(trimmed)) return;
      clean[String(blockNum)] = trimmed;
    });
    return clean;
  }

  function normalizeGoalObject(raw, fallbackId) {
    if (!raw || typeof raw !== 'object') return null;
    const rawCfg = raw.config && typeof raw.config === 'object' ? raw.config : raw;
    const target = Number(rawCfg.target);
    const drop = Number(rawCfg.drop);
    if (!Number.isFinite(target) || !Number.isFinite(drop) || target <= 0 || drop <= 0 || drop > target) {
      return null;
    }
    const drops = Math.ceil(target / drop);
    if (drops > MAX_DROPS) return null;

    const currency = normalizeCurrency(rawCfg.currency);
    const name = sanitizeGoalName(raw.name, currency, target);
    const targetDate = parseIsoDate(raw.targetDate) ? raw.targetDate : '';
    const bitsRaw = typeof raw.bits === 'string' ? raw.bits : '';
    const arr = bitsToArray(bitsRaw, drops);
    const blockDatesObj = sanitizeBlockDates(raw.blockDates, Math.ceil(drops / BLOCK_SIZE));
    const logArr = Array.isArray(raw.activityLog) ? raw.activityLog.slice(0, MAX_ACTIVITY) : [];
    const datesArr = normalizeActivityDates(raw.activityDates, logArr, blockDatesObj);
    const nowIso = new Date().toISOString();

    return {
      id: (typeof raw.id === 'string' && raw.id) ? raw.id : (fallbackId || generateGoalId()),
      name,
      currency,
      target,
      drop,
      targetDate,
      sequentialLock: raw.sequentialLock !== false,
      archived: raw.archived === true,
      bits: arrayToBits(arr, drops),
      blockDates: blockDatesObj,
      activityDates: datesArr,
      activityLog: logArr,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso
    };
  }

  function getActiveGoal() {
    if (!goals.length) return null;
    return goals.find((g) => g.id === activeGoalId) || goals[0];
  }

  function syncActiveGoalToObject() {
    const g = getActiveGoal();
    if (!g) return;
    g.currency = config.currency;
    g.target = config.target;
    g.drop = config.drop;
    g.sequentialLock = sequentialLock;
    g.bits = arrayToBits(checked, totalDrops);
    g.blockDates = blockDates;
    g.activityLog = activityLog;
    g.activityDates = activityDates;
    g.updatedAt = new Date().toISOString();
  }

  function loadActiveGoalIntoWorkingState() {
    const g = getActiveGoal();
    if (!g) return;
    activeGoalId = g.id;
    config = { currency: g.currency, target: g.target, drop: g.drop };
    recalcDimensions();
    checked = bitsToArray(g.bits, totalDrops);
    blockDates = (g.blockDates && typeof g.blockDates === 'object') ? { ...g.blockDates } : {};
    activityLog = Array.isArray(g.activityLog) ? g.activityLog.slice(0, MAX_ACTIVITY) : [];
    activityDates = Array.isArray(g.activityDates) ? g.activityDates.slice() : [];
    sequentialLock = g.sequentialLock !== false;
    undoStack = [];
    syncUndoButtons();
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

  function computeStreakInfo(datesList) {
    const clean = Array.isArray(datesList) ? datesList.filter((d) => !!parseIsoDate(d)) : [];
    const daySet = new Set(clean);
    const activeDays = daySet.size;
    if (activeDays === 0) return { weeklyStreak: 0, activeDays: 0 };

    const weekSet = new Set();
    daySet.forEach((key) => {
      const dt = parseIsoDate(key);
      if (dt) weekSet.add(mondayWeekKey(dt));
    });

    const today = new Date();
    const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    let currentWeekKey = mondayWeekKey(cursor);
    if (!weekSet.has(currentWeekKey)) {
      cursor.setDate(cursor.getDate() - 7);
      currentWeekKey = mondayWeekKey(cursor);
      if (!weekSet.has(currentWeekKey)) {
        return { weeklyStreak: 0, activeDays };
      }
    }

    let streak = 0;
    while (weekSet.has(mondayWeekKey(cursor))) {
      streak++;
      cursor.setDate(cursor.getDate() - 7);
    }
    return { weeklyStreak: streak, activeDays };
  }

  function computePaceInfo(target, saved, targetDateStr, currency) {
    const remMoney = Math.max(0, target - saved);
    if (remMoney === 0) {
      return {
        label: 'Goal reached',
        sub: targetDateStr ? 'Target date: ' + formatShortDate(targetDateStr) : 'All drops logged',
        state: 'done'
      };
    }
    if (!targetDateStr) {
      return {
        label: 'No target date',
        sub: 'Add a date in Goal setup',
        state: 'none'
      };
    }
    const targetDt = parseIsoDate(targetDateStr);
    if (!targetDt) {
      return { label: 'No target date', sub: 'Add a date in Goal setup', state: 'none' };
    }
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((targetDt.getTime() - todayMidnight.getTime()) / 86400000);

    if (diffDays < 0) {
      const late = Math.abs(diffDays);
      return {
        label: 'Past target by ' + late + 'd',
        sub: formatMoneyWith(currency, remMoney) + ' left · ' + formatShortDate(targetDateStr),
        state: 'alert'
      };
    }
    if (diffDays === 0) {
      return {
        label: 'Due today',
        sub: formatMoneyWith(currency, remMoney) + ' remaining',
        state: 'alert'
      };
    }
    const perDay = remMoney / diffDays;
    const perWeek = Math.min(remMoney, perDay * 7);
    return {
      label: formatMoneyWith(currency, Math.ceil(perWeek)) + ' / wk',
      sub: formatMoneyWith(currency, Math.ceil(perDay)) + '/day · ' + diffDays + (diffDays === 1 ? ' day left' : ' days left'),
      state: 'active'
    };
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

  /* Accessible Modal Manager with Focus Trap */
  function getFocusableElements(container) {
    return Array.from(
      container.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((el) => el.offsetParent !== null);
  }

  function openModal(modalEl, focusEl, returnFocusEl) {
    if (!modalEl) return;
    if (activeModal && activeModal !== modalEl) activeModal.classList.remove('open');
    activeModal = modalEl;
    lastModalReturnFocus = returnFocusEl || document.activeElement;
    modalEl.classList.add('open');
    const target = focusEl || getFocusableElements(modalEl)[0];
    if (target && typeof target.focus === 'function') {
      requestAnimationFrame(() => target.focus({ preventScroll: true }));
    }
  }

  function closeModal(modalEl) {
    const target = modalEl || activeModal;
    if (!target) return;
    target.classList.remove('open');
    if (target === leftoverModal) pendingGoalEdit = null;
    if (activeModal === target) {
      activeModal = null;
      const restore = lastModalReturnFocus;
      lastModalReturnFocus = null;
      if (restore && restore !== document.body && restore.offsetParent !== null && typeof restore.focus === 'function') {
        restore.focus({ preventScroll: true });
      }
    }
  }

  ALL_MODALS.forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });

  /* Drawer */
  function openDrawer() {
    navDrawer.classList.add('open');
    drawerBackdrop.classList.add('open');
    menuOpenBtn.setAttribute('aria-expanded', 'true');
    menuCloseBtn.focus({ preventScroll: true });
  }

  function closeDrawer(restoreFocus) {
    navDrawer.classList.remove('open');
    drawerBackdrop.classList.remove('open');
    menuOpenBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuOpenBtn.focus({ preventScroll: true });
  }

  menuOpenBtn.addEventListener('click', openDrawer);
  menuCloseBtn.addEventListener('click', () => closeDrawer(true));
  drawerBackdrop.addEventListener('click', () => closeDrawer(true));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (activeModal) {
        e.preventDefault();
        closeModal(activeModal);
      } else if (navDrawer.classList.contains('open')) {
        e.preventDefault();
        closeDrawer(true);
      }
      return;
    }

    if (e.key === 'Tab' && activeModal) {
      const focusable = getFocusableElements(activeModal);
      if (!focusable.length) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || !activeModal.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !activeModal.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  /* Sliding tab indicators */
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

  function updateQuickActionsVisibility(pageId) {
    const show = pageId === 'dashboard' || pageId === 'checklist';
    document.body.classList.toggle('hide-quick-actions', !show);
    closeQuickActions();
  }

  function closeQuickActions() {
    quickActionToggle.setAttribute('aria-expanded', 'false');
    quickActionToggle.setAttribute('aria-label', 'Open quick actions');
    quickActionFab.classList.remove('open');
  }

  function isTutorialActive() {
    return Boolean(window.MoneyboxTutorial && window.MoneyboxTutorial.isActive());
  }

  function startTutorialTour() {
    if (!window.MoneyboxTutorial) return;
    if (activeModal) closeModal(activeModal);
    closeDrawer(false);
    closeQuickActions();
    window.MoneyboxTutorial.start();
  }

  function populateGoalForm(mode) {
    goalFormMode = mode;
    const heading = document.getElementById('goal-page-heading');
    const sub = document.getElementById('goal-page-sub');
    const keepWrap = document.querySelector('.keep-progress-wrap');

    if (mode === 'onboarding') {
      heading.textContent = 'Set moneybox goal';
      sub.textContent = 'Name your first goal, target amount, and drop value to build your checklist';
      applyGoalBtn.textContent = 'Start tracking';
      if (keepWrap) keepWrap.style.display = 'none';
      inputGoalName.value = '';
      inputCurrency.value = '₱';
      inputTarget.value = 0;
      inputDrop.value = 20;
      inputTargetDate.value = '';
      inputSeqLock.checked = true;
    } else if (mode === 'create') {
      heading.textContent = 'New goal';
      sub.textContent = 'Create another savings goal with its own checklist and streak';
      applyGoalBtn.textContent = 'Create goal';
      if (keepWrap) keepWrap.style.display = 'none';
      inputGoalName.value = '';
      inputCurrency.value = config.currency || '₱';
      inputTarget.value = 0;
      inputDrop.value = 20;
      inputTargetDate.value = '';
      inputSeqLock.checked = true;
    } else {
      const g = getActiveGoal();
      heading.textContent = 'Edit goal';
      sub.textContent = 'Update target amount, drop value, target date, or block order';
      applyGoalBtn.textContent = 'Save changes';
      if (keepWrap) keepWrap.style.display = '';
      inputGoalName.value = g ? g.name : '';
      inputCurrency.value = config.currency;
      inputTarget.value = config.target;
      inputDrop.value = config.drop;
      inputTargetDate.value = g && g.targetDate ? g.targetDate : '';
      inputSeqLock.checked = sequentialLock;
    }
    updateGoalPreview();
  }

  function navigateTo(pageId, immediate, opts) {
    closeDrawer();
    const target = document.getElementById('page-' + pageId);
    if (!target) return;

    document.querySelectorAll('.nav-btn').forEach(btn => {
      const active = btn.dataset.page === pageId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.bottom-nav-btn').forEach(btn => {
      const active = btn.dataset.page === pageId;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    updateQuickActionsVisibility(pageId);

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
      const mode = (opts && opts.goalMode) ? opts.goalMode : (hasSavedGoal ? 'edit' : 'onboarding');
      populateGoalForm(mode);
    } else if (pageId === 'goals') {
      renderGoalsPage();
    } else if (pageId === 'settings') {
      settingSeqLock.checked = sequentialLock;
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

  /* Persistence & Legacy Migration */
  function loadState() {
    try {
      const rawV5 = localStorage.getItem(STORAGE_KEY);
      if (rawV5) {
        const data = JSON.parse(rawV5);
        if (Array.isArray(data.goals) && data.goals.length > 0) {
          goals = data.goals.map((g, i) => normalizeGoalObject(g, 'goal-' + (i + 1))).filter(Boolean);
          if (goals.length > 0) {
            activeGoalId = goals.some((g) => g.id === data.activeGoalId) ? data.activeGoalId : goals[0].id;
            hasSavedGoal = true;
            loadActiveGoalIntoWorkingState();
            return;
          }
        }
      }

      // Migrate legacy single-goal storage seamlessly
      const legacyRaw = localStorage.getItem(LEGACY_CUSTOM_KEY) || localStorage.getItem(LEGACY_FIXED_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        const migrated = normalizeGoalObject({
          id: 'goal-1',
          name: legacy.name || 'My moneybox',
          config: legacy.config || { currency: '₱', target: 32000, drop: 20 },
          bits: legacy.bits || '',
          blockDates: legacy.blockDates || {},
          activityLog: Array.isArray(legacy.activityLog) ? legacy.activityLog : [],
          sequentialLock: true,
          archived: false
        }, 'goal-1');
        if (migrated) {
          goals = [migrated];
          activeGoalId = migrated.id;
          hasSavedGoal = true;
          loadActiveGoalIntoWorkingState();
          saveState();
          return;
        }
      }
    } catch (err) {
      saveNote.textContent = 'Session only';
    }
  }

  function saveState() {
    if (!goals.length) {
      hasSavedGoal = false;
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (err) {}
      return;
    }
    hasSavedGoal = true;
    syncActiveGoalToObject();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 5,
        activeGoalId,
        goals,
        updatedAt: new Date().toISOString()
      }));
      saveNote.textContent = 'Saved ' + timeStampLabel();
    } catch (err) {
      saveNote.textContent = 'Session only';
    }
  }

  function recordTodayActivityDate() {
    const todayKey = isoDateKey();
    if (!activityDates.includes(todayKey)) {
      activityDates.push(todayKey);
      activityDates.sort();
      if (activityDates.length > MAX_ACTIVITY_DATES) {
        activityDates.splice(0, activityDates.length - MAX_ACTIVITY_DATES);
      }
    }
  }

  function logActivity(label, kind) {
    activityLog.unshift({
      label,
      kind: kind || 'neutral',
      time: todayLabel() + ' · ' + timeStampLabel(),
      date: isoDateKey()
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
          const lbl = document.createElement('span');
          lbl.className = cls;
          lbl.textContent = item.label;
          const time = document.createElement('span');
          time.className = 'act-time';
          time.textContent = item.time;
          card.appendChild(lbl);
          card.appendChild(time);
          dashWrap.appendChild(card);
        });
      }
    }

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
          const lbl = document.createElement('span');
          lbl.className = cls;
          lbl.textContent = item.label;
          const time = document.createElement('span');
          time.className = 'act-time';
          time.textContent = item.time;
          li.appendChild(lbl);
          li.appendChild(time);
          list.appendChild(li);
        });
      }
    }
  }

  /* Toasts */
  const TOAST_VISIBLE_MS = 2200;
  const TOAST_EXIT_MS = 300;
  let toastEl = null;
  let toastHideTimer = 0;
  let toastRemoveTimer = 0;
  let updateReady = false;
  let updateDismissed = false;
  let swRegistration = null;
  let hasSeenController = Boolean(navigator.serviceWorker && navigator.serviceWorker.controller);

  function clearToastTimers() {
    clearTimeout(toastHideTimer);
    clearTimeout(toastRemoveTimer);
    toastHideTimer = 0;
    toastRemoveTimer = 0;
  }

  function getToastElement() {
    if (toastEl && toastContainer.contains(toastEl)) return toastEl;
    const el = document.createElement('div');
    el.className = 'toast';
    toastContainer.appendChild(el);
    toastEl = el;
    return el;
  }

  function revealToast(el) {
    if (el.classList.contains('show')) return;
    void el.offsetWidth;
    el.classList.add('show');
  }

  function hideToast(el) {
    if (!el) return;
    clearToastTimers();
    const wasUpdate = el.classList.contains('toast-update');
    el.classList.remove('show');
    toastRemoveTimer = setTimeout(() => {
      if (toastEl !== el) return;
      if (!wasUpdate && updateReady && !updateDismissed) {
        showUpdateToast();
        return;
      }
      el.remove();
      toastEl = null;
    }, TOAST_EXIT_MS);
  }

  function isUpdateToastShowing() {
    return Boolean(toastEl && toastContainer.contains(toastEl) && toastEl.classList.contains('toast-update') && toastEl.classList.contains('show'));
  }

  function isRegularToastShowing() {
    return Boolean(toastEl && toastContainer.contains(toastEl) && !toastEl.classList.contains('toast-update') && toastEl.classList.contains('show'));
  }

  function showToast(msg) {
    clearToastTimers();
    const el = getToastElement();
    const wasShown = el.classList.contains('show');
    el.className = 'toast';
    if (wasShown) el.classList.add('show');
    el.textContent = msg;
    revealToast(el);
    toastHideTimer = setTimeout(() => {
      if (toastEl === el) hideToast(el);
    }, TOAST_VISIBLE_MS);
  }

  function showUpdateToast() {
    if (!updateReady || updateDismissed) return;
    if (isUpdateToastShowing() || isRegularToastShowing()) return;
    clearToastTimers();
    const el = getToastElement();
    const wasShown = el.classList.contains('show');
    el.className = 'toast toast-update';
    if (wasShown) el.classList.add('show');
    el.textContent = '';

    const msg = document.createElement('span');
    msg.className = 'toast-update-msg';
    msg.textContent = 'New version ready';

    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'toast-action-btn';
    reloadBtn.textContent = 'Reload';
    reloadBtn.addEventListener('click', () => window.location.reload());

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'toast-dismiss-btn';
    dismissBtn.setAttribute('aria-label', 'Dismiss update notification');
    dismissBtn.textContent = '×';
    dismissBtn.addEventListener('click', () => {
      updateDismissed = true;
      hideToast(el);
    });

    el.appendChild(msg);
    el.appendChild(reloadBtn);
    el.appendChild(dismissBtn);
    revealToast(el);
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
    if (!sequentialLock) return false;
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

  function syncUndoButtons() {
    const noUndo = undoStack.length === 0;
    fabUndoBtn.disabled = noUndo;
  }

  function updateConfigChrome() {
    const g = getActiveGoal();
    const goalTitle = g ? g.name : formatMoney(config.target) + ' moneybox';
    document.title = goalTitle + ' — Moneybox';
    document.getElementById('sidebar-target').textContent = formatMoney(config.target) + ' target';
    document.getElementById('dash-title').textContent = goalTitle;
    document.getElementById('dash-subtitle').textContent =
      totalDrops.toLocaleString('en-US') + ' drops at ' + formatMoney(config.drop) + ' each';
    document.getElementById('checklist-heading').textContent = g ? g.name : 'Checklist';
    document.getElementById('checklist-subtitle').textContent = sequentialLock
      ? 'Select a square to record a ' + formatMoney(config.drop) + ' drop — complete each block to unlock the next'
      : 'Select any square to record a ' + formatMoney(config.drop) + ' drop (free order)';
    document.getElementById('stat-target-sub').textContent = 'of ' + formatMoney(config.target);
    document.getElementById('stat-total-drops-sub').textContent = 'of ' + totalDrops.toLocaleString('en-US') + ' boxes';
    fabAddBtn.textContent = '+1 drop (' + formatMoney(config.drop) + ')';
    fabAdd5Btn.textContent = '+5 drop (' + formatMoney(config.drop * 5) + ')';
    fabAdd10Btn.textContent = '+10 drop (' + formatMoney(config.drop * 10) + ')';
    deductBtn.textContent = '−1 drop (−' + formatMoney(config.drop) + ')';
    document.getElementById('tab-all').textContent = 'All (' + totalBlocks + ')';
    document.getElementById('progress-bar-role').setAttribute('aria-valuemax', String(totalDrops));
    settingSeqLock.checked = sequentialLock;

    const msRow = document.getElementById('milestones-row');
    msRow.innerHTML = '';
    getMilestoneTargets().forEach((ms, idx) => {
      const div = document.createElement('div');
      div.className = 'milestone-cell';
      div.id = 'ms-' + idx;
      div.innerHTML = '<strong>' + ms.pct + '%</strong><span>' + formatMoney(ms.amount) + '</span>';
      msRow.appendChild(div);
    });

    requestAnimationFrame(() => syncAllTabIndicators(true));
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
    if (logKind === 'plus') recordTodayActivityDate();

    const newSaved = computeSaved(checked);
    logActivity(toastMsg || ('Updated ' + changes.length + ' drop(s)'), logKind);
    saveState();
    updateStats();
    touchedBlocks.forEach(updateBlockUI);
    for (let b = 1; b <= totalBlocks; b++) {
      if (!touchedBlocks.has(b)) updateBlockUI(b);
    }
    syncUndoButtons();
    if (toastMsg) showToast(toastMsg);
    if (newSaved > prevSaved) checkMilestones(prevSaved, newSaved);
  }

  function addNextDrops(count) {
    const changes = [];
    for (let i = 0; i < totalDrops && changes.length < count; i++) {
      if (checked[i] === 0) changes.push({ idx: i, prev: 0, next: 1 });
    }
    if (!changes.length) {
      showToast('All drops are checked');
      return;
    }
    let addedVal = 0;
    for (const ch of changes) addedVal += dropValue(ch.idx);
    applyChanges(
      changes,
      'Added ' + changes.length + ' drop' + (changes.length > 1 ? 's' : '') + ' (+' + formatMoney(addedVal) + ')',
      'plus'
    );
  }

  function deductLastDrops(count) {
    const changes = [];
    for (let i = totalDrops - 1; i >= 0 && changes.length < count; i--) {
      if (checked[i] === 1) changes.push({ idx: i, prev: 1, next: 0 });
    }
    if (!changes.length) {
      showToast('No drops to deduct');
      return;
    }
    let removedVal = 0;
    for (const ch of changes) removedVal += dropValue(ch.idx);
    applyChanges(
      changes,
      'Deducted ' + changes.length + ' drop' + (changes.length > 1 ? 's' : '') + ' (−' + formatMoney(removedVal) + ')',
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
    logActivity('Undid last change', 'neutral');
    saveState();
    updateStats();
    for (let b = 1; b <= totalBlocks; b++) updateBlockUI(b);
    syncUndoButtons();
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

    deductBtn.disabled = total === 0;

    getMilestoneTargets().forEach((ms, idx) => {
      const cell = document.getElementById('ms-' + idx);
      if (cell) cell.classList.toggle('reached', saved >= ms.amount);
    });

    // Streak & target-date pace insights
    const { weeklyStreak, activeDays } = computeStreakInfo(activityDates);
    document.getElementById('stat-streak').textContent =
      weeklyStreak + (weeklyStreak === 1 ? ' wk streak' : ' wk streak');
    document.getElementById('stat-active-days').textContent =
      activeDays + (activeDays === 1 ? ' active day' : ' active days');

    const g = getActiveGoal();
    const pace = computePaceInfo(config.target, saved, g ? g.targetDate : '', config.currency);
    document.getElementById('stat-pace').textContent = pace.label;
    document.getElementById('stat-pace-sub').textContent = pace.sub;
    const paceWrap = document.getElementById('pace-insight');
    if (paceWrap) {
      paceWrap.classList.toggle('pace-alert', pace.state === 'alert');
      paceWrap.classList.toggle('pace-done', pace.state === 'done');
    }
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
    if (lockedBadge) lockedBadge.style.display = (locked && !isDone) ? 'block' : 'none';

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

    const card = document.createElement('article');
    card.className = 'block-card' + (isDone ? ' completed' : '') + (locked ? ' locked' : '');
    card.id = 'block-' + b;

    const head = document.createElement('div');
    head.className = 'block-head';
    head.innerHTML =
      '<div>' +
        '<h3 class="block-title">Block ' + b + ' · ' + formatMoney(cumulativeAt(end)) + '</h3>' +
        '<div class="block-range">#' + pad3(start + 1) + '–' + pad3(end) + '</div>' +
      '</div>' +
      '<div class="block-status">' +
        '<span class="tag-locked" style="display:' + ((locked && !isDone) ? 'block' : 'none') + '">Locked</span>' +
        '<span class="tag-done" style="display:' + (isDone ? 'inline-block' : 'none') + '">Done</span>' +
        '<span class="block-count">' + pad3(cnt) + ' / ' + pad3(size) + '</span>' +
      '</div>';
    card.appendChild(head);

    const bar = document.createElement('div');
    bar.className = 'block-mini-bar';
    const fill = document.createElement('div');
    fill.className = 'block-mini-fill';
    fill.style.transform = 'scaleX(' + (cnt / size).toFixed(4) + ')';
    bar.appendChild(fill);
    card.appendChild(bar);

    if (size === BLOCK_SIZE) {
      const quadContainer = document.createElement('div');
      quadContainer.className = 'quad-container';
      for (let q = 0; q < 4; q++) {
        const quad = document.createElement('div');
        quad.className = 'quadrant';
        const rowOffset = Math.floor(q / 2) * 5;
        const colOffset = (q % 2) * 5;
        for (let r = 0; r < 5; r++) {
          for (let c = 0; c < 5; c++) {
            const idx = start + (rowOffset + r) * 10 + (colOffset + c);
            quad.appendChild(makeDropButton(idx, locked));
          }
        }
        quadContainer.appendChild(quad);
      }
      card.appendChild(quadContainer);
    } else {
      const partial = document.createElement('div');
      partial.className = 'partial-grid';
      for (let idx = start; idx < end; idx++) partial.appendChild(makeDropButton(idx, locked));
      card.appendChild(partial);
    }

    const footerText = (locked && cnt === 0)
      ? 'Complete block ' + (b - 1) + ' first'
      : (blockDates[b] ? 'Completed ' + blockDates[b] : formatMoney(blockValueSum(b)) + ' in block');

    const footer = document.createElement('div');
    footer.className = 'block-footer';
    const dateSpan = document.createElement('span');
    dateSpan.className = 'block-date';
    dateSpan.textContent = footerText;
    const actions = document.createElement('div');
    actions.className = 'block-actions';
    const fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.className = 'btn btn-sm btn-fill-block';
    fillBtn.dataset.block = String(b);
    fillBtn.disabled = isDone || locked;
    fillBtn.textContent = 'Fill ' + size;
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-sm btn-clear-block';
    clearBtn.dataset.block = String(b);
    clearBtn.disabled = cnt === 0;
    clearBtn.textContent = 'Clear';
    actions.appendChild(fillBtn);
    actions.appendChild(clearBtn);
    footer.appendChild(dateSpan);
    footer.appendChild(actions);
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

  /* Goals Overview Page */
  function formatCurrencyTotals(goalList) {
    const totals = {};
    goalList.forEach((g) => {
      const { saved } = computeSavedForGoal(g);
      totals[g.currency] = (totals[g.currency] || 0) + saved;
    });
    const keys = Object.keys(totals);
    if (!keys.length) return '₱0';
    return keys.map((cur) => formatMoneyWith(cur, totals[cur])).join(' · ');
  }

  function switchActiveGoal(goalId, goToDashboard) {
    if (!goals.some((g) => g.id === goalId)) return;
    if (goalId !== activeGoalId) {
      syncActiveGoalToObject();
      activeGoalId = goalId;
      statsInitialized = false;
      loadActiveGoalIntoWorkingState();
      saveState();
      updateConfigChrome();
      populateJumpSelect();
      updateStats();
      renderActivity();
      renderBlocks();
    }
    if (goToDashboard) navigateTo('dashboard');
  }

  function renderGoalsPage() {
    syncActiveGoalToObject();
    const activeGoals = goals.filter((g) => !g.archived);
    const archivedGoals = goals.filter((g) => g.archived);

    document.getElementById('goals-active-count').textContent = String(activeGoals.length);
    document.getElementById('goals-archived-sub').textContent =
      archivedGoals.length + ' archived';
    document.getElementById('goals-combined-saved').textContent = formatCurrencyTotals(activeGoals);

    let list = goals;
    if (currentGoalsFilter === 'active') list = activeGoals;
    else if (currentGoalsFilter === 'archived') list = archivedGoals;

    document.getElementById('goals-count-meta').textContent =
      list.length + (list.length === 1 ? ' goal' : ' goals');

    goalsGridEl.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const msg = document.createElement('p');
      msg.textContent = currentGoalsFilter === 'archived'
        ? 'No archived goals yet'
        : 'No active goals yet';
      empty.appendChild(msg);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary';
      btn.textContent = currentGoalsFilter === 'archived' ? 'Show active goals' : '+ Create a goal';
      btn.addEventListener('click', () => {
        if (currentGoalsFilter === 'archived') setGoalsFilter('active');
        else navigateTo('goal', false, { goalMode: 'create' });
      });
      empty.appendChild(btn);
      goalsGridEl.appendChild(empty);
      return;
    }

    list.forEach((g) => {
      const { saved, count, drops } = computeSavedForGoal(g);
      const ratio = g.target > 0 ? Math.min(1, saved / g.target) : 0;
      const pct = Math.round(ratio * 100);
      const isDone = saved >= g.target;
      const isCurrent = g.id === activeGoalId;
      const streak = computeStreakInfo(g.activityDates);
      const pace = computePaceInfo(g.target, saved, g.targetDate, g.currency);

      const card = document.createElement('article');
      card.className = 'goal-card' + (isCurrent ? ' is-active-goal' : '') + (g.archived ? ' is-archived' : '');

      const head = document.createElement('div');
      head.className = 'goal-card-head';
      const titleWrap = document.createElement('div');
      const h3 = document.createElement('h3');
      h3.className = 'goal-card-title';
      h3.textContent = g.name;
      const sub = document.createElement('p');
      sub.className = 'goal-card-sub';
      sub.textContent = count.toLocaleString('en-US') + ' / ' + drops.toLocaleString('en-US') + ' drops · ' + formatMoneyWith(g.currency, g.drop);
      titleWrap.appendChild(h3);
      titleWrap.appendChild(sub);

      const badges = document.createElement('div');
      badges.className = 'goal-badges';
      if (isCurrent) {
        const b = document.createElement('span');
        b.className = 'goal-badge badge-active';
        b.textContent = 'Current';
        badges.appendChild(b);
      }
      if (isDone) {
        const b = document.createElement('span');
        b.className = 'goal-badge badge-done';
        b.textContent = 'Done';
        badges.appendChild(b);
      }
      if (g.archived) {
        const b = document.createElement('span');
        b.className = 'goal-badge';
        b.textContent = 'Archived';
        badges.appendChild(b);
      }
      head.appendChild(titleWrap);
      head.appendChild(badges);
      card.appendChild(head);

      const statsRow = document.createElement('div');
      statsRow.className = 'goal-card-stats';
      const savedEl = document.createElement('span');
      savedEl.className = 'goal-card-saved';
      savedEl.textContent = formatMoneyWith(g.currency, saved) + ' / ' + formatMoneyWith(g.currency, g.target);
      const pctEl = document.createElement('span');
      pctEl.className = 'goal-card-pct';
      pctEl.textContent = pct + '%';
      statsRow.appendChild(savedEl);
      statsRow.appendChild(pctEl);
      card.appendChild(statsRow);

      const bar = document.createElement('div');
      bar.className = 'goal-card-bar';
      const fill = document.createElement('div');
      fill.className = 'goal-card-bar-fill';
      fill.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
      bar.appendChild(fill);
      card.appendChild(bar);

      const meta = document.createElement('div');
      meta.className = 'goal-card-meta';
      const parts = [streak.weeklyStreak + ' wk streak'];
      if (g.targetDate) parts.push(pace.label);
      if (g.sequentialLock === false) parts.push('Free order');
      meta.textContent = parts.join(' · ');
      card.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'goal-card-actions';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-sm ' + (isCurrent ? '' : 'btn-primary');
      openBtn.textContent = isCurrent ? 'Open' : 'Switch';
      openBtn.addEventListener('click', () => switchActiveGoal(g.id, true));
      actions.appendChild(openBtn);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-sm';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => {
        switchActiveGoal(g.id, false);
        navigateTo('goal', false, { goalMode: 'edit' });
      });
      actions.appendChild(editBtn);

      const archBtn = document.createElement('button');
      archBtn.type = 'button';
      archBtn.className = 'btn btn-sm';
      archBtn.textContent = g.archived ? 'Restore' : 'Archive';
      archBtn.addEventListener('click', () => {
        g.archived = !g.archived;
        if (g.archived && g.id === activeGoalId) {
          const nextActive = goals.find((item) => !item.archived && item.id !== g.id);
          if (nextActive) {
            activeGoalId = nextActive.id;
            statsInitialized = false;
            loadActiveGoalIntoWorkingState();
            updateConfigChrome();
            populateJumpSelect();
            updateStats();
            renderActivity();
            renderBlocks();
          }
        }
        saveState();
        renderGoalsPage();
        showToast(g.archived ? 'Goal archived' : 'Goal restored');
      });
      actions.appendChild(archBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger btn-delete-goal';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => {
        pendingDeleteGoalId = g.id;
        document.getElementById('delete-goal-desc').textContent =
          'Delete "' + g.name + '" and its progress (' + formatMoneyWith(g.currency, saved) + ' saved)? This cannot be undone.';
        openModal(deleteGoalModal, document.getElementById('btn-delete-goal-cancel'), delBtn);
      });
      actions.appendChild(delBtn);

      card.appendChild(actions);
      goalsGridEl.appendChild(card);
    });
  }

  function setGoalsFilter(filter) {
    currentGoalsFilter = filter;
    let group = null;
    document.querySelectorAll('.tab-btn[data-goals-filter]').forEach((btn) => {
      const active = btn.dataset.goalsFilter === filter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      if (!group) group = btn.closest('.tab-group');
    });
    syncTabIndicator(group, false);
    renderGoalsPage();
    triggerAnim(goalsGridEl, 'filter-swap', 260);
  }

  /* Goal form preview & submit */
  function updateGoalPreview() {
    const cur = normalizeCurrency(inputCurrency.value);
    const t = Number(inputTarget.value);
    const d = Number(inputDrop.value);
    const fmt = (n) => formatMoneyWith(cur, n);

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

  function applyGoalForm() {
    const cur = normalizeCurrency(inputCurrency.value);
    const t = Number(inputTarget.value);
    const d = Number(inputDrop.value);
    if (!Number.isFinite(t) || !Number.isFinite(d) || t <= 0 || d <= 0 || d > t) return;
    const newDrops = Math.ceil(t / d);
    if (newDrops > MAX_DROPS) return;

    const name = sanitizeGoalName(inputGoalName.value, cur, t);
    const targetDate = parseIsoDate(inputTargetDate.value) ? inputTargetDate.value : '';
    const seqLock = inputSeqLock.checked;
    const nowIso = new Date().toISOString();

    if (goalFormMode === 'create' || goalFormMode === 'onboarding' || !goals.length) {
      const newGoal = {
        id: generateGoalId(),
        name,
        currency: cur,
        target: t,
        drop: d,
        targetDate,
        sequentialLock: seqLock,
        archived: false,
        bits: '0'.repeat(newDrops),
        blockDates: {},
        activityDates: [],
        activityLog: [{
          label: 'Goal created — ' + formatMoneyWith(cur, t) + ' (' + formatMoneyWith(cur, d) + '/drop)',
          kind: 'neutral',
          time: todayLabel() + ' · ' + timeStampLabel(),
          date: isoDateKey()
        }],
        createdAt: nowIso,
        updatedAt: nowIso
      };
      if (goals.length) syncActiveGoalToObject();
      goals.push(newGoal);
      activeGoalId = newGoal.id;
      hasSavedGoal = true;
      statsInitialized = false;
      loadActiveGoalIntoWorkingState();
      saveState();
      updateConfigChrome();
      populateJumpSelect();
      updateStats();
      renderActivity();
      setFilter('all');
      document.body.classList.remove('onboarding');
      navigateTo('dashboard');
      showToast('Goal ready - ' + newGoal.name);
      if (showFirstVisitTutorial) {
        showFirstVisitTutorial = false;
        setTimeout(() => {
          if (window.MoneyboxTutorial && !window.MoneyboxTutorial.hasSeen()) startTutorialTour();
        }, 420);
      }
      return;
    }

    // Edit existing active goal
    const edit = {
      name,
      targetDate,
      cur,
      t,
      d,
      seqLock,
      keepProgress: inputKeep.checked && hasSavedGoal,
      oldSaved: 0
    };

    if (edit.keepProgress) {
      edit.oldSaved = computeSaved(checked);
      const keep = computeKeepProgress(edit.oldSaved, t, d);
      if (keep.leftover > 0) {
        pendingGoalEdit = edit;
        leftoverDesc.textContent =
          'Saving this change keeps ' + formatMoneyWith(cur, keep.keptSaved) + ' of your ' +
          formatMoneyWith(cur, edit.oldSaved) + ' saved and leaves ' + formatMoneyWith(cur, keep.leftover) +
          ' leftover. Continue?';
        openModal(leftoverModal, document.getElementById('btn-leftover-cancel'), applyGoalBtn);
        return;
      }
    }

    commitGoalEdit(edit);
  }

  function computeKeepProgress(oldSaved, target, drop) {
    const drops = Math.ceil(target / drop);
    const keptDrops = Math.min(drops, Math.floor((oldSaved / drop) + 1e-9));
    const keptSaved = keptDrops === drops ? target : keptDrops * drop;
    return { keptDrops, keptSaved, leftover: Math.max(0, oldSaved - keptSaved) };
  }

  function commitGoalEdit(edit) {
    const g = getActiveGoal();
    config = { currency: edit.cur, target: edit.t, drop: edit.d };
    sequentialLock = edit.seqLock;
    recalcDimensions();
    checked = new Uint8Array(totalDrops);

    let keptSaved = 0;
    let leftover = 0;
    if (edit.keepProgress) {
      const keptDrops = Math.min(totalDrops, Math.floor((edit.oldSaved / edit.d) + 1e-9));
      for (let i = 0; i < keptDrops; i++) checked[i] = 1;
      keptSaved = computeSaved(checked);
      leftover = Math.max(0, edit.oldSaved - keptSaved);
    }

    if (g) {
      g.name = edit.name;
      g.targetDate = edit.targetDate;
      g.sequentialLock = edit.seqLock;
    }

    blockDates = {};
    for (let b = 1; b <= totalBlocks; b++) syncBlockDate(b);
    undoStack = [];
    syncUndoButtons();

    logActivity(
      'Goal updated to ' + formatMoney(config.target) + ' (' + formatMoney(config.drop) + '/drop)' +
      (edit.keepProgress && leftover > 0 ? ' — ' + formatMoney(leftover) + ' leftover' : ''),
      'neutral'
    );
    saveState();
    updateConfigChrome();
    populateJumpSelect();
    updateStats();
    setFilter('all');
    navigateTo('dashboard');
    if (edit.keepProgress && leftover > 0) {
      showToast('Goal updated — kept ' + formatMoney(keptSaved) + ', ' + formatMoney(leftover) + ' leftover');
    } else {
      showToast('Goal updated');
    }
  }

  /* Navigation listeners */
  document.querySelectorAll('.nav-btn, .bottom-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.page));
  });
  document.getElementById('dash-go-goal').addEventListener('click', () => navigateTo('goal', false, { goalMode: 'edit' }));
  document.getElementById('dash-open-activity').addEventListener('click', () => navigateTo('activity'));
  document.getElementById('btn-new-goal').addEventListener('click', () => navigateTo('goal', false, { goalMode: 'create' }));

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
        (next ? 'Added ' : 'Removed ') + 'drop #' + (idx + 1) + ' (' + (next ? '+' : '−') + formatMoney(val) + ')',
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
      for (let i = start; i < end; i++) if (checked[i] === 0) changes.push({ idx: i, prev: 0, next: 1 });
      if (changes.length) {
        let sum = 0;
        for (const ch of changes) sum += dropValue(ch.idx);
        applyChanges(changes, 'Filled block ' + b + ' (+' + formatMoney(sum) + ')', 'plus');
      }
      return;
    }

    const clearBtn = e.target.closest('.btn-clear-block');
    if (clearBtn) {
      const b = Number(clearBtn.dataset.block);
      const { start, end } = blockBounds(b);
      const changes = [];
      for (let i = start; i < end; i++) if (checked[i] === 1) changes.push({ idx: i, prev: 1, next: 0 });
      if (changes.length) {
        let sum = 0;
        for (const ch of changes) sum += dropValue(ch.idx);
        applyChanges(changes, 'Cleared block ' + b + ' (−' + formatMoney(sum) + ')', 'minus');
      }
    }
  });

  /* Goal form listeners */
  inputTarget.addEventListener('input', updateGoalPreview);
  inputDrop.addEventListener('input', updateGoalPreview);
  inputCurrency.addEventListener('change', updateGoalPreview);
  applyGoalBtn.addEventListener('click', applyGoalForm);
  document.getElementById('btn-goal-cancel').addEventListener('click', () => {
    navigateTo(goalFormMode === 'create' ? 'goals' : 'dashboard');
  });
  document.getElementById('btn-leftover-cancel').addEventListener('click', () => closeModal(leftoverModal));
  document.getElementById('btn-leftover-confirm').addEventListener('click', () => {
    const edit = pendingGoalEdit;
    closeModal(leftoverModal);
    if (edit) commitGoalEdit(edit);
  });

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
  quickActionToggle.addEventListener('click', () => {
    const open = quickActionToggle.getAttribute('aria-expanded') !== 'true';
    if (open) {
      quickActionToggle.setAttribute('aria-expanded', 'true');
      quickActionToggle.setAttribute('aria-label', 'Close quick actions');
      quickActionFab.classList.add('open');
    } else {
      closeQuickActions();
    }
  });
  fabAddBtn.addEventListener('click', () => addNextDrops(1));
  fabAdd5Btn.addEventListener('click', () => addNextDrops(5));
  fabAdd10Btn.addEventListener('click', () => addNextDrops(10));
  deductBtn.addEventListener('click', () => deductLastDrops(1));
  fabUndoBtn.addEventListener('click', undoLast);
  document.addEventListener('pointerdown', (event) => {
    if (!quickActionFab.contains(event.target)) closeQuickActions();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeQuickActions();
  });

  /* Prevent accidental zoom gestures */
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => {
    document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
  });
  document.addEventListener('dblclick', (event) => event.preventDefault(), { passive: false });
  document.addEventListener('wheel', (event) => {
    if (event.ctrlKey) event.preventDefault();
  }, { passive: false });

  /* Segmented filters */
  document.querySelectorAll('.tab-btn[data-filter]').forEach(btn => {
    btn.addEventListener('click', () => setFilter(btn.dataset.filter));
  });

  document.querySelectorAll('.tab-btn[data-goals-filter]').forEach(btn => {
    btn.addEventListener('click', () => setGoalsFilter(btn.dataset.goalsFilter));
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

  /* Clear activity with confirmation */
  const clearActBtn = document.getElementById('btn-clear-activity');
  clearActBtn.addEventListener('click', () => {
    if (!activityLog.length) return;
    openModal(clearActivityModal, document.getElementById('btn-clear-act-cancel'), clearActBtn);
  });
  document.getElementById('btn-clear-act-cancel').addEventListener('click', () => closeModal(clearActivityModal));
  document.getElementById('btn-clear-act-confirm').addEventListener('click', () => {
    activityLog = [];
    saveState();
    renderActivity();
    closeModal(clearActivityModal);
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

  /* Settings: block lock toggle */
  settingSeqLock.addEventListener('change', () => {
    sequentialLock = settingSeqLock.checked;
    const g = getActiveGoal();
    if (g) g.sequentialLock = sequentialLock;
    saveState();
    updateConfigChrome();
    renderBlocks();
    showToast(sequentialLock ? 'Sequential locking enabled' : 'Free-order checking enabled');
  });

  /* Settings: export, import (with Replace/Merge preview), print, reset */
  document.getElementById('btn-export').addEventListener('click', () => {
    syncActiveGoalToObject();
    const payload = JSON.stringify({
      app: 'moneybox_goals',
      version: 5,
      exportedAt: new Date().toISOString(),
      activeGoalId,
      goals
    }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'moneybox-backup-' + isoDateKey() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Backup downloaded');
  });

  const importInput = document.getElementById('import-file');
  const importBtn = document.getElementById('btn-import');
  importBtn.addEventListener('click', () => importInput.click());

  importInput.addEventListener('change', () => {
    const file = importInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        let parsedGoals = [];

        if (Array.isArray(data.goals)) {
          parsedGoals = data.goals.map((g, i) => normalizeGoalObject(g, 'imp-' + (i + 1))).filter(Boolean);
        } else if (typeof data.bits === 'string') {
          const single = normalizeGoalObject({
            id: 'imp-1',
            name: data.name || 'Imported moneybox',
            config: data.config || { currency: '₱', target: 32000, drop: 20 },
            bits: data.bits,
            blockDates: data.blockDates,
            activityLog: data.activityLog,
            sequentialLock: data.sequentialLock !== false,
            archived: false
          }, 'imp-1');
          if (single) parsedGoals = [single];
        }

        if (!parsedGoals.length) {
          showToast('Invalid backup file');
          return;
        }

        pendingImportGoals = parsedGoals;
        const previewEl = document.getElementById('import-preview');
        const totalLabel = formatCurrencyTotals(parsedGoals);
        const goalNames = parsedGoals.slice(0, 3).map((g) => g.name).join(', ') +
          (parsedGoals.length > 3 ? ' +' + (parsedGoals.length - 3) + ' more' : '');
        document.getElementById('import-summary').textContent =
          'Choose to merge these goals with your current list or replace everything on this device.';
        previewEl.className = 'preview-box';
        previewEl.innerHTML = '';
        const strong = document.createElement('strong');
        strong.textContent = parsedGoals.length + (parsedGoals.length === 1 ? ' goal' : ' goals') + ' · ' + totalLabel + ' saved';
        previewEl.appendChild(strong);
        previewEl.appendChild(document.createTextNode(' (' + goalNames + ')'));

        const mergeBtn = document.getElementById('btn-import-merge');
        mergeBtn.hidden = !goals.length;
        openModal(importModal, document.getElementById('btn-import-cancel'), importBtn);
      } catch (err) {
        showToast('Could not read backup file');
      }
    };
    reader.readAsText(file);
    importInput.value = '';
  });

  function finishImport(mode) {
    if (!pendingImportGoals || !pendingImportGoals.length) return;
    if (mode === 'replace') {
      goals = pendingImportGoals.map((g) => ({ ...g, id: generateGoalId() }));
      activeGoalId = goals[0].id;
    } else {
      syncActiveGoalToObject();
      const added = pendingImportGoals.map((g) => ({ ...g, id: generateGoalId() }));
      goals = goals.concat(added);
      if (!activeGoalId && goals.length) activeGoalId = goals[0].id;
    }
    const count = pendingImportGoals.length;
    pendingImportGoals = null;
    hasSavedGoal = true;
    statsInitialized = false;
    document.body.classList.remove('onboarding');
    loadActiveGoalIntoWorkingState();
    saveState();
    updateConfigChrome();
    populateJumpSelect();
    updateStats();
    renderActivity();
    renderBlocks();
    renderGoalsPage();
    setFilter('all');
    closeModal(importModal);
    showToast(mode === 'replace'
      ? 'Restored ' + count + (count === 1 ? ' goal' : ' goals')
      : 'Merged ' + count + (count === 1 ? ' goal' : ' goals'));
  }

  document.getElementById('btn-import-cancel').addEventListener('click', () => {
    pendingImportGoals = null;
    closeModal(importModal);
  });
  document.getElementById('btn-import-merge').addEventListener('click', () => finishImport('merge'));
  document.getElementById('btn-import-replace').addEventListener('click', () => finishImport('replace'));

  /* Delete goal modal */
  document.getElementById('btn-delete-goal-cancel').addEventListener('click', () => {
    pendingDeleteGoalId = null;
    closeModal(deleteGoalModal);
  });
  document.getElementById('btn-delete-goal-confirm').addEventListener('click', () => {
    if (!pendingDeleteGoalId) return;
    const idx = goals.findIndex((g) => g.id === pendingDeleteGoalId);
    pendingDeleteGoalId = null;
    if (idx === -1) {
      closeModal(deleteGoalModal);
      return;
    }
    goals.splice(idx, 1);
    closeModal(deleteGoalModal);

    if (!goals.length) {
      activeGoalId = null;
      hasSavedGoal = false;
      saveState();
      document.body.classList.add('onboarding');
      navigateTo('goal', true, { goalMode: 'onboarding' });
      showToast('Goal deleted');
      return;
    }

    if (!goals.some((g) => g.id === activeGoalId)) {
      const next = goals.find((g) => !g.archived) || goals[0];
      activeGoalId = next.id;
    }
    statsInitialized = false;
    loadActiveGoalIntoWorkingState();
    saveState();
    updateConfigChrome();
    populateJumpSelect();
    updateStats();
    renderActivity();
    renderBlocks();
    renderGoalsPage();
    showToast('Goal deleted');
  });

  document.getElementById('btn-print').addEventListener('click', () => {
    navigateTo('checklist', true);
    setTimeout(() => window.print(), 120);
  });

  const replayTutorialBtn = document.getElementById('btn-replay-tutorial');
  if (replayTutorialBtn) {
    replayTutorialBtn.addEventListener('click', () => {
      navigateTo('dashboard', true);
      setTimeout(startTutorialTour, 360);
    });
  }

  /* Reset active goal progress */
  const resetBtn = document.getElementById('btn-reset');
  resetBtn.addEventListener('click', () => {
    const g = getActiveGoal();
    document.getElementById('reset-desc').textContent =
      'This unchecks all boxes and clears completion dates and activity for "' + (g ? g.name : 'this goal') + '". Export a backup first if you want a copy.';
    openModal(resetModal, document.getElementById('btn-reset-cancel'), resetBtn);
  });
  document.getElementById('btn-reset-cancel').addEventListener('click', () => closeModal(resetModal));
  document.getElementById('btn-reset-confirm').addEventListener('click', () => {
    checked.fill(0);
    blockDates = {};
    activityLog = [];
    activityDates = [];
    undoStack = [];
    syncUndoButtons();
    saveState();
    updateStats();
    renderActivity();
    renderBlocks();
    closeModal(resetModal);
    showToast('All boxes cleared');
  });

  /* Install app (required gate + drawer button) */
  let deferredInstallPrompt = null;
  let installConfirmationShown = false;

  function isStandaloneApp() {
    const modes = ['standalone', 'minimal-ui', 'fullscreen', 'window-controls-overlay'];
    if (window.matchMedia && modes.some((mode) => window.matchMedia('(display-mode: ' + mode + ')').matches)) {
      return true;
    }
    return window.navigator.standalone === true;
  }

  function isPhoneOrTabletDevice() {
    const ua = navigator.userAgent || '';
    const touchMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    if (touchMac) return true;
    if (/Android|iPhone|iPad|iPod|Mobile|Tablet|PlayBook|Silk|Kindle|Opera Mini|IEMobile/i.test(ua)) return true;
    if (navigator.userAgentData && navigator.userAgentData.mobile === true) return true;
    const desktopUa = /Windows NT|Macintosh|X11|CrOS/i.test(ua);
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return !desktopUa;
    return false;
  }

  function isInstallGateActive() {
    return Boolean(installGate) && document.documentElement.classList.contains('install-gated');
  }

  function isDesktopInstallGate() {
    return isInstallGateActive() && document.documentElement.classList.contains('install-desktop');
  }

  function appendStep(parts, list) {
    const target = list || installSteps;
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
    target.appendChild(li);
  }

  function renderInstallSteps(list) {
    list.innerHTML = '';
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);

    if (location.protocol === 'file:') {
      appendStep(['Open the hosted ', { bold: 'https://' }, ' version of Moneybox in your browser.'], list);
      appendStep(['Tap ', { bold: 'Install app' }, ' again to save it for offline use.'], list);
    } else if (isIOS) {
      appendStep(['Tap the ', { bold: 'Share' }, ' button in Safari.'], list);
      appendStep(['Scroll down and tap ', { bold: 'Add to Home Screen' }, '.'], list);
      appendStep(['Tap ', { bold: 'Add' }, ' to launch Moneybox offline like an app.'], list);
    } else if (isAndroid) {
      appendStep(['Open your browser menu (', { bold: '⋮' }, ').'], list);
      appendStep(['Tap ', { bold: 'Install app' }, ' or ', { bold: 'Add to Home screen' }, '.'], list);
      appendStep(['Confirm to keep Moneybox available offline.'], list);
    } else {
      appendStep(['Click the ', { bold: 'Install' }, ' icon in your browser address bar, or open the browser menu.'], list);
      appendStep(['Choose ', { bold: 'Install Moneybox' }, ' (or ', { bold: 'Add to Dock' }, ' on Safari).'], list);
      appendStep(['Open Moneybox anytime from your apps list, even offline.'], list);
    }
  }

  function openInstallModal() {
    if (isTutorialActive()) return;
    renderInstallSteps(installSteps);
    openModal(installModal, installCloseBtn, menuOpenBtn);
  }

  function toggleGateInstructions(show) {
    if (isDesktopInstallGate()) return;
    if (!installGateInstructions || !installGateSteps) return;
    const shouldShow = typeof show === 'boolean' ? show : installGateInstructions.hidden;
    if (shouldShow) {
      renderInstallSteps(installGateSteps);
      installGateInstructions.hidden = false;
    } else {
      installGateInstructions.hidden = true;
    }
    if (installGateHelp) installGateHelp.setAttribute('aria-expanded', shouldShow ? 'true' : 'false');
  }

  function markInstallGateInstalled() {
    if (!installGate) return;
    installGate.classList.add('is-installed');
    if (installGateTitle) installGateTitle.textContent = 'Moneybox is installed';
    if (installGateCopy) installGateCopy.textContent = 'Open Moneybox from your home screen or apps list to continue. This browser tab will stay locked.';
    if (installGateActions) installGateActions.hidden = true;
    if (installGateInstructions) installGateInstructions.hidden = true;
    if (installGateHelp) installGateHelp.setAttribute('aria-expanded', 'false');
    if (installGateStatus) {
      installGateStatus.textContent = 'Install complete. Launch the installed Moneybox app to start using it.';
      installGateStatus.hidden = false;
    }
    if (installGateNote) installGateNote.hidden = true;
  }

  function handleAppInstalled() {
    deferredInstallPrompt = null;
    if (installAppBtn) installAppBtn.hidden = true;
    if (isStandaloneApp()) {
      document.documentElement.classList.remove('install-gated');
    } else {
      markInstallGateInstalled();
    }
    if (!installConfirmationShown) {
      installConfirmationShown = true;
      showToast('Moneybox installed');
    }
  }

  async function requestInstall() {
    if (isTutorialActive() || isDesktopInstallGate()) return;
    if (deferredInstallPrompt) {
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          handleAppInstalled();
        } else if (isInstallGateActive()) {
          toggleGateInstructions(true);
        }
      } catch (err) {
        if (isInstallGateActive()) toggleGateInstructions(true);
        else openInstallModal();
      }
    } else if (isInstallGateActive()) {
      toggleGateInstructions(true);
    } else {
      openInstallModal();
    }
  }

  function syncInstallGate() {
    const installed = isStandaloneApp();
    document.documentElement.classList.toggle('install-gated', !installed);
    document.documentElement.classList.toggle('install-desktop', !installed && !isPhoneOrTabletDevice());
  }

  function updateInstallButtonVisibility() {
    if (!installAppBtn) return;
    installAppBtn.hidden = isStandaloneApp();
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallButtonVisibility();
  });

  window.addEventListener('appinstalled', handleAppInstalled);

  if (installGateBtn) {
    installGateBtn.addEventListener('click', requestInstall);
  }

  if (installGateHelp) {
    installGateHelp.addEventListener('click', () => toggleGateInstructions());
  }

  if (installAppBtn) {
    updateInstallButtonVisibility();
    installAppBtn.addEventListener('click', () => {
      if (isTutorialActive()) return;
      closeDrawer(false);
      requestInstall();
    });
  }

  if (installCloseBtn && installModal) {
    installCloseBtn.addEventListener('click', () => closeModal(installModal));
  }

  /* Init */
  syncInstallGate();
  loadState();
  recalcDimensions();
  showFirstVisitTutorial =
    !hasSavedGoal &&
    !(window.MoneyboxTutorial && window.MoneyboxTutorial.hasSeen());

  if (!hasSavedGoal) {
    document.body.classList.add('onboarding');
    navigateTo('goal', true, { goalMode: 'onboarding' });
  } else {
    updateConfigChrome();
    populateJumpSelect();
    updateStats();
    renderActivity();
    renderBlocks();
    renderGoalsPage();
    navigateTo('dashboard', true);
  }

  /* Offline PWA service worker with actionable Reload toast */
  function markUpdateReady() {
    updateReady = true;
    if (!updateDismissed) showUpdateToast();
  }

  function checkForServiceWorkerUpdate() {
    if (!swRegistration) return;
    swRegistration.update().catch(() => {});
  }

  function watchUpdateWorker(worker, controlled) {
    if (!worker || !controlled) return;
    const checkState = () => {
      if (worker.state === 'installed' || worker.state === 'activated') {
        markUpdateReady();
      }
    };
    checkState();
    worker.addEventListener('statechange', checkState);
  }

  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1')
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        swRegistration = reg;
        const controlled = hasSeenController;
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          watchUpdateWorker(worker, hasSeenController || Boolean(navigator.serviceWorker.controller));
        });
        if (reg.installing) watchUpdateWorker(reg.installing, controlled);
        if (reg.waiting && controlled) markUpdateReady();
        checkForServiceWorkerUpdate();
      }).catch(() => {});
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hasSeenController) {
        hasSeenController = true;
        return;
      }
      markUpdateReady();
    });

    window.addEventListener('online', checkForServiceWorkerUpdate);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (updateReady && updateDismissed) {
        updateDismissed = false;
        showUpdateToast();
      }
      checkForServiceWorkerUpdate();
    });
  }

  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }
})();
