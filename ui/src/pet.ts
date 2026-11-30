import { API } from "./api";
import { forEnabled, reactions, type Reaction } from "./pet-rules";
import { CHARACTERS, PET_KEY, readPet, type Character } from "./pet-settings";
import type { Todo } from "./todo-detail";

type Rect = { position: { x: number; y: number }; size: { width: number; height: number } };
type Win = {
  setPosition(p: unknown): Promise<void>;
  outerPosition(): Promise<{ x: number; y: number }>;
  innerSize(): Promise<{ width: number; height: number }>;
  scaleFactor(): Promise<number>;
  startDragging(): Promise<void>;
};
type Tauri = {
  core: { invoke(cmd: string): Promise<unknown> };
  window: { getCurrentWindow(): Win; currentMonitor(): Promise<(Rect & { workArea?: Rect }) | null>; PhysicalPosition: new (x: number, y: number) => unknown };
};
const tauri = (window as unknown as { __TAURI__: Tauri }).__TAURI__;
const win = tauri.window.getCurrentWindow();
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

type Motion =
  | { kind: "idle"; until: number }
  | { kind: "walk"; from: { x: number; y: number }; to: { x: number; y: number }; start: number; dur: number }
  | { kind: "hop"; until: number }
  | { kind: "react"; until: number };

const SPRING = "cubic-bezier(.34,1.56,.64,1)";
const SETTLE = "cubic-bezier(.22,1,.36,1)";
const HOP_MS = 950;
const SHAKE_MS = 480;
const WALK_PX_PER_S = 55;

const COLORS: Record<Character, { body: string; shade: string }> = {
  eaty: { body: "#f4a340", shade: "#d9822b" },
  norty: { body: "#e5675f", shade: "#c24a43" },
  weaty: { body: "#5dbfc9", shade: "#3d9aa6" },
  sophie: { body: "#f08bb4", shade: "#d56a97" },
};
const FACES: Record<Character, string> = {
  eaty: `<path d="M27 43 Q32 48 37 43" fill="none" stroke="#3a2a14" stroke-width="2.2" stroke-linecap="round"/>`,
  norty: `<path d="M18 26 L28 30 M46 26 L36 30" stroke="#3a1614" stroke-width="2.6" stroke-linecap="round"/><path d="M27 46 L37 46" stroke="#3a1614" stroke-width="2.4" stroke-linecap="round"/>`,
  weaty: `<path d="M26 44 Q32 47 38 44" fill="none" stroke="#10383d" stroke-width="2.2" stroke-linecap="round"/><path d="M50 14 L50 26 M44 20 L56 20" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".85"/>`,
  sophie: `<ellipse cx="19" cy="40" rx="4" ry="2.6" fill="#ffb3cf"/><ellipse cx="45" cy="40" rx="4" ry="2.6" fill="#ffb3cf"/><path d="M27 42 Q32 49 37 42" fill="none" stroke="#5a1f3a" stroke-width="2.2" stroke-linecap="round"/>`,
};
const blob = (c: Character) => `
<svg viewBox="0 0 64 64" aria-hidden="true">
  <path d="M32 6 C50 6 59 28 57 46 C56 57 48 60 32 60 C16 60 8 57 7 46 C5 28 14 6 32 6Z" fill="${COLORS[c].body}"/>
  <path d="M10 50 C16 58 48 58 54 50 C53 58 46 60 32 60 C18 60 11 58 10 50Z" fill="${COLORS[c].shade}" opacity=".55"/>
  <g class="eyes"><circle cx="24" cy="34" r="4.4" fill="#fff"/><circle cx="40" cy="34" r="4.4" fill="#fff"/><circle cx="24.8" cy="34.6" r="2.4" fill="#222"/><circle cx="40.8" cy="34.6" r="2.4" fill="#222"/></g>
  ${FACES[c]}
</svg>`;

const row = document.getElementById("row")!;
const bubble = document.getElementById("bubble")!;
const tail = document.getElementById("tail")!;
const petEl = (c: Character) => row.querySelector<HTMLElement>(`.pet[data-c="${c}"]`);

let settings = readPet();
function render() {
  settings = readPet();
  row.replaceChildren();
  const shown = CHARACTERS.filter((c) => settings.characters[c]);
  row.style.setProperty("--n", String(Math.max(1, shown.length)));
  shown.forEach((c, i) => {
    const el = document.createElement("div");
    el.className = "pet";
    el.dataset.c = c;
    el.style.setProperty("--i", String(i));
    el.innerHTML = `<div class="squash">${blob(c)}</div>`;
    row.append(el);
  });
}
render();
addEventListener("storage", (e) => e.key === PET_KEY && render());

