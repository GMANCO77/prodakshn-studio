import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { useStage } from "./Stage";

// Матч-кат по форме объекта — для любого стиля (База/знания/effects.md, раздел 23).
// Кадры сменяют друг друга так, что главный предмет каждого (часы → луна → колесо) стоит в одном и том же месте кадра
// одного и того же размера, а камера непрерывно едет сквозь склейки — глаз читает это как один предмет, который
// превращается в другой. Совмещение (центр и размер предмета на каждом фото) считает tools/match_shapes.py:
// его match.json → shots (пути src заменить на путь в editor/public/).

export type MatchShot = {
  src: string; // путь в editor/public/
  imgSize: [number, number]; // размер фото, px
  anchor: [number, number]; // центр предмета, доли фото
  size: number; // поперечник предмета, доля ширины фото
  rotate?: number; // поворот, градусы
  duration: number; // сколько кадр на экране, с
  filter?: string; // CSS-фильтр (ч/б и т. п.)
};

export const shapeMatchDuration = (shots: { duration: number }[]) => shots.reduce((s, x) => s + x.duration, 0);

export const ShapeMatchCut: React.FC<{
  shots: MatchShot[];
  x?: number; // где в кадре предмет, доли кадра (по умолчанию — центр чуть выше середины)
  y?: number;
  objectSize?: number; // поперечник предмета, доля ширины кадра
  push?: number; // насколько вырастет масштаб за всю серию (0,2 → +20%): камера едет сквозь склейки
  spin?: number; // поворот камеры за всю серию, градусы (для «вихря» по кругу)
  dissolve?: number; // наплыв на каждой склейке, с (0 — жёсткая склейка; 0,1–0,15 — если формы совпадают неидеально)
  step?: number; // шаг времени, с (1/12 — «на двойках», как в VOX); по умолчанию плавно
  wrap?: (node: React.ReactNode, i: number) => React.ReactNode; // обработка стиля для каждого кадра
  fillBlur?: number; // заполнить пустые поля (фото 4:3 в кадре 9:16) размытой копией того же фото, px размытия; 0 — нет
  background?: string;
}> = ({ shots, x = 0.5, y = 0.45, objectSize = 0.5, push = 0.18, spin = 0, dissolve = 0, step, wrap, fillBlur = 0, background = "#000" }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { width: W, height: H } = useStage();
  const real = frame / fps;
  const t = step ? Math.floor(real / step) * step : real;
  const total = Math.max(0.001, shapeMatchDuration(shots));
  const starts = shots.map((_, i) => shots.slice(0, i).reduce((s, x) => s + x.duration, 0));
  const k = interpolate(t, [0, total], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.sin) });
  const camScale = 1 + push * k;
  const camRotate = spin * k;
  const px = x * W;
  const py = y * H;

  const shotNode = (s: MatchShot, i: number) => {
    const [iw, ih] = s.imgSize;
    const scale = (objectSize * W) / (s.size * iw); // предмет на фото → нужный поперечник в кадре
    const w = iw * scale;
    const h = ih * scale;
    const img = (
      <AbsoluteFill>
        {fillBlur > 0 ? (
          <Img
            src={staticFile(s.src)}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", scale: "1.15",
                     filter: `blur(${fillBlur}px) brightness(0.55) ${s.filter ?? ""}` }}
          />
        ) : null}
        <Img
          src={staticFile(s.src)}
          style={{
            position: "absolute",
            left: px - s.anchor[0] * w,
            top: py - s.anchor[1] * h,
            width: w,
            height: h,
            maxWidth: "none",
            rotate: `${s.rotate ?? 0}deg`,
            transformOrigin: `${s.anchor[0] * 100}% ${s.anchor[1] * 100}%`,
            filter: s.filter,
          }}
        />
      </AbsoluteFill>
    );
    return wrap ? wrap(img, i) : img;
  };

  // какой кадр сейчас и нужен ли наплыв
  let idx = shots.length - 1;
  for (let i = 0; i < shots.length; i++) {
    if (t < starts[i] + shots[i].duration) {
      idx = i;
      break;
    }
  }
  const layers: { i: number; opacity: number }[] = [{ i: idx, opacity: 1 }];
  if (dissolve > 0) {
    const cut = starts[idx];
    if (idx > 0 && t < cut + dissolve / 2) {
      const o = interpolate(t, [cut - dissolve / 2, cut + dissolve / 2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
      layers.unshift({ i: idx - 1, opacity: 1 });
      layers[1].opacity = o;
    }
    const next = starts[idx] + shots[idx].duration;
    if (idx < shots.length - 1 && t > next - dissolve / 2) {
      const o = interpolate(t, [next - dissolve / 2, next + dissolve / 2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
      layers.push({ i: idx + 1, opacity: o });
    }
  }

  return (
    <AbsoluteFill style={{ backgroundColor: background, overflow: "hidden" }}>
      <AbsoluteFill style={{ scale: String(camScale), rotate: `${camRotate}deg`, transformOrigin: `${px}px ${py}px` }}>
        {layers.map(({ i, opacity }) => (
          <AbsoluteFill key={i} style={{ opacity }}>
            {shotNode(shots[i], i)}
          </AbsoluteFill>
        ))}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
