import { useId } from "react";
import { interpolate, random } from "remotion";
import { VOX_FONTS, type VoxFont } from "../theme";
import { VOX_WEIGHT } from "./Labels";
import { Halftone } from "./Paper";
import { EASE_OUT, clamp, tornPolygon, useTime } from "./util";

// Надписи стиля: заголовок «письмо с угрозами», буквы по очереди / вразнобой, чернила проступают, счётчик-одометр.

type ScrapStyle = { font: VoxFont; italic?: boolean; upper?: boolean; bg: string; color: string; scale: number };
const SCRAPS: Record<"news" | "grotesk" | "italic" | "inverse" | "type", ScrapStyle> = {
  news: { font: "newspaper", bg: "#E9E4D8", color: "#141414", scale: 1 }, // газетная антиква на газетной бумаге
  grotesk: { font: "condensed", upper: true, bg: "#D8D5CD", color: "#1A1A1A", scale: 1.04 }, // узкий гротеск на сером
  italic: { font: "serif", italic: true, bg: "#FBF8F1", color: "#141414", scale: 1.02 }, // курсив с засечками на белом
  inverse: { font: "slab", bg: "#161616", color: "#F5F2EA", scale: 0.95 }, // белые буквы на чёрном обрывке
  type: { font: "typewriter", bg: "#EFE3C2", color: "#1E1E1E", scale: 0.86 }, // машинопись на пожелтевшей бумаге
};
export type ScrapKind = keyof typeof SCRAPS | "accent";

