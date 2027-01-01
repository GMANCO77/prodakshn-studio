import { interpolate } from "remotion";
import { EASE_OUT, clamp, useTime } from "./util";
import { VOX_FONTS } from "../theme";

// Столбики растут снизу по очереди, без цифр (как в образцах), с labels — с числами над ними. Один столбик можно выделить акцентом.
export const BarChart: React.FC<{
  x: number; // левый нижний угол
  y: number;
  width: number;
  height: number;
  values: number[]; // 0..1
  at?: number;
  stagger?: number;
  color: string;
  accent?: string;
  accentIndex?: number;
  labels?: string[]; // числа над столбиками
  labelSize?: number;
}> = ({ x, y, width, height, values, at = 0, stagger = 0.08, color, accent, accentIndex, labels, labelSize = 48 }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const gap = width * 0.04;
  const barW = (width - gap * (values.length - 1)) / values.length;
  return (
    <>
      {values.map((v, i) => {
        const start = at + i * stagger;
        const p = interpolate(t, [start, start + 0.4], [0, 1], { ...clamp, easing: EASE_OUT });
        const h = height * v * p;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x + i * (barW + gap),
              top: y - h,
              width: barW,
              height: h,
              backgroundColor: i === accentIndex && accent ? accent : color,
            }}
          >
            {labels?.[i] !== undefined && (
              <div style={{ position: "absolute", left: "50%", bottom: "100%", translate: "-50% 0", paddingBottom: labelSize * 0.16, whiteSpace: "nowrap",
                fontFamily: VOX_FONTS.condensed, fontWeight: 700, fontSize: Math.min(labelSize, barW / Math.max(1, labels[i].length * 0.5)), lineHeight: 1, color, opacity: p }}>
                {labels[i]}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
};
