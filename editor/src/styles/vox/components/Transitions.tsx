import { AbsoluteFill, Img, interpolate, random, staticFile } from "remotion";
import { useStage } from "../../../shared/Stage";
import { EASE_IN_OUT, clamp, useRealTime, useTime } from "./util";

type Pose = { scale?: number; x?: number; y?: number };

// Склейка на пике скорости (cutting the curve, приёмы.md, раздел 10): одно движение камеры с сильным замедлением
// на входе и выходе; в середине, где скорость максимальна, план «a» жёстко сменяется планом «b», который
// продолжает то же движение. Размытие по скорости прячет стык.
export const PeakCut: React.FC<{
  start?: number;
  end: number;
  from: Pose;
  to: Pose;
  a: React.ReactNode;
  b: React.ReactNode;
  blur?: number; // размытие в пике, px
}> = ({ start = 0, end, from, to, a, b, blur = 18 }) => {
  const t = useTime();
  const real = useRealTime();
  const ease = { ...clamp, easing: EASE_IN_OUT };
  const p = (time: number) => interpolate(time, [start, end], [0, 1], ease);
  const k = p(t);
  const lerp = (u?: number, v?: number, def = 0) => (u ?? def) + ((v ?? def) - (u ?? def)) * k;
  // Скорость по реальному времени (не «на двойках»): нормирована к пику кубического сглаживания (1,5).
  const dt = 1 / 120;
  const speed = ((p(real + dt) - p(real - dt)) / (2 * dt)) * ((end - start) / 1.5);
  const cutAt = (start + end) / 2;
  const px = Math.max(0, speed) * blur;
  return (
    <AbsoluteFill
      style={{
        scale: String(lerp(from.scale, to.scale, 1)),
        translate: `${lerp(from.x, to.x)}px ${lerp(from.y, to.y)}px`,
        filter: px > 0.5 ? `blur(${px.toFixed(1)}px)` : undefined,
      }}
    >
      {t < cutAt ? a : b}
    </AbsoluteFill>
  );
};

