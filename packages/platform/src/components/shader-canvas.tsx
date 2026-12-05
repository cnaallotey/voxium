"use client";

import { createTimer } from "animejs";
import { useEffect, useRef } from "react";

/*
 * Moving backgrounds for the marketing pages, drawn with a fragment shader in plain WebGL (no library). The CSS backdrop
 * under each canvas stays as the fallback: without WebGL, before the first frame, or with reduced motion (one still frame).
 * The canvas only runs while it is on screen. On a light page (its text is dark) it draws the same light as tints on white,
 * for a multiply blend, and it follows the theme when it changes.
 */

export type ShaderScene = "hero" | "heat" | "cta" | "aurora";

const SCENES: Record<ShaderScene, number> = { hero: 0, heat: 1, cta: 2, aurora: 3 };

const VERT = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_scene;
uniform float u_light;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = r * p * 2.02; a *= 0.5; }
  return v;
}

vec3 ember(float t) {
  // black, deep red, signal orange, peach, near white
  vec3 c0 = vec3(0.027), c1 = vec3(0.45, 0.08, 0.01), c2 = vec3(1.0, 0.353, 0.122), c3 = vec3(1.0, 0.70, 0.48), c4 = vec3(1.0, 0.95, 0.9);
  t = clamp(t, 0.0, 1.0);
  if (t < 0.35) return mix(c0, c1, t / 0.35);
  if (t < 0.65) return mix(c1, c2, (t - 0.35) / 0.3);
  if (t < 0.88) return mix(c2, c3, (t - 0.65) / 0.23);
  return mix(c3, c4, (t - 0.88) / 0.12);
}

float fwidthApprox(float d) { return clamp(0.012 * d, 0.01, 0.12); }

