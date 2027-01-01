import { useId } from "react";
import { interpolate } from "remotion";
import { VOX_FONTS, type VoxFont } from "../theme";
import { EASE_OUT, OVERSHOOT, clamp, tornPolygon, useTime } from "./util";

// Жирность по умолчанию для каждого шрифта графики.
export const VOX_WEIGHT: Record<VoxFont, number> = {
  serif: 800,
  condensed: 700,
  newspaper: 700,
  slab: 700,
  typewriter: 400,
  hand: 700,
};

// Слово на рваной полоске бумаги (обычно жёлтой), под своим углом. Появляется «шлепком».
export const TornLabel: React.FC<{
  text: string;
  x: number; // центр
  y: number;
  at?: number;
  rotate?: number;
  bg: string;
  color: string;
  font?: VoxFont;
  size?: number;
  uppercase?: boolean;
  seed?: string;
  maxWidth?: number;
  anchor?: "center" | "bottom" | "top"; // bottom — y задаёт нижний край: длинный текст растёт вверх, а не в полосу субтитров; top — верхний край, растёт вниз
}> = ({ text, x, y, at = 0, rotate = -3, bg, color, font = "serif", size = 64, uppercase = false, seed = text, maxWidth, anchor = "center" }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const scale = interpolate(t, [at, at + 0.11, at + 0.2], [1.35, 0.96, 1], clamp);
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        translate: anchor === "bottom" ? "-50% -100%" : anchor === "top" ? "-50% 0" : "-50% -50%",
        transformOrigin: anchor === "bottom" ? "50% 100%" : anchor === "top" ? "50% 0" : undefined,
        rotate: `${rotate}deg`,
        scale: String(scale),
        opacity: interpolate(t, [at, at + 0.05], [0, 1], clamp),
        filter: "drop-shadow(0 5px 6px rgba(0,0,0,0.3))",
        width: maxWidth ? "max-content" : undefined,
        maxWidth,
      }}
    >
      <div
        style={{
          backgroundColor: bg,
          clipPath: tornPolygon(seed),
          padding: `${size * 0.22}px ${size * 0.42}px ${size * 0.26}px`,
          fontFamily: VOX_FONTS[font],
          fontWeight: VOX_WEIGHT[font],
          fontSize: size,
          lineHeight: 1,
          color,
          whiteSpace: maxWidth ? "normal" : "nowrap",
          overflowWrap: maxWidth ? "anywhere" : undefined,
          textAlign: maxWidth ? "center" : undefined,
          textTransform: uppercase ? "uppercase" : "none",
          letterSpacing: uppercase ? "0.03em" : "0",
        }}
      >
        {text}
      </div>
    </div>
  );
};

// Слово на цветной бирке (красно-оранжевой). Бирка раскрывается слева направо.
export const Tag: React.FC<{
  text: string;
  x: number; // центр
  y: number;
  at?: number;
  rotate?: number;
  bg: string;
  color?: string;
  size?: number;
}> = ({ text, x, y, at = 0, rotate = 0, bg, color = "#FFFFFF", size = 56 }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const p = interpolate(t, [at, at + 0.25], [0, 1], { ...clamp, easing: EASE_OUT });
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        translate: "-50% -50%",
        rotate: `${rotate}deg`,
        filter: "drop-shadow(0 4px 5px rgba(0,0,0,0.25))",
      }}
    >
      <div
        style={{
          backgroundColor: bg,
          color,
          fontFamily: VOX_FONTS.serif,
          fontWeight: 500,
          fontSize: size,
          lineHeight: 1,
          padding: `${size * 0.14}px ${size * 0.32}px ${size * 0.2}px`,
          whiteSpace: "nowrap",
          clipPath: `inset(0 ${(1 - p) * 100}% 0 0)`,
        }}
      >
        {text}
      </div>
    </div>
  );
};

