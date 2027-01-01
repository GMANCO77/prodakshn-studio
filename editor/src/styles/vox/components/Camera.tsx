import { AbsoluteFill, Easing, Img, interpolate, staticFile } from "remotion";
import { EASE_IN_OUT, clamp, useTime } from "./util";

// «Поиск фокуса» по скрипту Chris Moran (Focus.jsx): размытие 0 → 8 → 18 → 5 → 0 на кадрах 0, 4, 8, 13, 18 из 18 —
// быстро нарастает, пик на 44%, спад с хвостиком. at — моменты в секундах от начала вставки.
// duration по умолчанию 0,6 с (18 кадров при 30 к/с); peak — пик размытия в px сцены 1920.
export const FocusHunt: React.FC<{
  at: number[];
  peak?: number;
  duration?: number;
  children: React.ReactNode;
}> = ({ at, peak = 18, duration = 0.6, children }) => {
  const t = useTime();
  let blur = 0;
  for (const a of at) {
    const d = t - a;
    if (d >= 0 && d <= duration) {
      blur = Math.max(blur, interpolate(d / duration, [0, 4 / 18, 8 / 18, 13 / 18, 1], [0, 8 / 18, 1, 5 / 18, 0], clamp) * peak);
    }
  }
  return <AbsoluteFill style={{ filter: blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : undefined }}>{children}</AbsoluteFill>;
};

// Наезд с поиском фокуса (Focus.jsx): масштаб 1 → 1+amount за duration с сильным сглаживанием,
// поиск фокуса начинается на трети наезда и длится 0,6 длительности наезда.
export const FocusZoom: React.FC<{
  at?: number;
  duration?: number; // по умолчанию 1 с (30 кадров)
  amount?: number; // 1 = вдвое; у автора по умолчанию 100%
  origin?: string;
  peak?: number;
  children: React.ReactNode;
}> = ({ at = 0, duration = 1, amount = 0.25, origin = "50% 50%", peak = 18, children }) => {
  const t = useTime();
  const k = interpolate(t, [at, at + duration], [1, 1 + amount], { ...clamp, easing: Easing.bezier(0.8, 0, 0.2, 1) });
  return (
    <FocusHunt at={[at + duration / 3]} duration={duration * 0.6} peak={peak}>
      <AbsoluteFill style={{ scale: String(k), transformOrigin: origin }}>{children}</AbsoluteFill>
    </FocusHunt>
  );
};

type CameraPose = { scale?: number; x?: number; y?: number };

// Непрерывное движение камеры внутри вставки: наезд, отъезд, сдвиг.
export const CameraMove: React.FC<{
  start?: number;
  end: number;
  from?: CameraPose;
  to: CameraPose;
  origin?: string;
  children: React.ReactNode;
}> = ({ start = 0, end, from = {}, to, origin = "50% 50%", children }) => {
  const t = useTime();
  const k = (a: number, b: number) => interpolate(t, [start, end], [a, b], { ...clamp, easing: EASE_IN_OUT });
  return (
    <AbsoluteFill
      style={{
        scale: String(k(from.scale ?? 1, to.scale ?? 1)),
        translate: `${k(from.x ?? 0, to.x ?? 0)}px ${k(from.y ?? 0, to.y ?? 0)}px`,
        transformOrigin: origin,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

// Параллакс: слои двигаются с разной скоростью по глубине (0 — дальний, 1 — ближний).
export const Parallax: React.FC<{
  layers: { depth: number; node: React.ReactNode }[];
  start?: number;
  end: number;
  panX?: number;
  panY?: number;
  zoom?: number;
}> = ({ layers, start = 0, end, panX = -80, panY = 0, zoom = 0.06 }) => {
  const t = useTime();
  const p = interpolate(t, [start, end], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  return (
    <AbsoluteFill>
      {layers.map((layer, i) => (
        <AbsoluteFill
          key={i}
          style={{
            translate: `${panX * layer.depth * p}px ${panY * layer.depth * p}px`,
            scale: String(1 + zoom * layer.depth * p),
          }}
        >
          {layer.node}
        </AbsoluteFill>
      ))}
    </AbsoluteFill>
  );
};

// Параллакс из настоящего фото (приёмы.md, раздел 3): задний план — само фото (чуть размыто и увеличено),
// передний — вырезка человека или предмета того же размера (tools/bin/cutout <фото> <png> без --crop).
// За вырезкой на фото остаётся её «двойник» — для заднего плана дать plate: фото, где вырезанное закрашено
// (tools/clean_plate.py). Без plate спасают только размытие и малый ход камеры.
export const PhotoParallax: React.FC<{
  photo: string; // путь внутри editor/public/
  cutout: string; // PNG того же размера, что photo
  plate?: string; // чистый фон (tools/clean_plate.py), того же размера
  start?: number;
  end: number;
  panX?: number;
  panY?: number;
  zoom?: number;
  bgBlur?: number;
  grayscale?: boolean;
}> = ({ photo, cutout, plate, start = 0, end, panX = -70, panY = 0, zoom = 0.07, bgBlur = 3, grayscale = true }) => {
  const gray = grayscale ? "grayscale(1) contrast(1.12) " : "";
  const fill: React.CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" };
  return (
    <Parallax
      start={start}
      end={end}
      panX={panX}
      panY={panY}
      zoom={zoom}
      layers={[
        {
          depth: 0.3,
          node: (
            <AbsoluteFill style={{ scale: "1.06" }}>
              <Img src={staticFile(plate ?? photo)} style={{ ...fill, filter: `${gray}blur(${bgBlur}px) brightness(0.92)` }} />
            </AbsoluteFill>
          ),
        },
        {
          depth: 1,
          node: (
            <AbsoluteFill style={{ scale: "1.06" }}>
              <Img src={staticFile(cutout)} style={{ ...fill, filter: `${gray}drop-shadow(0 10px 16px rgba(0,0,0,0.35))` }} />
            </AbsoluteFill>
          ),
        },
      ]}
    />
  );
};