const luminance = (hex: string) => {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// Заголовок «письмо с угрозами» (гайд justdodani): каждое слово вырезано из другой газеты и лежит на своём обрывке
// с белой рваной кромкой; обрывки чуть повёрнуты; слова падают по одному (~50 px, каждые 0,1 с).
// Одно слово — акцентом ролика (светлый акцент — фоном обрывка, тёмный — цветом букв на кремовой бумаге).
export const RansomTitle: React.FC<{
  words: string[];
  x: number; // центр
  y: number;
  at?: number;
  stagger?: number;
  drop?: number;
  size?: number;
  maxWidth?: number; // перенос строк (для 9:16)
  accent: string;
  accentWord?: number; // индекс слова-акцента; -1 — без акцента. По умолчанию — последнее
  kinds?: ScrapKind[]; // свои стили по словам; иначе — вразнобой без повторов подряд
  seed?: string;
}> = ({ words, x, y, at = 0, stagger = 0.1, drop = 50, size = 76, maxWidth = 1600, accent, accentWord, kinds, seed = "ransom" }) => {
  const t = useTime();
  if (t < at) return null;
  const pool = Object.keys(SCRAPS) as (keyof typeof SCRAPS)[];
  const accentIndex = accentWord ?? words.length - 1;
  let prev = "";
  const styles = words.map((_, i) => {
    const k = kinds?.[i] ?? (i === accentIndex ? "accent" : undefined);
    if (k === "accent") {
      const light = luminance(accent) > 0.55;
      return { font: "newspaper", bg: light ? accent : "#F3EAD6", color: light ? "#111111" : accent, scale: 1.06 } as ScrapStyle;
    }
    if (k) return SCRAPS[k];
    let pick = pool[Math.floor(random(`${seed}-k-${i}`) * pool.length)];
    if (pick === prev) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
    prev = pick;
    return SCRAPS[pick];
  });
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        translate: "-50% -50%",
        width: "max-content",
        maxWidth,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "center",
        gap: `${size * 0.18}px ${size * 0.14}px`,
      }}
    >
      {words.map((word, i) => {
        const s = styles[i];
        const start = at + i * stagger;
        const p = interpolate(t, [start, start + 0.28], [0, 1], { ...clamp, easing: EASE_OUT });
        const rot = (random(`${seed}-r-${i}`) - 0.5) * 8;
        const dy = (random(`${seed}-y-${i}`) - 0.5) * size * 0.16;
        const fs = size * s.scale;
        return (
          <div
            key={i}
            style={{
              position: "relative",
              rotate: `${rot}deg`,
              translate: `0px ${dy - drop * (1 - p)}px`,
              opacity: t < start ? 0 : interpolate(t, [start, start + 0.12], [0, 1], clamp),
              filter: "drop-shadow(0 4px 5px rgba(0,0,0,0.3))",
            }}
          >
            <div style={{ backgroundColor: "#FBF8F1", clipPath: tornPolygon(`${seed}-o-${i}`, 7, 10), padding: size * 0.06 }}>
              <div
                style={{
                  position: "relative",
                  backgroundColor: s.bg,
                  clipPath: tornPolygon(`${seed}-i-${i}`, 4, 12),
                  padding: `${fs * 0.1}px ${fs * 0.2}px ${fs * 0.14}px`,
                  fontFamily: VOX_FONTS[s.font],
                  fontWeight: VOX_WEIGHT[s.font],
                  fontStyle: s.italic ? "italic" : "normal",
                  textTransform: s.upper ? "uppercase" : "none",
                  fontSize: fs,
                  lineHeight: 1,
                  color: s.color,
                  whiteSpace: "nowrap",
                }}
              >
                {word}
                <Halftone size={4} opacity={0.12} color={luminance(s.bg) < 0.3 ? "#ffffff" : "#000000"} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

// Буквы появляются по очереди (mode="rise": поднимаются на 30 px и проявляются — Load Up) или вразнобой
// (mode="random" — Random Appear). Пресеты Chris Moran «Classy Text Animations».
export const LetterReveal: React.FC<{
  text: string;
  x: number; // центр
  y: number;
  at?: number;
  mode?: "rise" | "random";
  per?: number; // секунд на букву
  rise?: number;
  size?: number;
  font?: VoxFont;
  weight?: number;
  italic?: boolean;
  uppercase?: boolean;
  color: string;
  spacing?: string;
  shadow?: string;
  seed?: string;
}> = ({ text, x, y, at = 0, mode = "rise", per = 0.035, rise = 30, size = 96, font = "serif", weight, italic = false, uppercase = false, color, spacing = "0", shadow, seed = text }) => {
  const t = useTime();
  if (t < at) return null;
  const chars = Array.from(text);
  const order = chars.map((_, i) => i);
  if (mode === "random") order.sort((a, b) => random(`${seed}-${a}`) - random(`${seed}-${b}`));
  const rank = new Map(order.map((idx, r) => [idx, r]));
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        translate: "-50% -50%",
        whiteSpace: "pre",
        fontFamily: VOX_FONTS[font],
        fontWeight: weight ?? VOX_WEIGHT[font],
        fontStyle: italic ? "italic" : "normal",
        textTransform: uppercase ? "uppercase" : "none",
        letterSpacing: spacing,
        fontSize: size,
        lineHeight: 1,
        color,
        textShadow: shadow,
      }}
    >
      {chars.map((c, i) => {
        const start = at + (rank.get(i) ?? i) * per;
        const p =
          mode === "rise"
            ? interpolate(t, [start, start + 0.25], [0, 1], { ...clamp, easing: EASE_OUT })
            : interpolate(t, [start, start + 0.06], [0, 1], clamp);
        return (
          <span key={i} style={{ display: "inline-block", opacity: t < start ? 0 : p, translate: mode === "rise" ? `0px ${rise * (1 - p)}px` : undefined }}>
            {c}
          </span>
        );
      })}
    </div>
  );
};

// Чернила проступают в бумагу (InkBleed): буквы сначала расплывшиеся и толстые, потом стягиваются к чёткой форме
// с рваным краем. Обновляется 8 раз в секунду, как у автора.
export const InkText: React.FC<{
  text: string;
  x: number; // центр
  y: number;
  at?: number;
  duration?: number;
  size?: number;
  font?: VoxFont;
  weight?: number;
  italic?: boolean;
  color?: string;
}> = ({ text, x, y, at = 0, duration = 0.9, size = 110, font = "newspaper", weight, italic = false, color = "#141414" }) => {
  const t = useTime();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  if (t < at) return null;
  const tq = Math.floor((t - at) * 8) / 8; // «на тройках»
  const p = interpolate(tq, [0, duration], [0, 1], { ...clamp, easing: EASE_OUT });
  const blur = 7 * (1 - p) + 0.7;
  const threshold = 0.16 + 0.34 * p; // ниже порог — толще буквы
  const slope = 14;
  const w = Math.ceil(text.length * size * 0.62) + size;
  const h = Math.ceil(size * 1.6);
  return (
    <svg width={w} height={h} style={{ position: "absolute", left: x - w / 2, top: y - h / 2, overflow: "visible", opacity: interpolate(tq, [0, 0.15], [0, 1], clamp) }}>
      <defs>
        <filter id={`ink-${uid}`} x="-10%" y="-30%" width="120%" height="160%">
          <feGaussianBlur in="SourceAlpha" stdDeviation={blur.toFixed(2)} result="b" />
          <feComponentTransfer in="b" result="choked">
            <feFuncA type="linear" slope={slope} intercept={(0.5 - slope * threshold).toFixed(3)} />
          </feComponentTransfer>
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed={7} result="n" />
          <feDisplacementMap in="choked" in2="n" scale="3.5" xChannelSelector="R" yChannelSelector="G" result="rough" />
          <feFlood floodColor={color} />
          <feComposite in2="rough" operator="in" />
        </filter>
      </defs>
      <text
        x={w / 2}
        y={h / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily={VOX_FONTS[font]}
        fontWeight={weight ?? VOX_WEIGHT[font]}
        fontStyle={italic ? "italic" : "normal"}
        fontSize={size}
        filter={`url(#ink-${uid})`}
      >
        {text}
      </text>
    </svg>
  );
};

// Счётчик-одометр: цифры прокручиваются до значения, как в счётчике пробега (под окном-маской).
export const Odometer: React.FC<{
  value: number;
  from?: number;
  x: number; // центр
  y: number;
  at?: number;
  duration?: number;
  size?: number;
  font?: VoxFont;
  italic?: boolean;
  color: string;
  prefix?: string;
  suffix?: string;
  group?: boolean; // разряды через узкий пробел: 12 500; четырёхзначные (годы, 1939) — без пробела, как в русской типографике
  shadow?: string;
}> = ({ value, from = 0, x, y, at = 0, duration = 1.2, size = 150, font = "serif", italic = true, color, prefix = "", suffix = "", group = true, shadow }) => {
  const t = useTime();
  if (t < at) return null;
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_OUT });
  const current = from + (value - from) * p;
  const columns = String(Math.round(Math.max(Math.abs(value), Math.abs(from)))).length;
  const grouped = group && columns >= 5;
  const lineH = size * 1.3; // с запасом: курсивные цифры выступают за строку
  const style: React.CSSProperties = {
    fontFamily: VOX_FONTS[font],
    fontWeight: VOX_WEIGHT[font],
    fontStyle: italic ? "italic" : "normal",
    fontSize: size,
    lineHeight: `${lineH}px`,
    color,
    textShadow: shadow,
    // ровные цифры: «старинные» у Playfair разной высоты и прыгают при прокрутке разрядов
    fontVariantNumeric: "lining-nums tabular-nums",
  };
  const cells: React.ReactNode[] = [];
  for (let k = columns - 1; k >= 0; k--) {
    // Как настоящий счётчик: младший разряд крутится всё время, старший поворачивается только в момент переноса.
    const c = Math.abs(current);
    const pos = k === 0 ? c % 10 : (Math.floor(c / 10 ** k) % 10) + Math.min(1, Math.max(0, (c % 10 ** k) - (10 ** k - 1)));
    const visible = k === 0 || Math.abs(current) >= 10 ** k - 0.5;
    cells.push(
      <div key={`d${k}`} style={{ height: lineH, overflow: "hidden", width: "0.62em", opacity: visible ? 1 : 0 }}>
        <div style={{ translate: `0px ${-pos * lineH}px`, textAlign: "center" }}>
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d, i) => (
            <div key={i} style={{ height: lineH }}>
              {d}
            </div>
          ))}
        </div>
      </div>,
    );
    if (grouped && k > 0 && k % 3 === 0) cells.push(<div key={`g${k}`} style={{ width: "0.18em" }} />);
  }
  return (
    <div style={{ position: "absolute", left: x, top: y, translate: "-50% -50%", display: "flex", alignItems: "center", whiteSpace: "nowrap", ...style }}>
      {prefix ? <span style={{ marginRight: "0.12em" }}>{prefix}</span> : null}
      {cells}
      {suffix ? <span style={{ marginLeft: "0.15em" }}>{suffix}</span> : null}
    </div>
  );
};