const squashOf = (el: HTMLElement) => el.querySelector<HTMLElement>(".squash")!;
const eyesOf = (el: HTMLElement) => el.querySelector<SVGElement>(".eyes")!;

/** Crouch (anticipation), stretch up, fall, squash on landing, then a springy settle. The body
 *  rises on one easing and drifts sideways on another so the arc is not a straight line. */
function hop(el: HTMLElement, height: number, drift: number) {
  const o = { duration: HOP_MS, fill: "none" as const };
  el.animate(
    [
      { transform: "translateY(0)", offset: 0, easing: "cubic-bezier(.4,0,.2,1)" },
      { transform: "translateY(3px)", offset: 0.18, easing: "cubic-bezier(.2,.8,.3,1)" },
      { transform: `translateY(${-height}px)`, offset: 0.5, easing: "cubic-bezier(.6,0,.9,.5)" },
      { transform: "translateY(0)", offset: 0.72, easing: SETTLE },
      { transform: "translateY(0)", offset: 1 },
    ],
    o,
  );
  el.animate([{ translate: "0 0", easing: SETTLE }, { translate: `${drift}px 0`, offset: 0.5, easing: "cubic-bezier(.5,0,.2,1)" }, { translate: "0 0" }], o);
  squashOf(el).animate(
    [
      { transform: "scale(1,1)", offset: 0, easing: "cubic-bezier(.4,0,.2,1)" },
      { transform: "scale(1.04,.96)", offset: 0.18, easing: SETTLE },
      { transform: "scale(.94,1.1)", offset: 0.34, easing: "cubic-bezier(.4,0,.6,1)" },
      { transform: "scale(.97,1.04)", offset: 0.5, easing: "cubic-bezier(.6,0,.9,.5)" },
      { transform: "scale(1.14,.86)", offset: 0.72, easing: SPRING },
      { transform: "scale(1,1)", offset: 1 },
    ],
    o,
  );
  eyesOf(el).animate(
    [
      { transform: "translateY(0)", easing: SETTLE },
      { transform: "translateY(2px)", offset: 0.22, easing: SETTLE },
      { transform: "translateY(-3px)", offset: 0.55, easing: SPRING },
      { transform: "translateY(3px)", offset: 0.78, easing: SPRING },
      { transform: "translateY(0)" },
    ],
    { duration: HOP_MS, delay: 60 },
  );
}

/** A blunt flinch: the squash overshoots sideways and settles, the eyes trail it. */
function shake(el: HTMLElement) {
  squashOf(el).animate(
    [
      { transform: "translateX(0) scale(1,1)" },
      { transform: "translateX(-7px) scale(1.08,.94)", offset: 0.2 },
      { transform: "translateX(5px) scale(.96,1.04)", offset: 0.5 },
      { transform: "translateX(-2px) scale(1.02,.99)", offset: 0.78 },
      { transform: "translateX(0) scale(1,1)" },
    ],
    { duration: SHAKE_MS, easing: SPRING },
  );
  eyesOf(el).animate([{ transform: "translateX(0)" }, { transform: "translateX(-3px)", offset: 0.35 }, { transform: "translateX(0)" }], { duration: SHAKE_MS, delay: 70, easing: SPRING });
}

function blink() {
  petsEyes().forEach((e) => e.animate([{ transform: "scaleY(1)" }, { transform: "scaleY(.1)", offset: 0.45 }, { transform: "scaleY(1)" }], { duration: 160, easing: SETTLE }));
}
const petsEyes = () => [...row.querySelectorAll<HTMLElement>(".pet")].map(eyesOf);

const work = { x: 0, y: 0, w: 0, h: 0, winW: 0, winH: 0 };
async function measure() {
  const [m, size] = await Promise.all([tauri.window.currentMonitor(), win.innerSize()]);
  if (!m) return;
  const a = m.workArea ?? m;
  Object.assign(work, { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height, winW: size.width, winH: size.height });
}

let motion: Motion = { kind: "idle", until: performance.now() + 2500 };
let dragging = false;
let moving = false;
const idleFor = (ms: number): Motion => ({ kind: "idle", until: performance.now() + ms });
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

