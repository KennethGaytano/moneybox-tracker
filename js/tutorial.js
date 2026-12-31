(function () {
  'use strict';

  const SEEN_KEY = 'moneybox_tutorial_seen_v1';
  const MOBILE_BREAKPOINT = 720;
  const VIEWPORT_MARGIN = 12;
  const TOOLTIP_GAP = 16;
  const HIGHLIGHT_PADDING = 6;
  const DRAWER_WAIT_MS = 260;

  /* Edit this array to change the tutorial copy, targets, or add more steps. */
  const STEPS = [
    {
      target: '#dash-go-goal',
      text: 'Set your target amount and how much each drop is worth.'
    },
    {
      target: '.kpi-card:nth-child(1), .kpi-card:nth-child(2)',
      text: "See how much you've saved and how much is left."
    },
    {
      target: '.nav-btn[data-page="checklist"]',
      mobileTarget: '.bottom-nav-btn[data-page="checklist"]',
      requiresDrawer: true,
      text: 'Open the checklist and tap a square each time you save a drop.'
    },
    {
      target: '.nav-btn[data-page="goals"]',
      mobileTarget: '.bottom-nav-btn[data-page="goals"]',
      requiresDrawer: true,
      text: "Add more savings goals and switch between them here. Your data stays on this phone. Back it up so you don't lose it."
    }
  ];

  let active = false;
  let stepIndex = 0;
  let stepToken = 0;
  let drawerOpenedByTutorial = false;
  let lastFocused = null;
  let layer = null;
  let spotlight = null;
  let tooltip = null;
  let arrow = null;
  let textEl = null;
  let countEl = null;
  let nextBtn = null;
  let closeBtn = null;
  let scrollRaf = 0;
  let resizeTimer = 0;
  let drawerTimer = 0;

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function hasSeen() {
    try {
      return localStorage.getItem(SEEN_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function markSeen() {
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch (err) {}
  }

  function isActive() {
    return active;
  }

  function isMobileViewport() {
    return window.innerWidth <= MOBILE_BREAKPOINT;
  }

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function resolveTargets(step) {
    if (!step) return [];
    const selector = (isMobileViewport() && step.mobileTarget) ? step.mobileTarget : step.target;
    if (!selector) return [];
    return Array.from(document.querySelectorAll(selector)).filter(isElementVisible);
  }

  function needsDrawer(step) {
    return Boolean(step && step.requiresDrawer && !(isMobileViewport() && step.mobileTarget));
  }

  function openDrawerForTutorial() {
    const drawer = document.getElementById('nav-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    const menuOpenBtn = document.getElementById('btn-menu-open');
    if (!drawer || drawer.classList.contains('open')) return false;
    drawer.classList.add('open');
    if (backdrop) backdrop.classList.add('open');
    if (menuOpenBtn) menuOpenBtn.setAttribute('aria-expanded', 'true');
    drawerOpenedByTutorial = true;
    return true;
  }

  function closeTutorialDrawer() {
    if (!drawerOpenedByTutorial) return;
    const drawer = document.getElementById('nav-drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    const menuOpenBtn = document.getElementById('btn-menu-open');
    if (drawer) drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
    if (menuOpenBtn) menuOpenBtn.setAttribute('aria-expanded', 'false');
    drawerOpenedByTutorial = false;
  }

  function prepareStep(step) {
    if (needsDrawer(step)) {
      const opened = openDrawerForTutorial();
      if (opened) {
        return new Promise((resolve) => {
          clearTimeout(drawerTimer);
          drawerTimer = setTimeout(resolve, DRAWER_WAIT_MS);
        });
      }
    } else if (drawerOpenedByTutorial) {
      closeTutorialDrawer();
    }
    return Promise.resolve();
  }

  function unionRect(targets) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    targets.forEach((el) => {
      const rect = el.getBoundingClientRect();
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    });
    return {
      left,
      top,
      right,
      bottom,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top)
    };
  }

  function hasFixedAncestor(el) {
    let node = el;
    while (node && node !== document.body) {
      if (window.getComputedStyle(node).position === 'fixed') return true;
      node = node.parentElement;
    }
    return false;
  }

  function scrollTargetsIntoView(targets) {
    if (!targets.length) return;
    if (targets.some(hasFixedAncestor)) return;
    const rect = unionRect(targets);
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const fullyVisible =
      rect.top >= 20 &&
      rect.bottom <= viewportHeight - 20 &&
      rect.left >= 0 &&
      rect.right <= viewportWidth;
    if (fullyVisible) return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    targets[0].scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'center',
      inline: 'nearest'
    });
  }

  function mount() {
    if (layer) return;
    layer = document.createElement('div');
    layer.className = 'tutorial-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML =
      '<div class="tutorial-blocker" aria-hidden="true"></div>' +
      '<div class="tutorial-spotlight" aria-hidden="true"></div>' +
      '<div class="tutorial-tooltip" role="dialog" aria-modal="true" aria-labelledby="tutorial-text">' +
        '<div class="tutorial-arrow" aria-hidden="true"></div>' +
        '<p class="tutorial-text" id="tutorial-text"></p>' +
        '<div class="tutorial-footer">' +
          '<span class="tutorial-count" aria-live="polite"></span>' +
          '<button type="button" class="tutorial-next">Next</button>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="tutorial-close" aria-label="Skip tutorial">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
          '<line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/>' +
        '</svg>' +
      '</button>';
    document.body.appendChild(layer);

    spotlight = layer.querySelector('.tutorial-spotlight');
    tooltip = layer.querySelector('.tutorial-tooltip');
    arrow = layer.querySelector('.tutorial-arrow');
    textEl = layer.querySelector('.tutorial-text');
    countEl = layer.querySelector('.tutorial-count');
    nextBtn = layer.querySelector('.tutorial-next');
    closeBtn = layer.querySelector('.tutorial-close');

    const blocker = layer.querySelector('.tutorial-blocker');
    blocker.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    nextBtn.addEventListener('click', handleNext);
    closeBtn.addEventListener('click', finish);
    layer.addEventListener('wheel', (event) => event.preventDefault(), { passive: false });
    layer.addEventListener('touchmove', (event) => event.preventDefault(), { passive: false });
  }

  function handleNext() {
    if (!active) return;
    if (stepIndex >= STEPS.length - 1) {
      finish();
    } else {
      goToStep(stepIndex + 1);
    }
  }

  function setArrowPlacement(placement, tooltipX, tooltipY, tooltipWidth, tooltipHeight, anchor) {
    tooltip.dataset.placement = placement;
    arrow.style.left = '';
    arrow.style.top = '';
    arrow.style.right = '';
    arrow.style.bottom = '';
    if (placement === 'bottom' || placement === 'top') {
      const centerX = anchor.left + anchor.width / 2;
      const x = clamp(centerX - tooltipX, 20, Math.max(20, tooltipWidth - 20));
      arrow.style.left = x + 'px';
    } else {
      const centerY = anchor.top + anchor.height / 2;
      const y = clamp(centerY - tooltipY, 20, Math.max(20, tooltipHeight - 20));
      arrow.style.top = y + 'px';
    }
  }

  function positionTooltip(anchor) {
    const maxWidth = Math.min(280, window.innerWidth - VIEWPORT_MARGIN * 2);
    tooltip.style.maxWidth = maxWidth + 'px';
    const tooltipWidth = tooltip.offsetWidth;
    const tooltipHeight = tooltip.offsetHeight;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const spaces = {
      bottom: viewportHeight - anchor.bottom - VIEWPORT_MARGIN,
      top: anchor.top - VIEWPORT_MARGIN,
      right: viewportWidth - anchor.right - VIEWPORT_MARGIN,
      left: anchor.left - VIEWPORT_MARGIN
    };
    const fits = {
      bottom: spaces.bottom >= tooltipHeight + TOOLTIP_GAP,
      top: spaces.top >= tooltipHeight + TOOLTIP_GAP,
      right: spaces.right >= tooltipWidth + TOOLTIP_GAP,
      left: spaces.left >= tooltipWidth + TOOLTIP_GAP
    };

    let placement = ['bottom', 'top', 'right', 'left'].find((side) => fits[side]);
    if (!placement) {
      placement = ['bottom', 'top', 'right', 'left'].reduce((best, side) => {
        const need = (side === 'bottom' || side === 'top') ? tooltipHeight : tooltipWidth;
        const bestNeed = (best === 'bottom' || best === 'top') ? tooltipHeight : tooltipWidth;
        return (spaces[side] / Math.max(1, need)) > (spaces[best] / Math.max(1, bestNeed)) ? side : best;
      }, 'bottom');
    }

    let x;
    let y;
    if (placement === 'bottom' || placement === 'top') {
      x = anchor.left + anchor.width / 2 - tooltipWidth / 2;
      y = placement === 'bottom'
        ? anchor.bottom + TOOLTIP_GAP
        : anchor.top - TOOLTIP_GAP - tooltipHeight;
    } else {
      y = anchor.top + anchor.height / 2 - tooltipHeight / 2;
      x = placement === 'right'
        ? anchor.right + TOOLTIP_GAP
        : anchor.left - TOOLTIP_GAP - tooltipWidth;
    }

    const maxX = Math.max(VIEWPORT_MARGIN, viewportWidth - tooltipWidth - VIEWPORT_MARGIN);
    const maxY = Math.max(VIEWPORT_MARGIN, viewportHeight - tooltipHeight - VIEWPORT_MARGIN);
    x = clamp(x, VIEWPORT_MARGIN, maxX);
    y = clamp(y, VIEWPORT_MARGIN, maxY);

    tooltip.style.left = Math.round(x) + 'px';
    tooltip.style.top = Math.round(y) + 'px';
    setArrowPlacement(placement, x, y, tooltipWidth, tooltipHeight, anchor);
  }

  function positionTargets(targets) {
    if (!targets.length) return;
    const rect = unionRect(targets);
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const left = Math.max(0, rect.left - HIGHLIGHT_PADDING);
    const top = Math.max(0, rect.top - HIGHLIGHT_PADDING);
    const right = Math.min(viewportWidth, rect.right + HIGHLIGHT_PADDING);
    const bottom = Math.min(viewportHeight, rect.bottom + HIGHLIGHT_PADDING);
    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);

    spotlight.style.left = Math.round(left) + 'px';
    spotlight.style.top = Math.round(top) + 'px';
    spotlight.style.width = Math.round(width) + 'px';
    spotlight.style.height = Math.round(height) + 'px';

    const anchor = {
      left: rect.left - HIGHLIGHT_PADDING,
      top: rect.top - HIGHLIGHT_PADDING,
      right: rect.right + HIGHLIGHT_PADDING,
      bottom: rect.bottom + HIGHLIGHT_PADDING,
      width: rect.width + HIGHLIGHT_PADDING * 2,
      height: rect.height + HIGHLIGHT_PADDING * 2
    };
    positionTooltip(anchor);
  }

  function updatePositions() {
    if (!active) return;
    const step = STEPS[stepIndex];
    const targets = resolveTargets(step);
    if (!targets.length) return;
    positionTargets(targets);
  }

  function schedulePositionUpdate() {
    if (!active || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      updatePositions();
    });
  }

  function showStep(step, index) {
    textEl.textContent = step.text;
    countEl.textContent = (index + 1) + '/' + STEPS.length;
    nextBtn.textContent = index === STEPS.length - 1 ? 'OK' : 'Next';
    const targets = resolveTargets(step);
    if (!targets.length) {
      if (index + 1 < STEPS.length) goToStep(index + 1);
      else finish();
      return;
    }
    scrollTargetsIntoView(targets);
    positionTargets(targets);
    nextBtn.focus({ preventScroll: true });
  }

  function goToStep(index) {
    if (!active) return;
    if (index >= STEPS.length) {
      finish();
      return;
    }
    const token = ++stepToken;
    const step = STEPS[index];
    stepIndex = index;
    prepareStep(step).then(() => {
      if (!active || token !== stepToken) return;
      showStep(step, index);
    });
  }

  function handleKeydown(event) {
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish();
      return;
    }
    if (event.key === 'Tab') {
      const focusables = [nextBtn, closeBtn].filter(Boolean);
      if (!focusables.length) return;
      event.preventDefault();
      event.stopPropagation();
      const current = focusables.indexOf(document.activeElement);
      const next = event.shiftKey
        ? (current <= 0 ? focusables.length - 1 : current - 1)
        : (current === -1 || current === focusables.length - 1 ? 0 : current + 1);
      focusables[next].focus();
    }
  }

  function handleViewportChange() {
    if (!active) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!active) return;
      const step = STEPS[stepIndex];
      const token = stepToken;
      prepareStep(step).then(() => {
        if (!active || token !== stepToken) return;
        const targets = resolveTargets(step);
        if (!targets.length) return;
        scrollTargetsIntoView(targets);
        positionTargets(targets);
      });
    }, 120);
  }

  function start() {
    if (active) return;
    if (!STEPS.length) return;
    mount();
    active = true;
    stepIndex = 0;
    lastFocused = document.activeElement;
    document.addEventListener('keydown', handleKeydown, true);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    window.addEventListener('scroll', schedulePositionUpdate, true);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleViewportChange);
      window.visualViewport.addEventListener('scroll', schedulePositionUpdate);
    }
    layer.setAttribute('aria-hidden', 'false');
    layer.classList.add('visible');
    goToStep(0);
  }

  function finish() {
    if (!active) return;
    active = false;
    stepToken++;
    clearTimeout(resizeTimer);
    clearTimeout(drawerTimer);
    if (scrollRaf) cancelAnimationFrame(scrollRaf);
    scrollRaf = 0;
    markSeen();
    document.removeEventListener('keydown', handleKeydown, true);
    window.removeEventListener('resize', handleViewportChange);
    window.removeEventListener('orientationchange', handleViewportChange);
    window.removeEventListener('scroll', schedulePositionUpdate, true);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', handleViewportChange);
      window.visualViewport.removeEventListener('scroll', schedulePositionUpdate);
    }
    closeTutorialDrawer();
    if (layer) {
      layer.classList.remove('visible');
      layer.setAttribute('aria-hidden', 'true');
    }
    const restore = lastFocused;
    lastFocused = null;
    if (restore && document.contains(restore) && typeof restore.focus === 'function') {
      setTimeout(() => {
        try { restore.focus({ preventScroll: true }); } catch (err) {}
      }, 0);
    }
  }

  window.MoneyboxTutorial = {
    steps: STEPS,
    start: start,
    finish: finish,
    hasSeen: hasSeen,
    markSeen: markSeen,
    isActive: isActive
  };
})();
