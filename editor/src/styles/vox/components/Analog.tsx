import { useId } from "react";
import { AbsoluteFill, Img, random, staticFile, useCurrentFrame } from "remotion";
import { useRealTime } from "./util";

// «Аналоговость» (приёмы.md, раздел 5): зерно, хроматическая аберрация, засветка, виньетка, мерцание.
// Зерно и мерцание меняются каждый кадр — не «на двойках».

const cleanId = (id: string) => id.replace(/[^a-zA-Z0-9]/g, "");

const GRAIN_TILE = 512;

// Плёночное зерно: своя текстура (tools/make_paper_textures.py), каждый кадр сдвигается случайно.
export const Grain: React.FC<{ opacity?: number }> = ({ opacity = 0.14 }) => {
  const frame = useCurrentFrame();
  const ox = Math.floor(random(`grain-x-${frame}`) * GRAIN_TILE);
  const oy = Math.floor(random(`grain-y-${frame}`) * GRAIN_TILE);
  return (
    <AbsoluteFill style={{ mixBlendMode: "overlay", opacity, overflow: "hidden", pointerEvents: "none" }}>
      <div style={{ position: "absolute", left: -ox, top: -oy, width: GRAIN_TILE * 5, height: GRAIN_TILE * 5 }}>
        {Array.from({ length: 25 }).map((_, i) => (
          <Img
            key={i}
            src={staticFile("styles/vox/textures/grain.png")}
            style={{
              position: "absolute",
              left: (i % 5) * GRAIN_TILE,
              top: Math.floor(i / 5) * GRAIN_TILE,
              width: GRAIN_TILE,
              height: GRAIN_TILE,
            }}
          />
        ))}
      </div>
    </AbsoluteFill>
  );
};

// Хроматическая аберрация: красный канал чуть вправо, синий чуть влево. «Перебор выглядит любительски» — 1 px.
export const ChromaticAberration: React.FC<{ amount?: number; children: React.ReactNode }> = ({
  amount = 1,
  children,
}) => {
  const id = `vox-ca-${cleanId(useId())}`;
  if (amount <= 0) {
    return <AbsoluteFill>{children}</AbsoluteFill>;
  }
  return (
    <AbsoluteFill style={{ filter: `url(#${id})` }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
          <feOffset in="r" dx={amount} dy="0" result="r2" />
          <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
          <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
          <feOffset in="b" dx={-amount} dy="0" result="b2" />
          <feBlend in="r2" in2="g" mode="screen" result="rg" />
          <feBlend in="rg" in2="b2" mode="screen" />
        </filter>
      </svg>
      {children}
    </AbsoluteFill>
  );
};

// Мерцание яркости, как wiggle(24, amount) у экспозиции: 24 раза в секунду.
export const Flicker: React.FC<{ amount?: number; children: React.ReactNode }> = ({ amount = 0.05, children }) => {
  const t = useRealTime();
  const k = Math.floor(t * 24);
  const value = 1 + (random(`flicker-${k}`) - 0.5) * 2 * amount;
  return <AbsoluteFill style={{ filter: amount > 0 ? `brightness(${value.toFixed(3)})` : undefined }}>{children}</AbsoluteFill>;
};

// Засветка (light leak): тёплые размытые пятна в режиме screen, медленно плывут.
export const LightLeak: React.FC<{ opacity?: number; seed?: string }> = ({ opacity = 0.18, seed = "leak" }) => {
  const t = useRealTime();
  const phase = random(seed) * Math.PI * 2;
  const x1 = 18 + Math.sin(t * 0.35 + phase) * 8;
  const y1 = 22 + Math.cos(t * 0.27 + phase) * 6;
  const x2 = 86 + Math.sin(t * 0.22 + phase * 2) * 6;
  const y2 = 78 + Math.cos(t * 0.31 + phase) * 8;
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(ellipse 45% 55% at ${x1}% ${y1}%, rgba(255,150,70,0.9), rgba(255,150,70,0) 70%),
                     radial-gradient(ellipse 40% 50% at ${x2}% ${y2}%, rgba(255,90,140,0.7), rgba(255,90,140,0) 70%)`,
        mixBlendMode: "screen",
        opacity,
        pointerEvents: "none",
      }}
    />
  );
};

export const Vignette: React.FC<{ strength?: number }> = ({ strength = 0.25 }) => (
  <AbsoluteFill
    style={{
      background: `radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 52%, rgba(0,0,0,${strength}) 100%)`,
      pointerEvents: "none",
    }}
  />
);

// Дрожание плёнки (gate weave, рецепт Chris Moran): картинка сдвигается на случайные ±amount px
// 24 раза в секунду ступеньками; растяжение по вертикали 101%, чтобы не открывались края.
export const GateWeave: React.FC<{ amount?: number; stretch?: number; children: React.ReactNode }> = ({
  amount = 1.5,
  stretch = 1.01,
  children,
}) => {
  const t = useRealTime();
  if (amount <= 0) {
    return <>{children}</>;
  }
  const k = Math.floor(t * 24);
  const dx = (random(`weave-x-${k}`) * 2 - 1) * amount;
  const dy = (random(`weave-y-${k}`) * 2 - 1) * amount;
  return (
    <AbsoluteFill style={{ translate: `${dx.toFixed(2)}px ${dy.toFixed(2)}px`, scale: `1 ${stretch}` }}>{children}</AbsoluteFill>
  );
};

// Всё вместе: обёртка для вставки. По умолчанию — как у Vox: аберрация едва заметна, засветка лёгкая, зерно всегда,
// едва заметные мерцание ±0,6% и дрожание плёнки ±0,4 px — на уровне подсознания (Стили/vox/taste.md, 2026-11-16:
// по рецепту — мерцание ±2,5% и дрожание ±1,5 px — выглядело как глюк).
export const AnalogLook: React.FC<{
  aberration?: number;
  flicker?: number;
  leak?: number; // 0 — без засветки
  grain?: number;
  vignette?: number;
  weave?: number; // дрожание плёнки, px; по умолчанию 0,4 — едва заметно; 0 — выключить
  children: React.ReactNode;
}> = ({ aberration = 1, flicker = 0.006, leak = 0.16, grain = 0.14, vignette = 0.22, weave = 0.4, children }) => (
  <AbsoluteFill>
    <ChromaticAberration amount={aberration}>
      <GateWeave amount={weave} stretch={1 + weave * 0.004}>
        <Flicker amount={flicker}>{children}</Flicker>
      </GateWeave>
    </ChromaticAberration>
    {leak > 0 ? <LightLeak opacity={leak} /> : null}
    {vignette > 0 ? <Vignette strength={vignette} /> : null}
    {grain > 0 ? <Grain opacity={grain} /> : null}
  </AbsoluteFill>
);