async function chooseNext() {
  motion = idleFor(8000);
  try {
    if (reduced.matches) {
      motion = idleFor(rand(3000, 7000));
      return;
    }
    if (Math.random() < 0.35) {
      const pets = [...row.querySelectorAll<HTMLElement>(".pet")];
      pets.forEach((p, i) => setTimeout(() => hop(p, rand(32, 46), rand(-8, 8)), i * 110));
      motion = { kind: "hop", until: performance.now() + HOP_MS + pets.length * 110 + rand(600, 1800) };
      return;
    }
    await measure();
    const [pos, k] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
    const minX = work.x, maxX = work.x + work.w - work.winW;
    const y = work.y + work.h - work.winH;
    const min = 90 * k;
    let x = pos.x;
    for (let i = 0; i < 6 && Math.abs(x - pos.x) < min; i++) x = rand(minX, maxX);
    const dir = x >= pos.x ? 1 : -1;
    row.style.setProperty("--dir", String(dir));
    row.classList.add("walking");
    const dur = Math.max(1400, (Math.abs(x - pos.x) / k / WALK_PX_PER_S) * 1000);
    motion = { kind: "walk", from: { x: pos.x, y: pos.y }, to: { x, y }, start: performance.now(), dur };
  } catch {
    motion = idleFor(5000);
  }
}

function frame(now: number) {
  requestAnimationFrame(frame);
  if (dragging) return;
  switch (motion.kind) {
    case "idle":
    case "hop":
    case "react":
      if (now >= motion.until) {
        row.classList.remove("walking");
        if (Math.random() < 0.5) blink();
        void chooseNext();
      }
      return;
    case "walk": {
      const t = Math.min(1, (now - motion.start) / motion.dur);
      const e = easeInOut(t);
      if (!moving) {
        moving = true;
        const { from, to } = motion;
        win
          .setPosition(new tauri.window.PhysicalPosition(Math.round(from.x + (to.x - from.x) * e), Math.round(from.y + (to.y - from.y) * e)))
          .catch(() => {})
          .finally(() => (moving = false));
      }
      if (t >= 1) {
        row.classList.remove("walking");
        motion = idleFor(rand(2500, 6000));
      }
    }
  }
}

const queue: Reaction[] = [];
let speaking = false;
function pump() {
  if (speaking) return;
  const r = queue.shift();
  if (!r) return;
  const el = petEl(r.character);
  if (!el) {
    pump();
    return;
  }
  speaking = true;
  row.classList.remove("walking");
  motion = { kind: "react", until: performance.now() + 1200 };
  if (!reduced.matches) {
    if (r.character === "norty") shake(el);
    else hop(el, 26, 0);
  }

  bubble.textContent = r.line;
  const cx = el.offsetLeft + el.offsetWidth / 2;
  const left = Math.max(8, Math.min(innerWidth - 8 - bubble.offsetWidth, cx - bubble.offsetWidth / 2));
  bubble.style.left = `${left}px`;
  bubble.style.setProperty("--tail", `${cx - left}px`);
  tail.style.left = `${cx}px`;
  bubble.classList.add("on");
  tail.classList.add("on");
  const hold = Math.min(7000, 2800 + r.line.length * 70);
  setTimeout(() => {
    bubble.classList.remove("on");
    tail.classList.remove("on");
    setTimeout(() => {
      speaking = false;
      pump();
    }, 500);
  }, hold);
}

const seen = new Set<string>();
let prev: Todo[] | null = null;
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
async function poll() {
  try {
    const r = await fetch(`${API}/api/state`);
    if (!r.ok) return;
    const next: Todo[] = (await r.json()).todos ?? [];
    for (const x of forEnabled(reactions(prev, next, localDay(), seen), settings.characters)) {
      seen.add(x.key);
      if (queue.length < 6) queue.push(x);
    }
    prev = next;
    pump();
  } catch {}
}
poll();
setInterval(poll, 5000);

let press: { x: number; y: number; el: HTMLElement } | null = null;
row.addEventListener("pointerdown", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>(".pet");
  if (!el || e.button !== 0) return;
  press = { x: e.clientX, y: e.clientY, el };
  el.setPointerCapture(e.pointerId);
  if (!reduced.matches) el.classList.add("pressed");
});
row.addEventListener("pointermove", (e) => {
  if (!press || dragging || Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
  press.el.classList.remove("pressed");
  press = null;
  dragging = true;
  row.classList.remove("walking");
  win.startDragging().catch(() => {});
  setTimeout(() => {
    dragging = false;
    motion = idleFor(1500);
  }, 1200);
});
const release = (e: PointerEvent) => {
  if (!press) return;
  press.el.classList.remove("pressed");
  if (e.type === "pointerup") void tauri.core.invoke("show_main");
  press = null;
};
row.addEventListener("pointerup", release);
row.addEventListener("pointercancel", release);
requestAnimationFrame(frame);
