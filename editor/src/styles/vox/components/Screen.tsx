import { AbsoluteFill, Img, interpolate, staticFile } from "remotion";
import { AnalogLook } from "./Analog";
import { EASE_OUT, clamp, tornPolygon, useTime } from "./util";

// Экранная обработка (приёмы.md, раздел 7): сайт или статья — не плоский скриншот, а «экран»:
// линии развёртки, аберрация посильнее, виньетка, мерцание яркости («частота обновления»).
// Камеру по экрану ведёт CameraMove снаружи или внутри.
// По пресетам Chris Moran: ноутбук — сетка 6 px в обе стороны, растяжение по вертикали 102%;
// crt (старый монитор/телевизор) — только горизонтальные линии, растяжение 105%, рамка кинескопа.
export const ScreenTreatment: React.FC<{
  scanlines?: boolean;
  pixelGrid?: boolean; // вертикальные линии тоже — «пиксельная сетка» ноутбука
  aberration?: number;
  flicker?: number;
  stretch?: number; // растяжение по вертикали
  crt?: boolean; // рамка кинескопа поверх (styles/vox/textures/crt-mask.png)
  children: React.ReactNode;
}> = ({ scanlines = true, pixelGrid = false, aberration = 1.4, flicker = 0.015, stretch, crt = false, children }) => (
  <AnalogLook aberration={aberration} flicker={flicker} leak={0} grain={crt ? 0.16 : 0.08} vignette={crt ? 0.5 : 0.35}>
    <AbsoluteFill style={{ scale: `1 ${stretch ?? (crt ? 1.05 : 1.02)}` }}>{children}</AbsoluteFill>
    {scanlines ? (
      <AbsoluteFill
        style={{
          background:
            "repeating-linear-gradient(0deg, rgba(0,0,0,0.2) 0px, rgba(0,0,0,0.2) 1px, rgba(0,0,0,0) 1px, rgba(0,0,0,0) 6px)",
          mixBlendMode: "multiply",
          pointerEvents: "none",
        }}
      />
    ) : null}
    {pixelGrid ? (
      <AbsoluteFill
        style={{
          background:
            "repeating-linear-gradient(90deg, rgba(0,0,0,0.12) 0px, rgba(0,0,0,0.12) 1px, rgba(0,0,0,0) 1px, rgba(0,0,0,0) 6px)",
          mixBlendMode: "multiply",
          pointerEvents: "none",
        }}
      />
    ) : null}
    {crt ? <Img src={staticFile("styles/vox/textures/crt-mask.png")} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} /> : null}
  </AnalogLook>
);

// Выделение строки маркером: жёлтая полоса с неровными краями протягивается слева направо (multiply).
export const MarkerHighlight: React.FC<{
  x: number; // левый верхний угол
  y: number;
  w: number;
  h: number;
  at?: number;
  duration?: number;
  color?: string;
  rotate?: number;
  seed?: string;
}> = ({ x, y, w, h, at = 0, duration = 0.35, color = "#F7E35A", rotate = -0.6, seed = "hl" }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_OUT });
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: w * p,
        height: h,
        backgroundColor: color,
        mixBlendMode: "multiply",
        opacity: 0.9,
        rotate: `${rotate}deg`,
        transformOrigin: "0% 50%",
        clipPath: tornPolygon(seed, 7, 30),
      }}
    />
  );
};