// Проход камеры сквозь слой (облака, лист бумаги): передний слой разгоняется навстречу, растёт в depth раз,
// размывается и исчезает; задний план приезжает из небольшого увеличения. Так в образцах меняются сцены без склеек.
export const PassThrough: React.FC<{
  start?: number;
  end: number;
  front: React.ReactNode; // сквозь что летим
  back: React.ReactNode; // что за ним
  depth?: number;
  blur?: number;
}> = ({ start = 0, end, front, back, depth = 4.5, blur = 26 }) => {
  const t = useTime();
  const p = interpolate(t, [start, end], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  const frontScale = 1 + (depth - 1) * p ** 1.7;
  const frontOpacity = interpolate(p, [0.5, 0.95], [1, 0], clamp);
  return (
    <AbsoluteFill>
      <AbsoluteFill
        style={{
          scale: String(1.22 - 0.22 * p),
          filter: p < 0.98 ? `blur(${(8 * (1 - p)).toFixed(1)}px)` : undefined,
        }}
      >
        {back}
      </AbsoluteFill>
      {frontOpacity > 0 ? (
        <AbsoluteFill
          style={{
            scale: String(frontScale),
            opacity: frontOpacity,
            filter: p > 0.02 ? `blur(${(blur * p).toFixed(1)}px)` : undefined,
          }}
        >
          {front}
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

// Слой облаков-вырезок (`База/вырезки/небо-и-природа/`, копии — public/styles/vox/pieces/cloud-0N.png),
// медленно плывут. band — по какой высоте кадра раскидать (доли), size — ширина облака в долях ширины кадра.
export const CloudLayer: React.FC<{
  count?: number;
  seed?: string;
  band?: [number, number];
  size?: [number, number];
  drift?: number; // px в секунду (можно отрицательный)
  shadow?: boolean;
}> = ({ count = 5, seed = "clouds", band = [0.05, 0.6], size = [0.22, 0.4], drift = 12, shadow = true }) => {
  const t = useTime();
  const { width, height } = useStage();
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {Array.from({ length: count }).map((_, i) => {
        const r = (k: string) => random(`${seed}-${i}-${k}`);
        const w = width * (size[0] + (size[1] - size[0]) * r("w"));
        const x = width * ((i + 0.15 + r("x") * 0.7) / count) - w / 2;
        const y = height * (band[0] + (band[1] - band[0]) * r("y"));
        const v = 1 + Math.floor(r("v") * 4);
        const speed = drift * (0.6 + 0.8 * r("s"));
        return (
          <Img
            key={i}
            src={staticFile(`styles/vox/pieces/cloud-0${v}.png`)}
            style={{
              position: "absolute",
              left: x + speed * t,
              top: y,
              width: w,
              scale: r("f") > 0.5 ? "-1 1" : undefined,
              filter: shadow ? "drop-shadow(0 10px 14px rgba(0,0,0,0.22))" : undefined,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

// Рваная граница: несколько крупных «волн» + мелкие зубцы, одинаковая для одного seed.
const tornLine = (seed: string, length: number, amp: number, n = 70): number[] => {
  const coarse = Array.from({ length: 9 }, (_, i) => (random(`${seed}-c-${i}`) - 0.5) * 2 * amp);
  return Array.from({ length: n + 1 }, (_, i) => {
    const u = (i / n) * 8;
    const a = Math.floor(u);
    const f = u - a;
    const smooth = coarse[a] * (1 - f) + coarse[Math.min(8, a + 1)] * f;
    return smooth + (random(`${seed}-f-${i}`) - 0.5) * amp * 0.45;
  });
};

// Вход во вставку через рваную бумагу: старый кадр (говорящий) «отрывается» по рваной линии, открывая новый;
// на кромке — белые волокна бумаги и тень. direction: "right" — разрыв идёт слева направо.
export const TearReveal: React.FC<{
  at?: number;
  duration?: number;
  direction?: "right" | "left";
  seed?: string;
  edge?: string; // цвет кромки
  children: React.ReactNode;
}> = ({ at = 0, duration = 0.5, direction = "right", seed = "tear", edge = "#FBF8F1", children }) => {
  const t = useTime();
  const { width, height } = useStage();
  if (t < at) {
    return null;
  }
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  if (p >= 1) {
    return <AbsoluteFill>{children}</AbsoluteFill>;
  }
  const amp = width * 0.035;
  const n = 70;
  const jag = tornLine(seed, height, amp, n);
  const strip = tornLine(`${seed}-strip`, height, amp * 0.25, n);
  const tilt = width * 0.12; // граница идёт с наклоном
  const front = -amp * 2 - tilt + p * (width + amp * 4 + tilt * 2);
  const xs = jag.map((j, i) => front + j + tilt * (i / n - 0.5));
  const ys = jag.map((_, i) => (height * i) / n);
  const mirror = (x: number) => (direction === "right" ? x : width - x);
  const open = [
    ...xs.map((x, i) => `${mirror(x).toFixed(1)}px ${ys[i].toFixed(1)}px`),
    `${mirror(-width).toFixed(1)}px ${height}px`,
    `${mirror(-width).toFixed(1)}px 0px`,
  ].join(", ");
  const band = xs.map((x, i) => x + amp * 0.55 + strip[i]);
  const stripPoly = [
    ...xs.map((x, i) => `${mirror(x).toFixed(1)},${ys[i].toFixed(1)}`),
    ...band
      .map((x, i) => `${mirror(x).toFixed(1)},${ys[i].toFixed(1)}`)
      .reverse(),
  ].join(" ");
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ clipPath: `polygon(${open})` }}>{children}</AbsoluteFill>
      <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}>
        <polygon points={stripPoly} fill={edge} style={{ filter: `drop-shadow(${direction === "right" ? -6 : 6}px 0 9px rgba(0,0,0,0.4))` }} />
      </svg>
    </AbsoluteFill>
  );
};
