import { useEffect, useId, useState } from "react";
import { AbsoluteFill, Img, continueRender, delayRender, interpolate, staticFile } from "remotion";
import { EASE_OUT, clamp, useTime } from "./util";

// Remotion ждёт загрузки <Img>, но не картинок в CSS-маске: грузим маску заранее и держим рендер, пока не готова.
const useImageReady = (src: string) => {
  const [handle] = useState(() => delayRender(`Маска силуэта ${src}`));
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      img
        .decode()
        .catch(() => undefined)
        .finally(() => continueRender(handle));
    };
    img.onerror = () => continueRender(handle);
    img.src = staticFile(src);
  }, [src, handle]);
};

// Двойная экспозиция: внутри силуэта (PNG с прозрачностью — вырезка человека или предмета, tools/bin/cutout)
// видно другое — карту, текстуру, архивное фото. Вокруг — белая бумажная кайма по контуру.
export const SilhouetteFill: React.FC<{
  src: string; // путь внутри editor/public/
  x: number; // центр
  y: number;
  width: number;
  height: number;
  at?: number;
  border?: number; // кайма, px; 0 — без каймы
  borderColor?: string;
  shadow?: boolean;
  children: React.ReactNode; // что внутри силуэта; рисуется в рамке width×height
}> = ({ src, x, y, width, height, at = 0, border = 10, borderColor = "#FBF8F1", shadow = true, children }) => {
  useImageReady(src);
  const t = useTime();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  if (t < at) {
    return null;
  }
  const p = interpolate(t, [at, at + 0.4], [0, 1], { ...clamp, easing: EASE_OUT });
  const url = `url(${staticFile(src)})`;
  const mask: React.CSSProperties = {
    maskImage: url,
    WebkitMaskImage: url,
    maskSize: "contain",
    WebkitMaskSize: "contain",
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskPosition: "center",
    WebkitMaskPosition: "center",
  };
  return (
    <div
      style={{
        position: "absolute",
        left: x - width / 2,
        top: y - height / 2,
        width,
        height,
        opacity: p,
        scale: String(0.94 + 0.06 * p),
        filter: shadow ? "drop-shadow(0 12px 18px rgba(0,0,0,0.35))" : undefined,
      }}
    >
      {border > 0 ? (
        <>
          <svg width="0" height="0" style={{ position: "absolute" }}>
            <filter id={`sil-${uid}`}>
              <feMorphology in="SourceAlpha" operator="dilate" radius={border} result="grown" />
              <feFlood floodColor={borderColor} />
              <feComposite in2="grown" operator="in" />
            </filter>
          </svg>
          <Img src={staticFile(src)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", filter: `url(#sil-${uid})` }} />
        </>
      ) : null}
      <AbsoluteFill style={{ ...mask, overflow: "hidden" }}>{children}</AbsoluteFill>
    </div>
  );
};
