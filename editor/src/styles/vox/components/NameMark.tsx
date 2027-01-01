import { interpolate } from "remotion";
import { VOX_FONTS } from "../theme";
import { EASE_OUT, clamp, useTime } from "./util";

// Метка «✕ Имя / место»: крестик рисуется маркером двумя штрихами, затем выезжают имя и место.
// Для людей, станций, городов — поверх фото, архива или говорящего (не на лице).
export const NameMark: React.FC<{
  name: string;
  place?: string;
  x: number; // левый край крестика
  y: number; // центр строки имени
  at?: number;
  markColor: string;
  color?: string;
  size?: number;
  placeScale?: number; // кегль второй строки в долях имени
}> = ({ name, place, x, y, at = 0, markColor, color = "#F5F2EA", size = 44, placeScale = 0.55 }) => {
  const t = useTime();
  if (t < at) {
    return null;
  }
  const s1 = interpolate(t, [at, at + 0.12], [0, 1], clamp);
  const s2 = interpolate(t, [at + 0.1, at + 0.22], [0, 1], clamp);
  const text = interpolate(t, [at + 0.15, at + 0.4], [0, 1], { ...clamp, easing: EASE_OUT });
  const xs = size * 0.62;
  const len = Math.hypot(xs, xs);
  const shadow = "0 2px 8px rgba(0,0,0,0.6)";
  return (
    <div style={{ position: "absolute", left: x, top: y - size / 2, display: "flex", alignItems: "flex-start", gap: size * 0.25 }}>
      <svg width={xs} height={xs} style={{ marginTop: size * 0.18, overflow: "visible", filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.5))" }}>
        <path d={`M2 2 L${xs - 2} ${xs - 2}`} stroke={markColor} strokeWidth={size * 0.13} strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - s1)} />
        <path d={`M${xs - 2} 2 L2 ${xs - 2}`} stroke={markColor} strokeWidth={size * 0.13} strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - s2)} />
      </svg>
      <div
        style={{
          fontFamily: VOX_FONTS.condensed,
          color,
          textShadow: shadow,
          opacity: text,
          translate: `${(1 - text) * -14}px 0px`,
          lineHeight: 1.05,
        }}
      >
        <div style={{ fontSize: size, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.02em" }}>{name}</div>
        {place ? <div style={{ fontSize: size * placeScale, fontWeight: 500 }}>{place}</div> : null}
      </div>
    </div>
  );
};
