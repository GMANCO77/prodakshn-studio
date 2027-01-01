import { Img, interpolate, staticFile } from "remotion";
import { Halftone } from "./Paper";
import { EASE_OUT, OVERSHOOT, clamp, tornPolygon, useTime } from "./util";

type From = "left" | "right" | "top" | "bottom" | "pop" | "drop" | "none"; // drop — падает на 60 px без отскока (сцена-коллаж), none — без входа

// Вырезка: фото с белой бумажной каймой и тенью, влетает и встаёт с лёгким перелётом.
// shape="rect" — прямоугольное фото (можно с рваными краями), shape="alpha" — PNG с прозрачностью,
// кайма идёт по контуру объекта. По умолчанию ч/б + растр, как в образцах.
export const Cutout: React.FC<{
  src: string; // путь внутри editor/public/
  x: number; // центр
  y: number;
  width: number;
  height: number;
  rotate?: number;
  at?: number;
  from?: From;
  shape?: "rect" | "alpha";
  border?: number;
  torn?: boolean;
  grayscale?: boolean;
  halftone?: boolean;
  filter?: string; // дополнительный CSS-фильтр картинки (яркость и т. п.)
  position?: string; // какую часть фото оставить при обрезке (object-position), например "50% 85%" — низ
  zoom?: number; // увеличить фото внутри рамки (точка увеличения — position): обрезать лишнее, например чужую афишу
  overlay?: React.ReactNode; // поверх фото внутри рамки (пометки маркером), координаты — доли рамки
  drift?: { x: number; y: number }; // медленный дрейф после появления, px в секунду
  seed?: string;
}> = ({
  src,
  x,
  y,
  width,
  height,
  rotate = 0,
  at = 0,
  from = "left",
  shape = "rect",
  border = 14,
  torn = false,
  grayscale = true,
  halftone = true,
  filter = "",
  position = "50% 50%",
  zoom = 1,
  overlay,
  drift = { x: 0, y: 0 },
  seed = src,
}) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const p =
    from === "none"
      ? 1
      : from === "drop"
        ? interpolate(t, [at, at + 0.65], [0, 1], { ...clamp, easing: EASE_OUT })
        : interpolate(t, [at, at + 0.45], [0, 1], { ...clamp, easing: OVERSHOOT });
  const distance = 420;
  const offset = {
    left: [-distance * (1 - p), 0],
    right: [distance * (1 - p), 0],
    top: [0, -distance * (1 - p)],
    bottom: [0, distance * (1 - p)],
    pop: [0, 0],
    drop: [0, -60 * (1 - p)],
    none: [0, 0],
  }[from];
  const since = Math.max(0, t - at);
  const scale = from === "pop" ? 0.6 + 0.4 * p : 1;
  const still = from === "pop" || from === "drop" || from === "none";
  const tilt = rotate + (from === "right" ? 7 : still ? 0 : -7) * (1 - Math.min(1, p));
  const imageFilter = `${grayscale ? "grayscale(1) contrast(1.15) " : ""}${filter}`.trim();
  const outlineId = `vox-outline-${seed.replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div
      style={{
        position: "absolute",
        left: x - width / 2,
        top: y - height / 2,
        width,
        height,
        translate: `${offset[0] + drift.x * since}px ${offset[1] + drift.y * since}px`,
        rotate: `${tilt}deg`,
        scale: String(scale),
        opacity: from === "none" ? 1 : interpolate(t, [at, at + (from === "drop" ? 0.2 : 0.08)], [0, 1], clamp),
        filter: "drop-shadow(0 12px 18px rgba(0,0,0,0.35))",
      }}
    >
      {shape === "alpha" ? (
        <>
          <svg width="0" height="0" style={{ position: "absolute" }}>
            <filter id={outlineId}>
              <feMorphology in="SourceAlpha" operator="dilate" radius={border} result="grown" />
              <feFlood floodColor="#ffffff" />
              <feComposite in2="grown" operator="in" result="outline" />
              <feMerge>
                <feMergeNode in="outline" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </svg>
          <Img
            src={staticFile(src)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
              filter: `${imageFilter} url(#${outlineId})`,
            }}
          />
        </>
      ) : (
        <div
          style={{
            width: "100%",
            height: "100%",
            padding: border,
            boxSizing: "border-box",
            backgroundColor: "#FBF8F1",
            clipPath: torn ? tornPolygon(seed, 2.2, 16) : undefined,
          }}
        >
          <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
            <Img
              src={staticFile(src)}
              style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: position, filter: imageFilter || undefined, scale: zoom !== 1 ? String(zoom) : undefined, transformOrigin: position }}
            />
            {overlay}
            {halftone ? <Halftone size={5} opacity={0.3} /> : null}
          </div>
        </div>
      )}
    </div>
  );
};