// A floor of grid lines running to the horizon, with light travelling along them: imports flowing between modules.
vec3 gridFloor(vec2 uv, float t) {
  float horizon = -0.02;
  if (uv.y > horizon) return vec3(0.0);
  float d = 0.42 / (horizon - uv.y);
  vec2 g = vec2(uv.x * d, d + t * 0.55);
  vec2 cell = abs(fract(g) - 0.5);
  float w = fwidthApprox(d);
  float line = max(smoothstep(0.5 - w, 0.5, cell.x), smoothstep(0.5 - w, 0.5, cell.y));
  float fade = smoothstep(9.0, 1.2, d) * smoothstep(-0.02, -0.12, uv.y);
  // pulses: along each column, a bright dash moves toward the viewer at its own pace
  float col = floor(g.x);
  float speed = 0.6 + hash(vec2(col, 3.1)) * 1.4;
  float pos = fract(g.y * 0.12 - t * speed * 0.18 + hash(vec2(col, 7.7)));
  float pulse = smoothstep(0.5 - w * 1.5, 0.5, cell.x) * smoothstep(0.0, 0.03, pos) * smoothstep(0.12, 0.03, pos);
  vec3 c = vec3(0.16) * line * fade + vec3(1.0, 0.45, 0.16) * pulse * fade * 2.2;
  return c;
}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  vec2 m = (u_mouse - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float t = u_time;
  vec3 col = vec3(0.027);

  if (u_scene < 0.5) {
    // hero: a warm field rising behind the headline, bending a little toward the pointer, over the grid floor
    vec2 q = uv * 1.3 + m * 0.08;
    float w = fbm(q * 1.4 + vec2(0.0, -t * 0.05));
    float f = fbm(q * 1.1 + w * 1.6 + vec2(t * 0.03, -t * 0.06));
    float mask = smoothstep(1.0, 0.0, length((uv - vec2(0.0, -0.62)) * vec2(0.62, 1.35)));
    col = ember(f * mask * 1.15) * 0.5;
    col += gridFloor(uv - vec2(0.0, -0.3), t) * 0.8;
    col *= smoothstep(0.42, -0.12, uv.y);
  } else if (u_scene < 1.5) {
    // heat: liquid signal colour, darkening toward the bottom
    vec2 q = uv * 1.6;
    float w1 = fbm(q + vec2(t * 0.05, t * 0.03));
    float w2 = fbm(q * 1.3 + w1 * 2.2 - vec2(t * 0.04, 0.0));
    float f = fbm(q * 0.9 + w2 * 1.8);
    float v = 0.38 + f * 0.75 + (uv.y + 0.2) * 0.35;
    col = ember(v);
    col = mix(col, vec3(0.027), smoothstep(-0.1, -0.5, uv.y));
  } else if (u_scene < 2.5) {
    // cta: embers rising from the bottom edge, in rings
    vec2 q = uv - vec2(0.0, -0.75);
    float r = length(q * vec2(0.8, 1.0));
    float rings = 0.5 + 0.5 * sin(r * 26.0 - t * 1.6);
    float f = fbm(vec2(atan(q.y, q.x) * 2.0, r * 3.0 - t * 0.25));
    float glow = smoothstep(1.1, 0.0, r);
    col = ember(glow * (0.55 + f * 0.6) + rings * glow * 0.12) * glow;
    col += vec3(1.0, 0.5, 0.2) * pow(max(0.0, 1.0 - r), 6.0) * 0.4;
  } else {
    // aurora: a slow ribbon of light across the top, for the inner pages
    vec2 q = uv * vec2(1.2, 2.2);
    float band = fbm(vec2(q.x * 0.8 + t * 0.04, q.y * 0.6 - t * 0.02));
    float y = q.y - 0.75 - (band - 0.5) * 1.2;
    float ribbon = exp(-y * y * 4.0);
    float f = fbm(q * 1.5 + vec2(-t * 0.06, 0.0));
    col = ember(ribbon * (0.35 + f * 0.7)) * ribbon * 0.6;
    col *= smoothstep(-0.2, 0.35, uv.y);
  }

  // film grain, so gradients do not band
  col += (hash(gl_FragCoord.xy + fract(t)) - 0.5) * 0.025;
  if (u_light > 0.5) {
    // light theme: the brighter a spot, the stronger its tint; colourless light becomes a soft grey
    float e = max(col.r, max(col.g, col.b));
    float sat = e > 0.001 ? 1.0 - min(col.r, min(col.g, col.b)) / e : 0.0;
    vec3 tint = mix(vec3(0.78), vec3(1.0, 0.56, 0.34), sat);
    col = mix(vec3(1.0), tint, clamp(e * 1.1, 0.0, 1.0));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export function ShaderCanvas({ scene, className = "" }: { scene: ShaderScene; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power", premultipliedAlpha: false });
    if (!gl) return;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, "u_res");
    const uTime = gl.getUniformLocation(prog, "u_time");
    const uMouse = gl.getUniformLocation(prog, "u_mouse");
    gl.uniform1f(gl.getUniformLocation(prog, "u_scene"), SCENES[scene]);
    const uLight = gl.getUniformLocation(prog, "u_light");

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
    let visible = true;
    const start = performance.now() - Math.random() * 20000;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr * 0.75));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr * 0.75));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      gl.uniform2f(uRes, w, h);
    };

    const draw = (now: number) => {
      mouse.x += (mouse.tx - mouse.x) * 0.04;
      mouse.y += (mouse.ty - mouse.y) * 0.04;
      gl.uniform1f(uTime, (now - start) / 1000);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!canvas.classList.contains("on")) canvas.classList.add("on");
    };

    // Frames come from an anime.js clock, which runs only while the canvas is on screen and motion is welcome.
    const clock = createTimer({ autoplay: false, onUpdate: () => draw(performance.now()) });

    // Light or dark: read from the text colour the canvas inherits, so a panel kept dark in light mode stays dark.
    const tone = () => {
      const [r = 0, g = 0, b = 0] = (getComputedStyle(canvas).color.match(/[\d.]+/g) ?? []).map(Number);
      const light = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
      canvas.dataset.tone = light ? "light" : "dark";
      gl.uniform1f(uLight, light ? 1 : 0);
    };
    const retone = () => {
      tone();
      if (still || !visible) draw(performance.now());
    };
    tone();
    const mo = new MutationObserver(retone);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", retone);

    const ro = new ResizeObserver(() => {
      resize();
      if (still || !visible) draw(performance.now());
    });
    ro.observe(canvas);

    const io = new IntersectionObserver(([e]) => {
      const was = visible;
      visible = e.isIntersecting;
      if (visible && !was && !still) clock.resume();
      if (!visible) clock.pause();
    });
    io.observe(canvas);

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.tx = (e.clientX - r.left) / r.width;
      mouse.ty = 1 - (e.clientY - r.top) / r.height;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    resize();
    draw(performance.now());
    if (!still) clock.resume();

    return () => {
      clock.revert();
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      scheme.removeEventListener("change", retone);
      window.removeEventListener("pointermove", onMove);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [scene]);

  return <canvas ref={ref} className={`mk-shader ${className}`} aria-hidden="true" />;
}
