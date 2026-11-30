/*
 * Drawn on top of the app while the tutorial is recorded (it is never part of the product):
 * a visible mouse pointer with a ripple on every click, a chapter title that slides in at the
 * start of each chapter, and callouts that ring part of the screen with a short label.
 * The recorder drives it through window.__tut.
 */
(() => {
  if (window.__tut) return;
  const css = `
  /* Background blur is very slow to draw without a graphics card; a plain dim looks the same on video. */
  *,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
  #tut-root{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:'Inter Tight Variable','Inter Tight',system-ui,sans-serif}
  #tut-cursor{position:absolute;left:0;top:0;width:26px;height:26px;will-change:transform;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
  .tut-ripple{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid rgba(43,127,255,.9);background:rgba(43,127,255,.18);animation:tut-rip .55s ease-out forwards}
  @keyframes tut-rip{from{transform:scale(.25);opacity:1}to{transform:scale(1.35);opacity:0}}
  #tut-chapter{position:absolute;left:50%;bottom:34px;transform:translate(-50%,140%);opacity:0;transition:transform .7s cubic-bezier(.2,.8,.2,1),opacity .5s;display:flex;align-items:center;gap:14px;padding:12px 22px 12px 12px;border-radius:999px;background:rgba(17,17,17,.92);color:#f3f3f1;box-shadow:0 18px 50px rgba(0,0,0,.28)}
  #tut-chapter.on{transform:translate(-50%,0);opacity:1}
  #tut-chapter .n{display:grid;place-items:center;min-width:38px;height:38px;padding:0 10px;border-radius:999px;background:#f3f3f1;color:#111;font-weight:600;font-size:15px;font-variant-numeric:tabular-nums}
  #tut-chapter .t{font-size:19px;font-weight:600;letter-spacing:-.01em;white-space:nowrap}
  #tut-chapter .s{font-size:14px;color:rgba(243,243,241,.7);white-space:nowrap}
  .tut-spot{position:absolute;border-radius:14px;box-shadow:0 0 0 3px #2b7fff,0 0 0 9px rgba(43,127,255,.22);transition:opacity .35s;opacity:0}
  .tut-spot.on{opacity:1}
  .tut-label{position:absolute;max-width:340px;padding:9px 14px;border-radius:12px;background:#2b7fff;color:#fff;font-size:15px;font-weight:550;line-height:1.3;box-shadow:0 10px 28px rgba(43,127,255,.35);transition:opacity .35s,transform .35s;opacity:0;transform:translateY(6px)}
  .tut-label.on{opacity:1;transform:none}
  `;
  const style = document.createElement('style');
  style.textContent = css;
  const root = document.createElement('div');
  root.id = 'tut-root';
  root.innerHTML =
    '<svg id="tut-cursor" viewBox="0 0 26 26"><path d="M4 2.5 L4 21 L9.2 16.2 L12.6 23.8 L16 22.3 L12.7 14.9 L20 14.6 Z" fill="#111" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/></svg>' +
    '<div id="tut-chapter"><span class="n"></span><span><span class="t" style="display:block"></span><span class="s" style="display:block"></span></span></div>';
  let pos = { x: -100, y: -100 };
  try {
    const saved = JSON.parse(sessionStorage.getItem('tut.pos') || 'null');
    if (saved) pos = saved;
  } catch {}
  const mount = () => {
    if (!document.documentElement.contains(root)) {
      document.documentElement.appendChild(style);
      document.documentElement.appendChild(root);
    }
    place();
  };
  const place = () => {
    const c = root.querySelector('#tut-cursor');
    if (c) c.style.transform = `translate(${pos.x - 4}px, ${pos.y - 2}px)`;
  };
  window.addEventListener(
    'mousemove',
    (e) => {
      pos = { x: e.clientX, y: e.clientY };
      place();
      try {
        sessionStorage.setItem('tut.pos', JSON.stringify(pos));
      } catch {}
    },
    true,
  );
  window.addEventListener(
    'mousedown',
    (e) => {
      const r = document.createElement('div');
      r.className = 'tut-ripple';
      r.style.left = e.clientX + 'px';
      r.style.top = e.clientY + 'px';
      root.appendChild(r);
      setTimeout(() => r.remove(), 700);
    },
    true,
  );
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  // React can replace the whole document body: keep the overlay attached.
  setInterval(mount, 500);

  let chapterTimer = 0;
  window.__tut = {
    chapter(n, title, sub, ms = 4200) {
      mount();
      const el = root.querySelector('#tut-chapter');
      el.querySelector('.n').textContent = n;
      el.querySelector('.t').textContent = title;
      el.querySelector('.s').textContent = sub || '';
      el.querySelector('.s').style.display = sub ? 'block' : 'none';
      el.classList.add('on');
      clearTimeout(chapterTimer);
      chapterTimer = setTimeout(() => el.classList.remove('on'), ms);
    },
    /** Ring a rectangle (CSS pixels) with a label beside it, for `ms`. */
    spot(rect, text, ms = 3200, side = 'auto') {
      mount();
      const pad = 8;
      const box = document.createElement('div');
      box.className = 'tut-spot';
      Object.assign(box.style, { left: rect.x - pad + 'px', top: rect.y - pad + 'px', width: rect.width + pad * 2 + 'px', height: rect.height + pad * 2 + 'px' });
      root.appendChild(box);
      let label = null;
      if (text) {
        label = document.createElement('div');
        label.className = 'tut-label';
        label.textContent = text;
        root.appendChild(label);
        const w = label.offsetWidth;
        const h = label.offsetHeight;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        let where = side;
        if (where === 'auto') where = rect.y + rect.height + pad + 14 + h < vh - 90 ? 'below' : rect.y - pad - 14 - h > 10 ? 'above' : rect.x + rect.width + pad + 14 + w < vw ? 'right' : 'left';
        let x = rect.x + rect.width / 2 - w / 2;
        let y = rect.y + rect.height + pad + 14;
        if (where === 'above') y = rect.y - pad - 14 - h;
        if (where === 'right') {
          x = rect.x + rect.width + pad + 14;
          y = rect.y + rect.height / 2 - h / 2;
        }
        if (where === 'left') {
          x = rect.x - pad - 14 - w;
          y = rect.y + rect.height / 2 - h / 2;
        }
        label.style.left = Math.max(12, Math.min(vw - w - 12, x)) + 'px';
        label.style.top = Math.max(12, Math.min(vh - h - 12, y)) + 'px';
      }
      requestAnimationFrame(() => {
        box.classList.add('on');
        label?.classList.add('on');
      });
      setTimeout(() => {
        box.classList.remove('on');
        label?.classList.remove('on');
        setTimeout(() => {
          box.remove();
          label?.remove();
        }, 400);
      }, ms);
    },
  };
})();
