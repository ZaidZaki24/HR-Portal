import React, { useEffect, useRef } from 'react';
import { SignalRings } from './SignalRings';

// Reads the accent as "r, g, b" so the rain follows the active theme.
const readAccentRgb = (el) => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--color-accent)';
  el.appendChild(probe);
  const rgb = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g)?.slice(0, 3).join(', ') || '47, 224, 196';
  probe.remove();
  return rgb;
};

// A soft streak sprite: transparent tail fading into a bright head.
const makeSprite = (rgb) => {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 160;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, `rgba(${rgb}, 0)`);
  grad.addColorStop(0.75, `rgba(${rgb}, 0.55)`);
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
  g.fillStyle = grad;
  g.fillRect(1, 0, 2, c.height);
  return c;
};

const useRain = (canvasRef, density) => {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    let width = 0;
    let height = 0;
    let drops = [];
    let sprite = makeSprite(readAccentRgb(canvas.parentElement));
    let frame = 0;
    let last = performance.now();

    const spawn = (anywhere) => ({
      x: Math.random() * width,
      y: anywhere ? Math.random() * height : -Math.random() * height * 0.3,
      len: 40 + Math.random() * 120,
      speed: 260 + Math.random() * 620,
      alpha: 0.06 + Math.random() * 0.3,
      w: Math.random() < 0.15 ? 2 : 1
    });

    const resize = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(240, Math.round((width * height) / density));
      drops = Array.from({ length: count }, () => spawn(true));
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      for (const d of drops) {
        ctx.globalAlpha = d.alpha;
        ctx.drawImage(sprite, d.x, d.y - d.len, d.w, d.len);
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (let i = 0; i < drops.length; i++) {
        const d = drops[i];
        d.y += d.speed * dt;
        if (d.y - d.len > height) drops[i] = spawn(false);
      }
      draw();
      frame = requestAnimationFrame(tick);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      if (reduceMotion) draw();
      else frame = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (document.hidden) cancelAnimationFrame(frame);
      else start();
    };

    // Re-tint when the theme switches.
    const themeObserver = new MutationObserver(() => {
      sprite = makeSprite(readAccentRgb(canvas.parentElement));
      if (reduceMotion) draw();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    const resizeObserver = new ResizeObserver(() => {
      resize();
      if (reduceMotion) draw();
    });
    resizeObserver.observe(canvas);

    resize();
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      themeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [canvasRef, density]);
};

// Futuristic backdrop behind the app and login: a faint grid, concentric signal
// rings with a slow ripple, and soft teal rain. Sits behind frosted-glass panels.
// variant "login" is denser with the rings behind the wordmark; "app" is quieter.
// Fixed to the viewport so it always fills the screen, however far the page scrolls.
export const AmbientBackdrop = ({ variant = 'app' }) => {
  const canvasRef = useRef(null);
  const isHero = variant === 'login';
  useRain(canvasRef, isHero ? 9000 : 16000);

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-ground" aria-hidden="true">
      <div
        className={`absolute inset-0 ${
          isHero
            ? 'bg-[radial-gradient(45%_60%_at_28%_50%,color-mix(in_oklab,var(--color-accent)_14%,transparent),transparent_70%)]'
            : 'bg-[radial-gradient(50%_45%_at_70%_0%,color-mix(in_oklab,var(--color-accent)_12%,transparent),transparent_70%),radial-gradient(40%_40%_at_10%_100%,color-mix(in_oklab,var(--color-brand-c)_9%,transparent),transparent_70%)]'
        }`}
      />
      <div className="ambient-grid absolute inset-0" />

      <SignalRings className={isHero ? 'left-[28%] top-1/2' : 'left-[62%] top-[14%]'} />

      <canvas ref={canvasRef} className={`absolute inset-0 w-full h-full ${isHero ? 'opacity-90' : 'opacity-70'} light:opacity-40`} />

      {/* Vignette keeps the edges calm */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,color-mix(in_oklab,var(--color-ground)_85%,transparent))]" />
    </div>
  );
};
