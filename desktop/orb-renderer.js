'use strict';
(async () => {
  const orb = document.getElementById('orb'), art = document.getElementById('art'), api = window.bigfishDesktop;
  try { art.innerHTML = await api.getOrbSvg(); } catch { /* ignore */ }
  let svg = art.querySelector('svg'); if (svg) svg.classList.add('bf-svg');
  function setMood(mood) { const m = mood || 'sleep'; if (svg) svg.dataset.mood = m; for (const c of ['sleep','idle','listening','thinking','speaking','live','error','needs','off']) orb.classList.remove(c); orb.classList.add(m); orb.classList.toggle('s-off', m === 'off' || m === 'sleep'); }
  api.onState((s) => { setMood(s && s.mood); if (orb) orb.style.setProperty('--bf-talk', String((s && s.talk) || 0)); });
  let dragging = false, moved = false, lx = 0, ly = 0, sx = 0, sy = 0;
  function interactive(on) { try { api.setInteractive(on); } catch { /* ignore */ } }
  orb.addEventListener('mouseenter', () => interactive(true));
  orb.addEventListener('mouseleave', () => { if (!dragging) interactive(false); });
  orb.addEventListener('pointerenter', () => interactive(true));
  orb.addEventListener('pointerleave', () => { if (!dragging) interactive(false); });
  orb.addEventListener('pointerdown', (e) => { if (e.button !== undefined && e.button !== 0) return; dragging = true; moved = false; lx = e.screenX; ly = e.screenY; sx = e.screenX; sy = e.screenY; try { orb.setPointerCapture(e.pointerId); } catch { /* ignore */ } orb.classList.add('dragging'); e.preventDefault(); });
  orb.addEventListener('pointermove', (e) => { if (!dragging) return; const dx = e.screenX - lx, dy = e.screenY - ly; if (!dx && !dy) return; if (Math.abs(e.screenX - sx) + Math.abs(e.screenY - sy) > 3) moved = true; if (moved) api.dragBy(dx, dy); lx = e.screenX; ly = e.screenY; });
  function end(e) { if (!dragging) return; dragging = false; orb.classList.remove('dragging'); try { if (e && e.pointerId !== undefined) orb.releasePointerCapture(e.pointerId); } catch { /* ignore */ } if (moved) api.dragEnd(); if (!moved) api.click(); setTimeout(() => interactive(false), 60); }
  orb.addEventListener('pointerup', (e) => { if (!dragging) return; end(e); });
  orb.addEventListener('pointercancel', () => { if (dragging) { dragging = false; orb.classList.remove('dragging'); api.dragEnd(); } });
  window.addEventListener('blur', () => { if (dragging) { dragging = false; orb.classList.remove('dragging'); api.dragEnd(); } });
  api.ready();
})();
