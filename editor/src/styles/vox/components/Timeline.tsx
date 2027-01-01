import { interpolate } from "remotion";
import { VOX_FONTS } from "../theme";
import { EASE_IN_OUT, EASE_OUT, clamp, tornPolygon, useTime } from "./util";

type Stop = { label: string; sub?: string };

// Линия времени (гайд justdodani): линия рисуется от одного года к другому, отметки появляются, когда до них
// доходит «голова»; на концах — годы на обрывках, подписи машинописью. Конечная точка может быть акцентом.
export const TimelineBar: React.FC<{
  x: number; // левый край
  y: number; // уровень линии
  width: number;
  at?: number;
  duration?: number;
  start: Stop;
  end: Stop;
  marks?: { pos: number; label: string; sub?: string }[]; // pos — 0…1 вдоль линии
  color?: string; // чернила
  accent: string;
  endAccent?: boolean; // конечный год — на акцентном обрывке
  size?: number; // размер годов
  dark?: boolean; // линия на тёмном фоне — светлая
}> = ({ x, y, width, at = 0, duration = 1.4, start, end, marks = [], color, accent, endAccent = true, size = 64, dark = false }) => {
  const t = useTime();
  if (t < at) return null;
  const ink = color ?? (dark ? "#F5F2EA" : "#141414");
  const lineStart = at + 0.2;
  const p = interpolate(t, [lineStart, lineStart + duration], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  const head = x + width * p;
  const appear = (when: number) => interpolate(t, [when, when + 0.22], [0, 1], { ...clamp, easing: EASE_OUT });
  const passed = (pos: number) => lineStart + duration * pos; // приблизительно: голова идёт по сглаженной кривой
  const year = (stop: Stop, cx: number, when: number, accentBg: boolean, seed: string) => {
    const a = appear(when);
    if (t < when) return null;
    return (
      <div style={{ position: "absolute", left: cx, top: y, translate: `-50% ${-size * 1.55 - 18 * (1 - a)}px`, opacity: a, textAlign: "center" }}>
        <div
          style={{
            display: "inline-block",
            backgroundColor: accentBg ? accent : "#FBF8F1",
            clipPath: tornPolygon(seed, 6, 12),
            padding: `${size * 0.1}px ${size * 0.24}px ${size * 0.14}px`,
            fontFamily: VOX_FONTS.serif,
            fontWeight: 800,
            fontStyle: "italic",
            fontSize: size,
            lineHeight: 1,
            color: "#111111",
            filter: "drop-shadow(0 4px 5px rgba(0,0,0,0.3))",
            whiteSpace: "nowrap",
          }}
        >
          {stop.label}
        </div>
        {stop.sub ? (
          <div style={{ position: "absolute", left: "50%", top: size * 1.55 + 26, translate: "-50% 0", fontFamily: VOX_FONTS.typewriter, fontSize: size * 0.42, color: ink, whiteSpace: "nowrap" }}>
            {stop.sub}
          </div>
        ) : null}
      </div>
    );
  };
  const tick = (cx: number, when: number, big: boolean) =>
    t >= when ? <div style={{ position: "absolute", left: cx - 3, top: y - (big ? 26 : 16), width: 6, height: big ? 52 : 32, backgroundColor: ink, opacity: appear(when) }} /> : null;
  return (
    <>
      <div style={{ position: "absolute", left: x, top: y - 4, width: Math.max(0, head - x), height: 8, backgroundColor: ink, borderRadius: 4 }} />
      {tick(x, at, true)}
      {year(start, x, at, false, "tl-start")}
      {marks.map((m, i) => (
        <div key={i}>
          {tick(x + width * m.pos, passed(m.pos), false)}
          {t >= passed(m.pos) ? (
            <div
              style={{
                position: "absolute",
                left: x + width * m.pos,
                top: y - 44,
                translate: "-50% -100%",
                fontFamily: VOX_FONTS.typewriter,
                fontSize: size * 0.42,
                color: ink,
                whiteSpace: "nowrap",
                opacity: appear(passed(m.pos)),
                textAlign: "center",
              }}
            >
              {m.label}
              {m.sub ? <div style={{ fontSize: size * 0.32, opacity: 0.8 }}>{m.sub}</div> : null}
            </div>
          ) : null}
        </div>
      ))}
      {p > 0 && p < 1 ? <div style={{ position: "absolute", left: head - 11, top: y - 11, width: 22, height: 22, borderRadius: 11, backgroundColor: accent, border: `3px solid ${ink}` }} /> : null}
      {tick(x + width, lineStart + duration, true)}
      {year(end, x + width, lineStart + duration, endAccent, "tl-end")}
    </>
  );
};
