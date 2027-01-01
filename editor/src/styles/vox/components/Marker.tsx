import { useId } from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { EASE_IN_OUT, EASE_OUT, clamp, curvedArrow, useTime, wobblyLoop } from "./util";

// Неровность линии (как Roughen Edges у Chris Moran): «organic» — дрожащий край, «chalk» — ещё и «мел»:
// мелкие просветы в штрихе (второй слой неровности с меньшим масштабом), «pencil» — карандаш: мелкая дрожь
// и частые просветы (пресет Pencil Look). «none» — идеально ровная.
export type Roughness = "none" | "organic" | "chalk" | "pencil";

export const RoughFilter: React.FC<{ id: string; rough: Roughness; seed: number }> = ({ id, rough, seed }) => (
  <defs>
    <filter id={id} x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency={rough === "pencil" ? "0.09" : "0.035"} numOctaves="2" seed={seed} result="noise" />
      <feDisplacementMap in="SourceGraphic" in2="noise" scale={rough === "chalk" ? 5 : rough === "pencil" ? 2.5 : 3.5} xChannelSelector="R" yChannelSelector="G" result="wobbly" />
      {rough === "chalk" || rough === "pencil" ? (
        <>
          <feTurbulence type="fractalNoise" baseFrequency={rough === "pencil" ? "1.4" : "0.85"} numOctaves="1" seed={seed + 7} result="fine" />
          <feColorMatrix in="fine" type="matrix" values={rough === "pencil" ? "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3 2.1" : "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.4 1.75"} result="holes" />
          <feComposite in="wobbly" in2="holes" operator="in" />
        </>
      ) : null}
    </filter>
  </defs>
);

export const useRough = (rough: Roughness) => {
  const raw = useId();
  const id = `vox-rough-${raw.replace(/[^a-zA-Z0-9]/g, "")}`;
  return { id, filter: rough === "none" ? undefined : `url(#${id})` };
};

// Маркерный круг сам обводит объект от руки.
export const MarkerCircle: React.FC<{
  x: number; // центр
  y: number;
  w: number;
  h: number;
  at?: number;
  duration?: number;
  color: string;
  stroke?: number;
  rough?: Roughness;
  seed?: string;
}> = ({ x, y, w, h, at = 0, duration = 0.5, color, stroke = 9, rough = "organic", seed = "circle" }) => {
  const t = useTime();
  const r = useRough(rough);
  if (t < at) {
    return null;
  }
  const { d, length } = wobblyLoop(seed, w, h);
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      style={{ position: "absolute", left: x - w / 2, top: y - h / 2, overflow: "visible" }}
    >
      {rough !== "none" ? <RoughFilter id={r.id} rough={rough} seed={seed.length * 13} /> : null}
      <g filter={r.filter}>
        <path
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - p)}
        />
      </g>
    </svg>
  );
};

// Стрелка-каракуля: рисуется линией, в конце появляется наконечник. Координаты — в пикселях сцены.
export const MarkerArrow: React.FC<{
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  bend?: number;
  at?: number;
  duration?: number;
  color: string;
  stroke?: number;
  rough?: Roughness;
}> = ({ x1, y1, x2, y2, bend = 0.25, at = 0, duration = 0.45, color, stroke = 7, rough = "organic" }) => {
  const t = useTime();
  const r = useRough(rough);
  if (t < at) {
    return null;
  }
  const { d, length, end, angle } = curvedArrow({ x: x1, y: y1 }, { x: x2, y: y2 }, bend);
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_OUT });
  const head = interpolate(t, [at + duration * 0.8, at + duration + 0.08], [0, 1], clamp);
  const len = 26;
  const wing = (sign: number) => ({
    x: end.x - len * Math.cos(angle + sign * 0.55),
    y: end.y - len * Math.sin(angle + sign * 0.55),
  });
  const a = wing(1);
  const b = wing(-1);
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width="100%" height="100%" style={{ overflow: "visible" }}>
        {rough !== "none" ? <RoughFilter id={r.id} rough={rough} seed={Math.round(x1 + y2)} /> : null}
        <g filter={r.filter}>
          <path
            d={d}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={length}
            strokeDashoffset={length * (1 - p)}
          />
          <path
            d={`M${a.x} ${a.y} L${end.x} ${end.y} L${b.x} ${b.y}`}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={head}
          />
        </g>
      </svg>
    </AbsoluteFill>
  );
};

// Каракуля-подчёркивание: волнистая линия от руки под словом или через кадр (выноска Squiggle).
export const MarkerSquiggle: React.FC<{
  x1: number;
  y: number;
  x2: number;
  at?: number;
  duration?: number;
  color: string;
  stroke?: number;
  waves?: number; // сколько волн
  amp?: number; // высота волны, px
  rough?: Roughness;
}> = ({ x1, y, x2, at = 0, duration = 0.4, color, stroke = 7, waves = 5, amp = 10, rough = "organic" }) => {
  const t = useTime();
  const r = useRough(rough);
  if (t < at) {
    return null;
  }
  const n = 60;
  let d = "";
  let length = 0;
  let prev: [number, number] | null = null;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const px = x1 + (x2 - x1) * u;
    const py = y + Math.sin(u * waves * Math.PI * 2) * amp * (0.75 + 0.25 * Math.sin(u * 7.1));
    d += `${i === 0 ? "M" : "L"}${px.toFixed(1)} ${py.toFixed(1)}`;
    if (prev) length += Math.hypot(px - prev[0], py - prev[1]);
    prev = [px, py];
  }
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_OUT });
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width="100%" height="100%" style={{ overflow: "visible" }}>
        {rough !== "none" ? <RoughFilter id={r.id} rough={rough} seed={Math.round(x1 + y)} /> : null}
        <g filter={r.filter}>
          <path d={d} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={length} strokeDashoffset={length * (1 - p)} />
        </g>
      </svg>
    </AbsoluteFill>
  );
};

// «Доплер»: три круга расходятся от точки и гаснут — «вот здесь» на карте или фото (выноска Doppler).
export const Doppler: React.FC<{
  x: number;
  y: number;
  at?: number;
  color: string;
  radius?: number; // до какого радиуса расходятся
  rings?: number;
  period?: number; // секунд на один круг
  repeat?: boolean; // расходиться постоянно, а не один раз
  stroke?: number;
}> = ({ x, y, at = 0, color, radius = 90, rings = 3, period = 0.9, repeat = true, stroke = 4 }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const local = t - at;
  return (
    <svg style={{ position: "absolute", left: x - radius, top: y - radius, overflow: "visible" }} width={radius * 2} height={radius * 2}>
      {Array.from({ length: rings }).map((_, i) => {
        let u = (local - (i * period) / rings) / period;
        if (u < 0) return null;
        if (repeat) u %= 1;
        else if (u > 1) return null;
        return (
          <circle
            key={i}
            cx={radius}
            cy={radius}
            r={radius * (0.15 + 0.85 * EASE_OUT(u))}
            fill="none"
            stroke={color}
            strokeWidth={stroke * (1 - u * 0.5)}
            opacity={1 - u}
          />
        );
      })}
    </svg>
  );
};
