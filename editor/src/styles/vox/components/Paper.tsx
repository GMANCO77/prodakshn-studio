import { AbsoluteFill, Img, interpolate, staticFile } from "remotion";
import { OVERSHOOT, clamp, useTime } from "./util";

const TEXTURES = {
  grain: "styles/vox/textures/paper-grain.png",
  grunge: "styles/vox/textures/grunge.png",
} as const;

const TILE = 640;

// Бесшовная текстура плиткой из <Img> (Remotion дожидается их загрузки; background-image он не ждёт).
// 4×4 плитки по 640 px закрывают и 1920×1080, и 1080×1920.
const TextureTiles: React.FC<{ src: string }> = ({ src }) => (
  <>
    {Array.from({ length: 16 }).map((_, i) => (
      <Img
        key={i}
        src={staticFile(src)}
        style={{ position: "absolute", left: (i % 4) * TILE, top: Math.floor(i / 4) * TILE, width: TILE, height: TILE }}
      />
    ))}
  </>
);

// Бумажный фон: цвет + бесшовная текстура (своя, tools/make_paper_textures.py) + по желанию растр и виньетка.
export const PaperBackground: React.FC<{
  color: string;
  texture?: keyof typeof TEXTURES | "none";
  textureOpacity?: number;
  dark?: boolean; // на тёмном фоне текстура кладётся мягче, иначе её не видно
  halftone?: boolean;
  vignette?: boolean;
}> = ({ color, texture = "grain", textureOpacity, dark = false, halftone = false, vignette = true }) => (
  <AbsoluteFill style={{ backgroundColor: color }}>
    {texture !== "none" ? (
      <AbsoluteFill
        style={{
          mixBlendMode: dark ? "soft-light" : "multiply",
          opacity: textureOpacity ?? (dark ? 0.55 : 0.9),
          overflow: "hidden",
        }}
      >
        <TextureTiles src={TEXTURES[texture]} />
      </AbsoluteFill>
    ) : null}
    {halftone ? <Halftone size={10} opacity={dark ? 0.1 : 0.07} color={dark ? "#ffffff" : "#000000"} /> : null}
    {vignette ? (
      <AbsoluteFill
        style={{
          background: "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.22) 100%)",
        }}
      />
    ) : null}
  </AbsoluteFill>
);

// Растр: точки поверх фото или фона (в образцах растр лежит даже на цветных фото).
export const Halftone: React.FC<{ size?: number; opacity?: number; color?: string }> = ({
  size = 6,
  opacity = 0.35,
  color = "#000000",
}) => (
  <AbsoluteFill
    style={{
      backgroundImage: `radial-gradient(circle, ${color} 30%, transparent 33%)`,
      backgroundSize: `${size}px ${size}px`,
      mixBlendMode: color === "#ffffff" ? "screen" : "multiply",
      opacity,
      pointerEvents: "none",
    }}
  />
);

// Цветной круг-«солнце» за объектом: единственный акцент в кадре.
export const AccentDisc: React.FC<{
  x: number;
  y: number;
  size: number;
  color: string;
  at?: number;
  halftone?: boolean;
}> = ({ x, y, size, color, at = 0, halftone = true }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const p = interpolate(t, [at, at + 0.35], [0, 1], { ...clamp, easing: OVERSHOOT });
  return (
    <div
      style={{
        position: "absolute",
        left: x - size / 2,
        top: y - size / 2,
        width: size,
        height: size,
        borderRadius: "50%",
        backgroundColor: color,
        overflow: "hidden",
        scale: String(0.6 + 0.4 * p),
        opacity: interpolate(t, [at, at + 0.08], [0, 1], clamp),
      }}
    >
      {halftone ? <Halftone size={9} opacity={0.12} /> : null}
    </div>
  );
};