// Заголовок или цифра: контрастные засечки. enter="blur" — проявляется из размытия (как цифры в образцах),
// enter="pop" — выпрыгивает с перелётом.
export const Headline: React.FC<{
  text: string;
  x: number;
  y: number;
  at?: number;
  size?: number;
  weight?: number; // по умолчанию — VOX_WEIGHT шрифта
  italic?: boolean;
  color: string;
  font?: VoxFont;
  enter?: "blur" | "pop";
  rotate?: number;
}> = ({ text, x, y, at = 0, size = 120, weight, italic = false, color, font = "serif", enter = "blur", rotate = 0 }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const blur = enter === "blur" ? interpolate(t, [at, at + 0.35], [24, 0], { ...clamp, easing: EASE_OUT }) : 0;
  const scale =
    enter === "pop"
      ? 0.5 + 0.5 * interpolate(t, [at, at + 0.4], [0, 1], { ...clamp, easing: OVERSHOOT })
      : interpolate(t, [at, at + 0.35], [1.12, 1], { ...clamp, easing: EASE_OUT });
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        translate: "-50% -50%",
        rotate: `${rotate}deg`,
        fontFamily: VOX_FONTS[font],
        fontWeight: weight ?? VOX_WEIGHT[font],
        fontStyle: italic ? "italic" : "normal",
        fontSize: size,
        lineHeight: 1,
        color,
        whiteSpace: "nowrap",
        scale: String(scale),
        filter: blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : undefined,
        opacity: interpolate(t, [at, at + 0.12], [0, 1], clamp),
      }}
    >
      {text}
    </div>
  );
};

// Круглый значок-печать («№1», «1938»): акцентный круг с двойным кантом, слегка повёрнут, впрыгивает.
export const Badge: React.FC<{
  text: string;
  sub?: string; // мелкая строка под главной («в Британии»)
  x: number; // центр
  y: number;
  at?: number;
  size?: number; // диаметр
  bg: string;
  color?: string;
  rotate?: number;
}> = ({ text, sub, x, y, at = 0, size = 220, bg, color = "#111111", rotate = -10 }) => {
  const t = useTime();
  if (t < at) return null;
  const p = interpolate(t, [at, at + 0.3], [0, 1], { ...clamp, easing: OVERSHOOT });
  return (
    <div
      style={{
        position: "absolute",
        left: x - size / 2,
        top: y - size / 2,
        width: size,
        height: size,
        borderRadius: "50%",
        backgroundColor: bg,
        boxShadow: `inset 0 0 0 ${size * 0.035}px ${bg}, inset 0 0 0 ${size * 0.05}px ${color}, 0 8px 14px rgba(0,0,0,0.35)`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        rotate: `${rotate}deg`,
        scale: String(0.3 + 0.7 * p),
        opacity: interpolate(t, [at, at + 0.06], [0, 1], clamp),
        color,
        textAlign: "center",
      }}
    >
      <div style={{ fontFamily: VOX_FONTS.serif, fontWeight: 900, fontSize: size * (text.length > 3 ? 0.3 : 0.42), lineHeight: 1 }}>{text}</div>
      {sub ? (
        <div style={{ fontFamily: VOX_FONTS.condensed, fontWeight: 700, fontSize: size * 0.11, letterSpacing: "0.06em", textTransform: "uppercase", marginTop: size * 0.03 }}>
          {sub}
        </div>
      ) : null}
    </div>
  );
};

// Чернильный штамп («АНШЛАГ», «ПРОДАНО»): рамка и буквы цветом чернил, неровный оттиск, с силой «шлёпается».
export const Stamp: React.FC<{
  text: string;
  x: number; // центр
  y: number;
  at?: number;
  size?: number; // высота букв
  color?: string;
  rotate?: number;
}> = ({ text, x, y, at = 0, size = 110, color = "#C8102E", rotate = -9 }) => {
  const t = useTime();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  if (t < at) return null;
  const scale = interpolate(t, [at, at + 0.08, at + 0.16], [1.7, 0.94, 1], clamp);
  return (
    <div style={{ position: "absolute", left: x, top: y, translate: "-50% -50%", rotate: `${rotate}deg`, scale: String(scale), opacity: interpolate(t, [at, at + 0.04], [0, 0.92], clamp) }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <filter id={`stamp-${uid}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed={4} result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.6" result="holes" />
          <feComposite in="SourceGraphic" in2="holes" operator="in" />
        </filter>
      </svg>
      <div
        style={{
          filter: `url(#stamp-${uid})`,
          border: `${size * 0.08}px solid ${color}`,
          outline: `${size * 0.03}px solid ${color}`,
          outlineOffset: size * 0.06,
          padding: `${size * 0.08}px ${size * 0.25}px ${size * 0.04}px`,
          fontFamily: VOX_FONTS.condensed,
          fontWeight: 700,
          fontSize: size,
          lineHeight: 1,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          color,
          whiteSpace: "nowrap",
        }}
      >
        {text}
      </div>
    </div>
  );
};
