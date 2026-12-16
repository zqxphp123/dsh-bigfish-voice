'use strict';
(() => {
  const b = document.getElementById('bubble'), api = window.bigfishDesktop;
  let placement = 'above', anchorY = 184, tailX = 160;
  function layout(show) {
    b.dataset.placement = placement;
    b.style.setProperty('--tail-x', Math.max(34, Math.min(286, tailX)) + 'px');
    if (placement === 'above') { b.style.top = 'auto'; b.style.bottom = Math.max(40, Math.min(232, 260 - anchorY + 14)) + 'px'; }
    else { b.style.bottom = 'auto'; b.style.top = Math.max(28, Math.min(206, anchorY + 12)) + 'px'; }
    if (show) b.classList.add('show');
  }
  api.onLayout((s) => { if (!s) return; placement = s.placement === 'below' ? 'below' : 'above'; anchorY = Number(s.tailY) || anchorY; tailX = Number(s.tailX) || tailX; layout(b.dataset.text === '1'); });
  api.onState((s) => { const text = String(s && s.bubble || ''); if (text) { if (b.textContent !== text) b.textContent = text; b.dataset.text = '1'; placement = s.placement === 'below' ? 'below' : 'above'; layout(true); } else { b.classList.remove('show'); b.dataset.text = '0'; } });
})();
