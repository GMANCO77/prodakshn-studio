import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { CaptionStyle } from "./theme";

// Субтитры по таймкодам слов. Тексты и группы — в данных ролика, оформление — в теме клиента.

export type WordKind = "normal" | "accent" | "bright" | "dark";
export type CaptionWord = {
  text: string;
  start: number; // секунды на таймлайне ролика
  end: number;
  kind?: WordKind;
};

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

// Группа видна от первого слова до начала следующей группы, но не дольше holdAfterLast после последнего слова.
export const chunkEnd = (
  chunks: CaptionWord[][],
  i: number,
  holdAfterLast: number,
  totalSeconds: number,
): number => {
  const chunk = chunks[i];
  const last = chunk[chunk.length - 1];
  const next = chunks[i + 1];
  const hold = last.end + holdAfterLast;
  if (!next) {
    return Math.max(hold, totalSeconds);
  }
  return Math.min(next[0].start, hold);
};

const Word: React.FC<{ word: CaptionWord; t: number; activeUntil: number; style: CaptionStyle }> = ({
  word,
  t,
  activeUntil,
  style,
}) => {
  const active = t >= word.start && t < activeUntil;
  const spoken = t >= word.start;
  const kind = word.kind ?? "normal";

  let color = style.color;
  let textShadow = style.shadow;
  if (kind === "bright" && spoken) {
    textShadow = `${style.brightShadow}, ${style.shadow}`;
  } else if (kind === "dark" && spoken) {
    color = style.darkColor;
    textShadow = "0 2px 6px rgba(0,0,0,0.9)";
  } else if (kind === "accent" && spoken) {
    color = style.accentColor;
  } else if (active) {
    color = style.activeColor;
  }

  const [from, peak, rest] = style.pop;
  const scale = active ? interpolate(t - word.start, [0, 0.07, 0.18], [from, peak, rest], clamp) : 1;

  return (
    <span style={{ display: "inline-block", color, textShadow, scale: String(scale) }}>{word.text}</span>
  );
};

// Если на светлом фоне (lightBackgroundAt(t) === true) у стиля задан onLight — субтитры перекрашиваются,
// чтобы читались на бумаге: светлый текст на светлом фоне не виден.
const forBackground = (style: CaptionStyle, light: boolean): CaptionStyle => {
  if (!light || !style.onLight) {
    return style;
  }
  const swap = (c: string) => (c === style.color ? style.onLight!.color : c);
  return {
    ...style,
    color: style.onLight.color,
    activeColor: swap(style.activeColor),
    accentColor: swap(style.accentColor),
    darkColor: swap(style.darkColor),
    shadow: style.onLight.shadow,
    brightShadow: style.onLight.shadow,
  };
};

// busyBackgroundAt(t) — пёстрый фон (фото толпы, улица, страница с текстом): у стиля onBusy — плотная тень,
// чтобы светлые субтитры читались. hideAt(t) — скрыть субтитры (например, когда эти же слова показаны крупной надписью).
export const Captions: React.FC<{
  chunks: CaptionWord[][];
  style: CaptionStyle;
  totalSeconds: number;
  lightBackgroundAt?: (t: number) => boolean;
  busyBackgroundAt?: (t: number) => boolean;
  hideAt?: (t: number) => boolean;
}> = ({ chunks, style: baseStyle, totalSeconds, lightBackgroundAt, busyBackgroundAt, hideAt }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  let style = forBackground(baseStyle, lightBackgroundAt ? lightBackgroundAt(t) : false);
  if (busyBackgroundAt?.(t) && style.onBusy && !(lightBackgroundAt?.(t))) {
    style = { ...style, shadow: style.onBusy.shadow, brightShadow: style.onBusy.shadow };
  }
  if (hideAt?.(t)) {
    return null;
  }

  const end = (i: number) => chunkEnd(chunks, i, style.holdAfterLast, totalSeconds);
  const index = chunks.findIndex((chunk, i) => t >= chunk[0].start && t < end(i));
  if (index === -1) {
    return null;
  }
  const chunk = chunks[index];
  const appear = interpolate(t, [chunk[0].start, chunk[0].start + 0.1], [0, 1], clamp);

  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: style.bottom }}>
      <div
        style={{
          display: "flex",
          gap: style.gap,
          fontFamily: style.fontFamily,
          fontWeight: style.fontWeight,
          fontSize: style.fontSize,
          letterSpacing: style.letterSpacing,
          lineHeight: 1,
          opacity: appear,
          translate: `0px ${(1 - appear) * (style.enterShift ?? 14)}px`,
        }}
      >
        {chunk.map((word, i) => (
          <Word
            key={`${index}-${i}`}
            word={word}
            t={t}
            activeUntil={i < chunk.length - 1 ? chunk[i + 1].start : end(index)}
            style={style}
          />
        ))}
      </div>
    </AbsoluteFill>
  );
};
