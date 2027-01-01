import { MOTION_FPS_DEFAULT, MotionStepContext } from "./util";

// Частота обновления движения для всего, что внутри. По умолчанию в стиле — 12 (на двойках).
// fps={8} — на тройках, «совсем коллажно»; fps={null} — плавно, каждый кадр.
export const MotionRate: React.FC<{ fps: number | null; children: React.ReactNode }> = ({ fps, children }) => (
  <MotionStepContext.Provider value={fps ? 1 / fps : 0}>{children}</MotionStepContext.Provider>
);

export { MOTION_FPS_DEFAULT };
