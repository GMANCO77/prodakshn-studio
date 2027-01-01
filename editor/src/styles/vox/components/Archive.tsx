import { AbsoluteFill, interpolate } from "remotion";
import { VOX_FONTS } from "../theme";
import { AnalogLook } from "./Analog";
import { Halftone } from "./Paper";
import { EASE_OUT, clamp, useTime } from "./util";

// «Выравнивание» архива (приёмы.md, раздел 8): разнородные фото и хроника проходят одну обработку —
// важна одинаковость. Края размыты, центр резкий (взгляд в центр), лёгкая «телевизионная» сетка, аберрация,
// мерцание, сильное зерно. Содержимое рисуется дважды (размытая подложка + резкий центр) — передавать чистые
// картинки/видео без собственной анимации входа.
export const ArchiveTreatment: React.FC<{
  grayscale?: boolean;
  edgeBlur?: number;
  tvGrid?: boolean;
  aberration?: number;
  flicker?: number;
  grain?: number;
  children: React.ReactNode;
}> = ({ grayscale = true, edgeBlur = 6, tvGrid = true, aberration = 2, flicker = 0.012, grain = 0.28, children }) => {
  const tone = grayscale ? "grayscale(1) contrast(1.08) " : "";
  const mask = "radial-gradient(ellipse 60% 62% at 50% 50%, black 55%, transparent 100%)";
  return (
    <AnalogLook aberration={aberration} flicker={flicker} leak={0} grain={grain} vignette={0.3}>
      <AbsoluteFill style={{ filter: `${tone}blur(${edgeBlur}px)`, scale: "1.04" }}>{children}</AbsoluteFill>
      <AbsoluteFill style={{ filter: tone || undefined, maskImage: mask, WebkitMaskImage: mask }}>{children}</AbsoluteFill>
      {tvGrid ? <Halftone size={4} opacity={0.16} /> : null}
    </AnalogLook>
  );
};

// Подпись к архиву: плашка с названием и датой («LANCASTER COTTON MILL / NOVEMBER 1908»), раскрывается слева.
export const ArchiveLabel: React.FC<{
  title: string;
  date?: string;
  x: number; // левый край
  y: number; // верх
  at?: number;
  bg: string;
  color?: string;
  size?: number;
  dateScale?: number; // кегль даты в долях названия
}> = ({ title, date, x, y, at = 0, bg, color = "#FFFFFF", size = 46, dateScale = 0.5 }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const p = interpolate(t, [at, at + 0.3], [0, 1], { ...clamp, easing: EASE_OUT });
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        backgroundColor: bg,
        color,
        padding: `${size * 0.16}px ${size * 0.34}px ${size * 0.2}px`,
        fontFamily: VOX_FONTS.condensed,
        textTransform: "uppercase",
        lineHeight: 1.05,
        clipPath: `inset(0 ${(1 - p) * 100}% 0 0)`,
        filter: "drop-shadow(0 3px 5px rgba(0,0,0,0.3))",
      }}
    >
      <div style={{ fontSize: size, fontWeight: 700, letterSpacing: "0.02em" }}>{title}</div>
      {date ? <div style={{ fontSize: size * dateScale, fontWeight: 500, letterSpacing: "0.08em", opacity: 0.9 }}>{date}</div> : null}
    </div>
  );
};
