// Phone gesture: swipe right from the left part of the screen opens the song list, swipe left closes it.
// The list follows the finger. See CLAUDE.md "Mobile layout rules".
const EDGE = 20;        // px: iOS starts its own "go back" swipe here, so touches in this strip are taken over
const START_ZONE = 0.4; // fraction of the screen width where an opening swipe may start (Android keeps the very edge for itself)
const SLOP = 8;         // px before deciding between horizontal swipe and vertical scroll

export function initSwipe() {
  const phone = matchMedia('(max-width: 760px)');
  const bar = document.querySelector('#sidebar');
  const content = document.querySelector('#content');
  const isOpen = () => document.body.classList.contains('sidebar-open');
  let g = null; // gesture in progress

  const release = () => { bar.style.transition = ''; bar.style.transform = ''; bar.style.visibility = ''; };
  const cancel = () => { if (g?.mode === 'swipe') release(); g = null; };

  document.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) { cancel(); return; } // pinch
    if (!phone.matches || (window.visualViewport?.scale || 1) > 1.01) return;
    const t = e.touches[0];
    const open = isOpen();
    // rows that scroll sideways themselves keep their own gesture
    if (e.target.closest('.toggles, .chips, input')) return;
    if (!open && t.clientX > innerWidth * START_ZONE) return;
    const edge = !open && t.clientX < EDGE && !e.target.closest('button, a, label');
    if (edge && e.cancelable) e.preventDefault();
    g = { open, edge, x: t.clientX, y: t.clientY, lastY: t.clientY, dx: 0, at: e.timeStamp, mode: '' };
  }, { passive: false });

  document.addEventListener('touchmove', (e) => {
    if (!g) return;
    const t = e.touches[0];
    const dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (!g.mode) {
      if (Math.hypot(dx, dy) < SLOP) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.2 && (g.open ? dx < 0 : dx > 0)) g.mode = 'swipe';
      else if (g.edge) g.mode = 'scroll';
      else { g = null; return; }
    }
    if (g.mode === 'scroll') { // the edge strip's native scrolling was cancelled at touchstart: do it by hand
      content.scrollTop -= t.clientY - g.lastY;
      g.lastY = t.clientY;
      return;
    }
    if (e.cancelable) e.preventDefault();
    g.dx = dx;
    const w = bar.offsetWidth;
    bar.style.transition = 'none';
    bar.style.visibility = 'visible';
    bar.style.transform = `translateX(${Math.min(0, Math.max(-w, (g.open ? 0 : -w) + dx))}px)`;
  }, { passive: false });

  document.addEventListener('touchend', (e) => {
    if (g?.mode === 'swipe') {
      const dist = g.open ? -g.dx : g.dx;
      const speed = dist / Math.max(1, e.timeStamp - g.at); // px/ms
      if (dist > bar.offsetWidth * 0.3 || (dist > 30 && speed > 0.3)) document.body.classList.toggle('sidebar-open', !g.open);
      void bar.offsetWidth; // start the settling transition from where the finger left it
      release();
    }
    g = null;
  });
  document.addEventListener('touchcancel', cancel);
}
