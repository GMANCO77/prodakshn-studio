import { createContext, useContext } from "react";
import { Easing, random, useCurrentFrame, useVideoConfig } from "remotion";

// Шаг обновления движения графики. Стиль vox анимирует «на двойках»: 12 раз в секунду (как Posterize Time 12).
// <MotionRate fps={8}> — «совсем коллажно», <MotionRate fps={null}> — плавно, каждый кадр.
export const MOTION_FPS_DEFAULT = 12;
export const MotionStepContext = createContext<number>(1 / MOTION_FPS_DEFAULT);

// Время в секундах от начала ближайшего <Sequence> (внутри вставки — от начала вставки),
// округлённое до шага движения стиля. Вся графика стиля берёт время отсюда.
export const useTime = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const step = useContext(MotionStepContext);
  const t = frame / fps;
  return step > 0 ? Math.floor(t / step + 1e-6) * step : t;
};

// Настоящее время без округления — для зерна и мерцания, которые меняются каждый кадр.
export const useRealTime = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return frame / fps;
};

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
export const EASE_OUT = Easing.out(Easing.cubic);
export const EASE_IN_OUT = Easing.inOut(Easing.cubic);
// Лёгкий перелёт при появлении — фирменное движение стиля, но не на всём.
export const OVERSHOOT = Easing.out(Easing.back(1.4));

export type Point = { x: number; y: number };

const fmt = (n: number) => n.toFixed(2);

// Рваный край бумаги: многоугольник по периметру, зубцы сверху и снизу, чуть-чуть по бокам.
// jag — глубина зубцов в % высоты, steps — сколько зубцов по ширине. Одинаковый seed — одинаковый край.
export const tornPolygon = (seed: string, jag = 9, steps = 22): string => {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    pts.push(`${fmt((i / steps) * 100)}% ${fmt(random(`${seed}-t${i}`) * jag)}%`);
  }
  for (let i = 1; i < 4; i++) {
    pts.push(`${fmt(100 - random(`${seed}-r${i}`) * 1.5)}% ${fmt((i / 4) * 100)}%`);
  }
  for (let i = steps; i >= 0; i--) {
    pts.push(`${fmt((i / steps) * 100)}% ${fmt(100 - random(`${seed}-b${i}`) * jag)}%`);
  }
  for (let i = 3; i >= 1; i--) {
    pts.push(`${fmt(random(`${seed}-l${i}`) * 1.5)}% ${fmt((i / 4) * 100)}%`);
  }
  return `polygon(${pts.join(", ")})`;
};

const pathFrom = (points: Point[]) => {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`).join(" ");
  return { d, length };
};

// Маркерная обводка от руки: чуть больше одного оборота, неровный радиус, концы не сходятся.
export const wobblyLoop = (seed: string, w: number, h: number, turns = 1.12, n = 72) => {
  const cx = w / 2;
  const cy = h / 2;
  const start = -Math.PI * (0.6 + random(`${seed}-s`) * 0.3);
  const phase = random(`${seed}-p`) * Math.PI * 2;
  const points: Point[] = [];
  for (let k = 0; k <= n; k++) {
    const a = start + (turns * Math.PI * 2 * k) / n;
    const wobble = 1 + Math.sin(a * 2 + phase) * 0.035 + (random(`${seed}-${k}`) - 0.5) * 0.015;
    const spiral = 1 - 0.07 * (k / n);
    points.push({
      x: cx + (w / 2) * 0.92 * wobble * spiral * Math.cos(a),
      y: cy + (h / 2) * 0.88 * wobble * spiral * Math.sin(a),
    });
  }
  return pathFrom(points);
};

// Изогнутая стрелка от a к b: квадратичная кривая, изгиб — доля расстояния вбок.
export const curvedArrow = (a: Point, b: Point, bend: number, n = 40) => {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const c = { x: mx - dy * bend, y: my + dx * bend };
  const points: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    points.push({
      x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t ** 2 * b.x,
      y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t ** 2 * b.y,
    });
  }
  const end = points[n];
  const before = points[n - 3];
  const angle = Math.atan2(end.y - before.y, end.x - before.x);
  return { ...pathFrom(points), end, angle };
};
