"use client";

import { createTimer } from "animejs";
import { useEffect, useRef } from "react";

/*
 * The name in the footer, drawn in square dots: grey, with an orange glint running across it. The text is painted small
 * on a hidden canvas, one pixel a dot (red is how bright, green marks the orange part), and each pixel becomes a dot sized
 * by its brightness. Dots under the pointer swell, step aside and warm to orange. It holds still for people who ask for
 * less motion (the pointer still works), and redraws when the theme changes, since grey dots take the text colour.
 */

const ORANGE = ["#ffb27a", "#ff8a3d", "#ff5a1f", "#d9400c"];
const N = (v: number) => `rgb(${Math.round(v * 255)},0,0)`;
const A = (v: number) => `rgb(${Math.round(v * 255)},255,0)`;

function paint(c: CanvasRenderingContext2D, w: number, h: number, t: number) {
  c.font = `600 ${Math.round(h * 0.95)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  c.textBaseline = "alphabetic";
  const text = "voxium";
  const tw = c.measureText(text).width;
  const scale = Math.min(1, (w * 0.98) / tw);
  c.save();
  c.translate((w - tw * scale) / 2, h * 0.78);
  c.scale(scale, 1);
  const g = c.createLinearGradient(0, 0, tw, 0);
  const p = ((t * 0.08) % 1.6) - 0.3;
  const at = (x: number) => Math.min(1, Math.max(0, x));
  g.addColorStop(0, N(0.35));
  g.addColorStop(at(p - 0.18), N(0.35));
  g.addColorStop(at(p), A(1));
  g.addColorStop(at(p + 0.18), N(0.35));
  g.addColorStop(1, N(0.35));
  c.fillStyle = g;
  c.fillText(text, 0, 0);
  c.restore();
}

export function DotWordmark({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const off = document.createElement("canvas");
    const octx = off.getContext("2d", { willReadFrequently: true });
    if (!octx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let w = 0;
    let h = 0;
    let size = 4;
    let cols = 0;
    let rows = 0;
    let last = 0;
    let seen = false;
    const start = performance.now();
    const pointer = { x: 0, y: 0 };
    let hover = 0;
    let hoverAim = 0;

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width;
      h = r.height;
      size = Math.max(4, w / 180);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.max(1, Math.ceil(w / size));
      rows = Math.max(1, Math.ceil(h / size));
      off.width = cols;
      off.height = rows;
    };

    const draw = (now: number) => {
      const t = still.matches ? 2.2 : (now - start) / 1000;
      octx.fillStyle = "#000";
      octx.fillRect(0, 0, cols, rows);
      paint(octx, cols, rows, t);
      const px = octx.getImageData(0, 0, cols, rows).data;
      const neutral = getComputedStyle(canvas).color;
      const lensR = Math.min(170, Math.max(80, w * 0.18));
      ctx.clearRect(0, 0, w, h);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const v = px[i] / 255;
          const hot = px[i + 1] > 127;
          let cx = x * size + size / 2;
          let cy = y * size + size / 2;
          let k = 0;
          if (hover > 0.01) {
            const dx = cx - pointer.x;
            const dy = cy - pointer.y;
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d < lensR) {
              k = (1 - d / lensR) ** 2 * hover;
              const push = (k * size * 1.4) / (d + 1);
              cx += dx * push;
              cy += dy * push;
            }
          }
          const lv = v < 0.06 ? k * 0.35 : v;
          if (lv < 0.06) continue;
          const s = Math.min(size * 1.15, size * (0.2 + 0.72 * lv) * (1 + 0.8 * k));
          ctx.globalAlpha = Math.min(1, (hot ? 0.35 + 0.65 * lv : 0.26 + 0.7 * lv) + k * 0.35);
          ctx.fillStyle = hot ? ORANGE[Math.min(3, Math.floor(lv * 4))] : k > 0.4 ? ORANGE[k > 0.7 ? 1 : 0] : neutral;
          ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
        }
      }
      ctx.globalAlpha = 1;
    };

    // The picture runs on an anime.js clock: about 30 frames a second while it drifts, every frame while the lens
    // eases in or out, and it stops when it is off screen or, for people who ask for less motion, once the lens settles.
    const clock = createTimer({
      autoplay: false,
      onUpdate: () => {
        if (!seen) return void clock.pause();
        const now = performance.now();
        hover += (hoverAim - hover) * 0.12;
        const settled = Math.abs(hover - hoverAim) < 0.003;
        if (now - last > 33 || !settled) {
          last = now;
          draw(now);
        }
        if (still.matches && settled) clock.pause();
      },
    });
    const kick = () => {
      if (seen) clock.resume();
    };

    const host = canvas.parentElement ?? canvas;
    const move = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      hoverAim = 1;
      kick();
    };
    const leave = () => {
      hoverAim = 0;
      kick();
    };
    host.addEventListener("pointermove", move, { passive: true });
    host.addEventListener("pointerleave", leave);

    resize();
    draw(performance.now());
    const sizes = new ResizeObserver(() => {
      resize();
      draw(performance.now());
    });
    sizes.observe(canvas);
    const view = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      if (seen) kick();
    });
    view.observe(canvas);
    const redraw = () => draw(performance.now());
    const themes = new MutationObserver(redraw);
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", redraw);
    still.addEventListener("change", kick);
    return () => {
      clock.revert();
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
      sizes.disconnect();
      view.disconnect();
      themes.disconnect();
      scheme.removeEventListener("change", redraw);
      still.removeEventListener("change", kick);
    };
  }, []);

  return <canvas ref={ref} className={`dot-art${className ? ` ${className}` : ""}`} aria-hidden="true" />;
}
