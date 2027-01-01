import { createContext, useContext } from "react";
import { AbsoluteFill, useVideoConfig } from "remotion";

// Размер сцены в её собственных координатах (1920×1080 или 1080×1920) — для анимаций, которые занимают весь кадр.
export const StageContext = createContext<{ width: number; height: number }>({ width: 1920, height: 1080 });
export const useStage = () => useContext(StageContext);

// Сцена в фиксированных координатах (например 1920×1080), вписанная в размер композиции.
// Так превью 1280×720 и финал 1920×1080 рисуются одним и тем же кодом.
export const Stage: React.FC<{ width: number; height: number; transparent?: boolean; children: React.ReactNode }> = ({
  width,
  height,
  transparent,
  children,
}) => {
  const config = useVideoConfig();
  return (
    <AbsoluteFill style={{ backgroundColor: transparent ? "transparent" : "black" }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width,
          height,
          overflow: "hidden",
          scale: String(config.width / width),
          transformOrigin: "0 0",
        }}
      >
        <StageContext.Provider value={{ width, height }}>{children}</StageContext.Provider>
      </div>
    </AbsoluteFill>
  );
};
