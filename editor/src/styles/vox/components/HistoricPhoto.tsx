import { AbsoluteFill, Img, random, staticFile } from "remotion";

// Историческое фото «стильно и фактурно» (правка пользователя 2026-11-21, Стили/vox/taste.md):
// 1) Compound Blur — края размыты, центр резкий (карта размытия — радиальный градиент от центра к краям);
// 2) CC Vignette — края затемнены;
// 3) текстуры Texturelabs поверх: «поверхность» (старая пластина или фотобумага) + «пыль» (пыль, царапины, крапинки),
//    у каждого фото — свои по seed, со своим поворотом и куском.
// Сейчас вызывается только в Studio (приём vox-h01, с явной текстурой paper-grain). Текстур Texturelabs из списка ниже
// в проекте нет — без явной texture компонент сошлётся на отсутствующие файлы. Встроить в Cutout и ArchiveTreatment
// (EventCrowd, PlaceCard, PersonFact, V15) — отдельная задача, см. Стили/vox/библиотека.md, H01.
// Значения по умолчанию подобраны под кадр 1080×1920 / 1920×1080 (координаты сцены Stage).

export type PhotoTexture = {
  src: string; // путь в editor/public/
  kind: "surface" | "dust"; // поверхность (пятна, старение) или пыль (крапинки, царапины)
  blend: "screen" | "multiply" | "overlay" | "soft-light";
  opacity: number;
  filter?: string; // CSS-фильтр текстуры: ч/б, контраст (тёмные текстуры для screen — ярче)
};

// Текстуры для фото: оригиналы — Стили/vox/Ассеты/textures/photo/ (Texturelabs, бесплатно для коммерческого
// использования; список — README там же), в public — копии 1600 px. Светлое на тёмном (пыль, царапины, пятна старой
// пластины) — screen, тёмные крапинки на белом — multiply. Все переводятся в ч/б: фото в VOX чёрно-белые.
const T = "styles/vox/textures/photo";
export const PHOTO_TEXTURES: PhotoTexture[] = [
  { src: `${T}/film_184.jpg`, kind: "surface", blend: "screen", opacity: 0.45, filter: "grayscale(1) contrast(1.25)" }, // Film 184 · Antique film plate
  { src: `${T}/film_181.jpg`, kind: "surface", blend: "screen", opacity: 0.4, filter: "grayscale(1) contrast(1.3) brightness(0.9)" }, // Film 181 · Heavy aged photo
  { src: `${T}/grunge_355.jpg`, kind: "dust", blend: "screen", opacity: 0.8, filter: "grayscale(1) contrast(1.8) brightness(1.1)" }, // Grunge 355 · Film scan dust
  { src: `${T}/grunge_352.jpg`, kind: "dust", blend: "screen", opacity: 0.9, filter: "grayscale(1) contrast(2.4) brightness(1.4)" }, // Grunge 352 · Faint dust scratches
  { src: `${T}/grunge_339.jpg`, kind: "dust", blend: "multiply", opacity: 0.6, filter: "grayscale(1) contrast(1.2)" }, // Grunge 339 · Grungy dirty specks
];

export type HistoricOptions = {
  edgeBlur?: number; // максимум размытия на краях, px сцены (Compound Blur: Maximum Blur)
  sharpCenter?: number; // доля кадра, которая остаётся резкой (0–1)
  vignette?: number; // затемнение углов 0–1 (CC Vignette: Amount)
  texture?: number | PhotoTexture | "none"; // одна текстура (номер в PHOTO_TEXTURES или своя) или без; по умолчанию —
  //                                          поверхность + пыль, выбранные по seed
  textureOpacity?: number; // множитель прозрачности текстур (1 — как в списке)
};

// overlayOnly — только виньетка и текстуры поверх того, что уже лежит ниже (полноэкранный архив): без своей группы
// (isolation), иначе режимы наложения не видят видео под собой и тёмная текстура просто закрывает кадр.
export const HistoricPhoto: React.FC<HistoricOptions & { seed: string; overlayOnly?: boolean; children?: React.ReactNode }> = ({
  edgeBlur = 7,
  sharpCenter = 0.5,
  vignette = 0.55,
  texture,
  textureOpacity,
  seed,
  overlayOnly = false,
  children,
}) => {
  const inner = Math.round(sharpCenter * 100);
  // Карта размытия: в центре прозрачно (резкая копия видна), к краям — размытая копия.
  const blurMask = `radial-gradient(ellipse 72% 72% at 50% 50%, transparent ${inner}%, black 100%)`;
  const pick = (kind: PhotoTexture["kind"]) => {
    const list = PHOTO_TEXTURES.filter((x) => x.kind === kind);
    return list.length ? list[Math.floor(random(`tex-${kind}-${seed}`) * list.length)] : null;
  };
  const layers: PhotoTexture[] =
    texture === "none"
      ? []
      : typeof texture === "object"
        ? [texture]
        : typeof texture === "number"
          ? [PHOTO_TEXTURES[texture % PHOTO_TEXTURES.length]].filter(Boolean)
          : [pick("surface"), pick("dust")].filter((x): x is PhotoTexture => x !== null);
  return (
    <AbsoluteFill style={overlayOnly ? { overflow: "hidden" } : { isolation: "isolate", overflow: "hidden" }}>
      {overlayOnly ? null : <AbsoluteFill>{children}</AbsoluteFill>}
      {edgeBlur > 0 && !overlayOnly ? (
        <AbsoluteFill style={{ filter: `blur(${edgeBlur}px)`, scale: "1.03", maskImage: blurMask, WebkitMaskImage: blurMask }}>{children}</AbsoluteFill>
      ) : null}
      {vignette > 0 ? (
        <AbsoluteFill
          style={{ background: `radial-gradient(ellipse 75% 75% at 50% 50%, rgba(0,0,0,0) 38%, rgba(0,0,0,${vignette * 0.55}) 72%, rgba(0,0,0,${vignette}) 100%)` }}
        />
      ) : null}
      {layers.map((tex, i) => {
        // Каждому фото — свой кусок текстуры: поворот на 0/90/180/270°, сдвиг и масштаб.
        const k = `${seed}-${i}`;
        const turn = Math.floor(random(`tex-turn-${k}`) * 4) * 90;
        const tx = (random(`tex-x-${k}`) - 0.5) * 30;
        const ty = (random(`tex-y-${k}`) - 0.5) * 30;
        const ts = 1.25 + random(`tex-s-${k}`) * 0.4;
        return (
          <Img
            key={i}
            src={staticFile(tex.src)}
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              width: "160%",
              height: "160%",
              objectFit: "cover",
              translate: `calc(-50% + ${tx}%) calc(-50% + ${ty}%)`,
              rotate: `${turn}deg`,
              scale: String(ts),
              mixBlendMode: tex.blend,
              filter: tex.filter,
              opacity: Math.min(1, tex.opacity * (textureOpacity ?? 1)),
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};
