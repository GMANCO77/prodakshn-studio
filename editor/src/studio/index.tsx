import { Audio, Video } from "@remotion/media";
import { createElement, useMemo } from "react";
import { AbsoluteFill, Composition, Img, Sequence, interpolate, registerRoot, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { TornLabel } from "../styles/vox/components/Labels";
import { theme as vox } from "../styles/vox/theme";
import { theme as demo } from "../styles/demo/theme";
import { loadThemeFonts } from "../shared/fonts";
import { loadFont } from "@remotion/fonts";
import { createScene, type Look, type SketchData } from "../../../studio/packages/graphics/scene.mjs";
import { ownFamily, contrast, lookOf, fonts as lookFonts } from "../../../studio/packages/contracts/looks.mjs";
import { sketchOf } from "../../../studio/packages/contracts/graphics.mjs";
import { besideOf, cameraScale, captionFits, clearOfFace, clearStickers, fastCamera, fastShots, footageShift, halfOf, onVideo, panelShare } from "../../../studio/packages/graphics/stage.mjs";
import { StudioFootage, VoxTechnique, type TechniqueEdit } from "./vox-techniques";
import { captionMode, repeatsOnScreen, voxCaptionLayout } from "./caption-rules";
import { bigNumberSize, footageZoom, quickInsertSpot, tornLabelSize, type FaceInfo, type Placement, type Spot } from "./insert-placement";

// placement — выбор места быстрой вставки; faces — лица в кадре нарезки (их ищет сборщик на Маке).
type Overlay = TechniqueEdit & { text: string; file?: string; placement?: Placement; faces?: FaceInfo;
  sketch?: SketchData; words?: { text: string; startMs: number; endMs: number }[] };
type Cue = { startMs: number; file: string; volume: number };
type StudioProps = {
  file: string;
  frames: number;
  width: number;
  height: number;
  fps: number;
  theme: "demo" | "vox";
  styleId?: "demo" | "vox";
  captions: Overlay[];
  inserts: Overlay[];
  audio: Cue[];
  look?: Look; // стиль-данные; рисует studio/packages/graphics/scene.mjs
  source?: { width: number; height: number; x: number; y?: number }; // размер нарезки и центр кадрирования, %
  camera?: { joints: number[]; face: { x: number; y: number; size?: number } | null; beats?: number[] }; // живая камера: стыки нарезки, мс, и лицо, доли кадра; beats — начала слов, только у быстрого монтажа
  music?: { file: string; volume: number; speech: [number, number][] | null };
  fontFile?: string; // фирменный шрифт клиента из его папки
  captionShade?: boolean; // картинка под субтитрами светлая: сборщик проверил кадры нарезки
};

const scene = createScene(createElement);
// Насколько раньше запустить звук, чтобы его пик пришёлся на появление, и его громкость под голосом.
const effects: Record<string, [number, number]> = { whoosh: [240, 0.3], swish: [90, 0.3], riser: [0, 0.16], thud: [0, 0.5], stamp: [0, 0.42],
  pop: [0, 0.3], click: [0, 0.32], tick: [0, 0.3], rustle: [0, 0.3], ding: [0, 0.2], shutter: [0, 0.36] };
// Надпись стоит на месте субтитра: фраза на затемнении или «Имя» и «Тезис», которым не хватило места у лица.
const coversCaption = (item: { presetId?: unknown }, sketch: SketchData, vertical: boolean) =>
  (sketch.background === "shade" || (sketch.background === "none" && String(item.presetId).startsWith("g-"))) && !captionFits(sketch, vertical);

const drawnBy = (item: Overlay, vertical: boolean, look: Look): SketchData | null => {
  const sketch = sketchOf(item, vertical, look);
  if (sketch && item.presetId === "sketch") return clearStickers(sketch, item.faces, vertical);
  return sketch && String(item.presetId).startsWith("g-") && onVideo(sketch.background) ? clearOfFace(sketch, item.faces, vertical, vertical ? sketch.background === "shade" ? 73 : 62 : 78) : sketch;
};
// Соседние вставки встык держат половину экрана открытой, чтобы человек не прыгал туда-сюда.
const joinedWith = (item: Overlay, all: Overlay[], vertical: boolean, look: Look) => {
  const near = (a: number, b: number) => Math.abs(a - b) <= 40;
  const beside = all.filter(other => other !== item && besideOf(drawnBy(other, vertical, look)));
  return { before: beside.some(other => near(other.endMs, item.startMs)), after: beside.some(other => near(other.startMs, item.endMs)) };
};

// Сколько мс вставка уже на экране в этом кадре; null — её нет. Считается по кадрам, как сама вставка: иначе на склейке
// субтитр и человек расходятся с графикой на кадр.
const shownFor = (item: Overlay, frame: number, fps: number) => {
  const from = Math.round(item.startMs * fps / 1000);
  return frame >= from && frame < Math.max(from + 1, Math.round(item.endMs * fps / 1000)) ? (frame - from) * 1000 / fps : null;
};

function StudioSketch({ item, sketch, look, width, height, joined }: { joined?: { before: boolean; after: boolean }; item: Overlay; sketch: SketchData; look: Look; width: number; height: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const image = (id: string) => item.images?.[id] ? staticFile(item.images[id].src) : null;
  return <scene.Sketch sketch={sketch} look={look} width={width} height={height} t={frame * 1000 / fps} duration={item.endMs - item.startMs} joined={joined} image={image} sticker={name => staticFile(`looks/stickers/${name}.png`)} Image={Img as never} />;
}

// Быстрые вставки «Рваная плашка» и «Крупная цифра» в стиле ролика: место прежнее, вид — из стиля.
function quickSketch(item: Overlay, spot: Spot | { zone: "center" }, look: Look, width: number, height: number): SketchData {
  const big = item.presetId === "vox-big-number";
  const side = Math.min(width, height);
  const at = spot.zone === "center" ? { x: 0.5, y: big ? 0.47 : 0.62, anchor: "center", maxWidth: 0.84 } : spot as Spot;
  const size = (big ? bigNumberSize(item.text, width, height, at.maxWidth) : tornLabelSize(item.text, width, height)) / side * 100;
  const half = size * 0.8 * side / height;
  return { background: "none", elements: [{ kind: "text", text: item.text, x: at.x * 100, w: at.maxWidth * 100, size, at: 0,
    y: at.y * 100 + (at.anchor === "top" ? half : at.anchor === "bottom" ? -half : 0), plate: look.plate === "none" ? "none" : "auto" }] };
}

function LookCaption({ item, inserts, look, width, height }: { item: Overlay; inserts: Overlay[]; look: Look; width: number; height: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const vertical = height > width;
  const now = item.startMs + frame * 1000 / fps;
  const mode = captionMode(item.text, now, inserts, vertical);
  if (mode === "hidden") return null;
  let ground: string | null = mode === "dark" ? vox.colors.paper : null;
  let [half, share] = [0, 1];
  const start = Math.round(item.startMs * fps / 1000);
  for (const insert of inserts) {
    const at = shownFor(insert, start + frame, fps);
    if (at === null) continue;
    const sketch = drawnBy(insert, vertical, look);
    if (!sketch) continue;
    if (coversCaption(insert, sketch, vertical)) return null; // крупная фраза занимает место субтитра
    const shown = sketch.elements.filter(element => element.kind === "text" && Number(element.size) >= 5.5).map(element => String(element.text));
    if (repeatsOnScreen(item.text, shown)) return null;
    if (besideOf(sketch)) {
      share = panelShare(at, insert.endMs - insert.startMs, String(look.motion), joinedWith(insert, inserts, vertical, look), sketch?.open);
      half = halfOf(sketch);
      ground = vertical ? sketch.background : null;
    } else if (!onVideo(sketch.background)) ground = sketch.background;
  }
  return <scene.Caption text={item.text} words={item.words?.map(word => ({ ...word, startMs: word.startMs - item.startMs, endMs: word.endMs - item.startMs }))}
    look={look} width={width} height={height} t={frame * 1000 / fps} ground={ground} half={half} share={share} />;
}

// Мягкое затемнение снизу под светлыми буквами. Стоит весь ролик: на каждом титре оно бы мигало. Плашка и обводка справляются сами.
// Графика заняла половину экрана — титр ушёл к ней, и темнить лицо незачем.
function CaptionShade({ look, inserts, vertical }: { look: Look; inserts: Overlay[]; vertical: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { captions, colors } = look as unknown as { captions: { back: string; color: string }; colors: Record<string, string> };
  if (!["shadow", "none"].includes(captions.back) || contrast(colors[captions.color], "#FFFFFF") > 3) return null;
  let open = 0;
  for (const insert of inserts) {
    const at = shownFor(insert, frame, fps);
    const sketch = at === null ? null : drawnBy(insert, vertical, look);
    if (at !== null && vertical && besideOf(sketch)) open = Math.max(open, panelShare(at, insert.endMs - insert.startMs, String(look.motion), joinedWith(insert, inserts, vertical, look), sketch?.open));
  }
  if (open >= 1) return null;
  const [from, full] = vertical ? [46, 66] : [62, 82];
  return <AbsoluteFill style={{ opacity: 1 - open, background: `linear-gradient(180deg, rgba(0,0,0,0) ${from}%, rgba(0,0,0,.26) ${(from + full) / 2}%, rgba(0,0,0,.48) ${full}%, rgba(0,0,0,.48) 100%)` }} />;
}

// Кадр исходника в нужном формате: заполняет экран, центр — по лицу или по выбору.
function Framed({ source, width, height, children }: { source?: StudioProps["source"]; width: number; height: number; children: React.ReactNode }) {
  if (!source) return <>{children}</>;
  const scale = Math.max(width / source.width, height / source.height);
  const [w, h] = [source.width * scale, source.height * scale];
  const left = Math.min(0, Math.max(width - w, width / 2 - w * source.x / 100));
  return <div style={{ position: "absolute", width: w, height: h, left, top: source.y === undefined ? (height - h) / 2 : Math.min(0, Math.max(height - h, height * 0.42 - h * source.y / 100)) }}>{children}</div>;
}

// Человек в кадре: уступает половину экрана графике и живёт под медленной камерой.
function Person({ props, children }: { props: StudioProps; children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const now = frame * 1000 / props.fps;
  const vertical = props.height > props.width;
  const look = lookOf(props);
  let [x, y] = [0, 0];
  for (const item of props.inserts) {
    const at = shownFor(item, frame, props.fps);
    const sketch = at === null ? null : drawnBy(item, vertical, look);
    if (at === null || !sketch || !besideOf(sketch)) continue;
    const share = panelShare(at, item.endMs - item.startMs, String(look.motion), joinedWith(item, props.inserts, vertical, look), sketch.open);
    const shift = footageShift(item.faces, vertical, halfOf(sketch));
    [x, y] = [shift.x * share, shift.y * share];
  }
  const { camera, inserts, frames, fps } = props;
  const shots = useMemo(() => !camera?.beats ? null : fastShots({ joints: camera.joints, beats: camera.beats, total: frames * 1000 / fps,
    busy: inserts.map(item => {
      const sketch = drawnBy(item, vertical, look);
      return { from: item.startMs, to: item.endMs, kind: !sketch || !onVideo(sketch.background) ? "cover" as const : sketch.elements.every(element => element.kind === "sticker" || element.kind === "image") ? "picture" as const : "text" as const };
    }) }), [camera, inserts, frames, fps, vertical, look]);
  const plan = shots?.length ? fastCamera(shots, now, camera?.face ?? undefined) : null;
  const scale = plan ? plan.scale : camera ? cameraScale(camera.joints, now) : 1;
  if (plan) x += plan.x;
  if (!x && !y && scale === 1) return <>{children}</>;
  const face = props.camera?.face ?? { x: 0.5, y: 0.4 };
  return <AbsoluteFill style={{ transform: `translate(${(x * props.width).toFixed(2)}px, ${(y * props.height).toFixed(2)}px) scale(${scale.toFixed(5)})`,
    transformOrigin: `${face.x * 100}% ${face.y * 100}%` }}>{children}</AbsoluteFill>;
}

function Music({ music, fps }: { music: NonNullable<StudioProps["music"]>; fps: number }) {
  // Под речью музыка тише втрое, в паузах возвращается; переход — четверть секунды.
  const quiet = music.volume * 0.32;
  return <Audio src={staticFile(music.file)} volume={frame => {
    if (!music.speech) return quiet;
    const now = frame * 1000 / fps;
    const near = Math.min(...music.speech.map(([from, to]) => now < from ? from - now : now > to ? now - to : 0), 250);
    return quiet + (music.volume - quiet) * near / 250;
  }} />;
}

function OverlayTrack({ items, render }: { items: Overlay[]; render: (item: Overlay) => React.ReactNode }) {
  const { fps } = useVideoConfig();
  return items.map((item, index) => {
    const from = Math.round(item.startMs * fps / 1000);
    const to = Math.round(item.endMs * fps / 1000);
    return <Sequence key={index} from={from} durationInFrames={Math.max(1, to - from)}>{render(item)}</Sequence>;
  });
}

function VoxBigNumber({ text, spot }: { text: string; spot: Spot | { zone: "center" } }) {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const entrance = interpolate(frame, [0, Math.max(1, Math.round(fps * 0.16))], [0, 1], { extrapolateRight: "clamp" });
  // Без лица и без выбора — прежнее место: центр на 47% высоты, строка не шире ~86% кадра.
  const at = spot.zone === "center" ? { x: 0.5, y: 0.47, anchor: "center" as const, maxWidth: 0.86 } : spot as Spot;
  const size = bigNumberSize(text, width, height, at.maxWidth);
  const shiftY = at.anchor === "top" ? "0" : at.anchor === "bottom" ? "-100%" : "-50%";
  // Ровные цифры (у Playfair по умолчанию «старинные», как строчные) и строка, обрезанная по высоте заглавных,
  // чтобы знак стоял точно по центру рамки.
  return <div style={{
    position: "absolute", left: `${at.x * 100}%`, top: `${at.y * 100}%`, width: "max-content", whiteSpace: "nowrap",
    translate: `-50% ${shiftY}`, transformOrigin: at.anchor === "top" ? "50% 0" : at.anchor === "bottom" ? "50% 100%" : undefined,
    transform: `scale(${0.9 + entrance * 0.1})`, opacity: 0.4 + entrance * 0.6,
    padding: "0.2em 0.3em", backgroundColor: "#181810", border: "0.045em solid #f5c518",
    color: "#f5c518", fontFamily: '"Playfair Display", Georgia, serif', fontSize: size, fontWeight: 800,
    fontStyle: "italic", lineHeight: 1, letterSpacing: "-0.02em", textAlign: "center",
    fontVariantNumeric: "lining-nums tabular-nums", textBoxTrim: "trim-both", textBoxEdge: "cap alphabetic"
  } as React.CSSProperties}>{text}</div>;
}

function StudioCaption({ item, inserts, width, height, styleId, theme }: { item: Overlay; inserts: Overlay[] } &
  Pick<StudioProps, "width" | "height" | "styleId" | "theme">) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const mode = captionMode(item.text, item.startMs + frame * 1000 / fps, inserts, height > width);
  if (mode === "hidden") return null;
  // Под титром новая графика: на светлом фоне буквы тёмные.
  const look = lookOf({ styleId });
  const start = Math.round(item.startMs * fps / 1000);
  let half = 0;
  const drawn: SketchData[] = [];
  for (const insert of inserts) {
    const at = shownFor(insert, start + frame, fps);
    const sketch = at === null ? null : drawnBy(insert, height > width, look);
    if (at === null || !sketch) continue;
    if (coversCaption(insert, sketch, height > width)) return null;
    drawn.push(sketch);
    if (panelShare(at, insert.endMs - insert.startMs, String(look.motion), joinedWith(insert, inserts, height > width, look), sketch.open) >= 0.97) half = Math.max(half, halfOf(sketch));
  }
  const beside = half > 0;
  const under = beside && height <= width ? undefined : drawn.filter(sketch => beside || !besideOf(sketch)).map(sketch => sketch?.background).find(value => value && !onVideo(value));
  const dark = mode === "dark" || Boolean(under && contrast(look.colors[under as "paper"] ?? under, "#FFFFFF") < 3);
  const isVox = styleId === "vox" || (!styleId && theme === "vox");
  const captionStyle = styleId ? (styleId === "vox" ? vox : demo).captions : null;
  const layout = isVox ? voxCaptionLayout(width, height) : null;
  return <div style={{ position: "absolute", left: beside && height <= width ? half + 3 + "%" : "8%", right: beside && height <= width ? "3%" : "8%", textAlign: "center",
    ...(layout ? { top: beside && height > width ? height * (half - 4.5) / 100 : layout.centerY, translate: "0 -50%", fontSize: layout.fontSize } : { bottom: "15%", fontSize: width * 0.037 }),
    fontWeight: captionStyle?.fontWeight ?? 700,
    fontFamily: captionStyle?.fontFamily, color: captionStyle?.color, letterSpacing: captionStyle?.letterSpacing,
    textShadow: captionStyle?.shadow ?? "0 3px 10px #000, 0 0 5px #000",
    ...(styleId === "demo" ? { textTransform: "uppercase", color: demo.colors.accent } : {}),
    // На светлой бумаге белые субтитры не читаются — тёмные, со светлым ореолом вместо тени.
    ...(dark ? { color: "#111111", textShadow: "0 0 10px rgba(251,248,241,0.85), 0 0 3px rgba(251,248,241,0.9)" } : {}) }}>
    {item.text}
  </div>;
}

function StudioInsert({ item, all, width, height, theme, styleId, look }: { item: Overlay; all: Overlay[] } &
  Pick<StudioProps, "width" | "height" | "theme" | "styleId" | "look">) {
  const drawn = drawnBy(item, height > width, lookOf({ look, styleId }));
  if (drawn) return <StudioSketch item={item} sketch={drawn} look={lookOf({ look, styleId })} width={width} height={height} joined={joinedWith(item, all, height > width, lookOf({ look, styleId }))} />;
  if (item.presetId === "vox-big-number" || item.presetId === "vox-torn-label") {
    // Наезд F01/T04 под вставкой увеличивает лицо на экране — рамку лица увеличиваем так же.
    // Берём самый сильный наезд за всю вставку: начало, середина, конец.
    const zoom = [item.startMs, (item.startMs + item.endMs) / 2, item.endMs - 1].map(at => footageZoom(all, at))
      .reduce((most, next) => next && (!most || next.scale > most.scale) ? next : most, null);
    const spot = quickInsertSpot(item.presetId, item.text, item.placement, item.faces, width, height, zoom);
    if (look) return <StudioSketch item={item} sketch={quickSketch(item, spot, look, width, height)} look={look} width={width} height={height} />;
    if (item.presetId === "vox-big-number") return <VoxBigNumber text={item.text} spot={spot} />;
    const vertical = height > width;
    const size = tornLabelSize(item.text, width, height);
    if (spot.zone === "center") {
      // Без лица и без выбора — как раньше: одна строка центром на 62% высоты, длинный текст растёт вверх.
      return <TornLabel text={item.text} x={width / 2} y={height * 0.62 + size * 0.74} anchor="bottom" bg="#f5c518"
        color="#1b1b1b" size={size} maxWidth={width * (vertical ? 0.84 : 0.75)} />;
    }
    const at = spot as Spot;
    return <TornLabel text={item.text} x={width * at.x} y={height * at.y} anchor={at.anchor} bg="#f5c518"
      color="#1b1b1b" size={size} maxWidth={width * at.maxWidth} />;
  }
  if (item.parameters) return <VoxTechnique edit={look ? { ...item, accent: look.colors.accent } : item} />;
  return <>
    {item.file && <Img src={staticFile(item.file)} style={{ position: "absolute", left: "15%", top: "12%", width: "70%", height: "56%", objectFit: "contain" }} />}
    {theme === "vox" ?
      <TornLabel text={item.text} x={width / 2} y={height * 0.66} bg="#f5c518" color="#1b1b1b" size={Math.round(width * 0.045)} /> :
      <div style={{ position: "absolute", top: "29%", left: "7%", maxWidth: "85%", fontWeight: 900, color: "#ffcc42",
        fontSize: width * 0.068, textShadow: "0 4px 20px #000" }}>{item.text}</div>}
  </>;
}

const loadedLookFonts = new Set<string>();

function StudioVideo(props: StudioProps) {
  const vertical = props.height > props.width;
  const sketches = props.inserts.map(item => ({ item, sketch: drawnBy(item, vertical, lookOf(props)) }));
  if (props.look || sketches.some(({ sketch }) => sketch)) {
    const { fonts } = lookOf(props) as unknown as { fonts: { head: string; body: string } };
    for (const key of new Set([fonts.head, fonts.body])) {
      for (const font of lookFonts[key].files) {
        const id = `${font.file}|${font.weight}`;
        if (loadedLookFonts.has(id)) continue;
        loadedLookFonts.add(id);
        loadFont({ family: lookFonts[key].family, url: staticFile(font.file), weight: font.weight, style: font.style, unicodeRange: font.unicodeRange });
      }
    }
  }
  if (props.fontFile && props.look && !loadedLookFonts.has(props.fontFile)) {
    loadedLookFonts.add(props.fontFile);
    // Файл один на все толщины: иначе браузер дорисует жирность сам.
    loadFont({ family: ownFamily(String((props.look as unknown as { fontFile: string }).fontFile)), url: staticFile(props.fontFile), weight: "100 900" });
  }
  if (sketches.some(({ item, sketch }) => item.parameters && !sketch) || props.styleId === "vox") {
    loadThemeFonts(vox);
  } else if (props.inserts.some(item => item.presetId)) {
    loadThemeFonts({ fonts: vox.fonts.filter(font => font.family === "Playfair Display") });
  }
  if (props.styleId === "demo") loadThemeFonts(demo);
  // lining-nums наследуется всеми вставками: цифры одной высоты в любом шрифте стиля.
  return <AbsoluteFill style={{ backgroundColor: "#090909", color: "#fff", fontFamily: "Arial, sans-serif", fontVariantNumeric: "lining-nums" }}>
    {props.file && <StudioFootage edits={props.inserts}>
      <Person props={props}>
        <Framed source={props.source} width={props.width} height={props.height}>
          <Video src={staticFile(props.file)} objectFit="cover" style={{ width: "100%", height: "100%" }} />
        </Framed>
      </Person>
    </StudioFootage>}
    {props.look && props.captionShade && <CaptionShade look={props.look} inserts={props.inserts} vertical={props.height > props.width} />}
    <OverlayTrack items={props.inserts} render={item => <StudioInsert item={item} all={props.inserts} width={props.width} height={props.height} theme={props.theme} styleId={props.styleId} look={props.look} />} />
    {props.look && <scene.Frame look={props.look} width={props.width} height={props.height} />}
    <OverlayTrack items={props.captions} render={item => props.look ? <LookCaption item={item} inserts={props.inserts} look={props.look} width={props.width} height={props.height} /> : <StudioCaption item={item} inserts={props.inserts}
      width={props.width} height={props.height} styleId={props.styleId} theme={props.theme} />} />
    {props.audio.map((cue, index) => <Sequence key={index} from={Math.round(cue.startMs * props.fps / 1000)}>
      <Audio src={staticFile(cue.file)} volume={cue.volume} />
    </Sequence>)}
    {sketches.flatMap(({ item, sketch }, index) => (sketch?.elements ?? []).filter(element => element.sound).map((element, place) => {
      const [lead, volume] = effects[String(element.sound)];
      return <Sequence key={index + "-" + place} from={Math.max(0, Math.round((item.startMs + (element.at ?? 0) - lead) * props.fps / 1000))}>
        <Audio src={staticFile(`looks/sfx/${element.sound}.m4a`)} volume={volume} />
      </Sequence>;
    }))}
    {props.music && <Music music={props.music} fps={props.fps} />}
  </AbsoluteFill>;
}

const defaults: StudioProps = { file: "", frames: 30, width: 1280, height: 720, fps: 30, theme: "demo", captions: [], inserts: [], audio: [] };

function StudioRoot() {
  return <Composition id="studio-render" component={StudioVideo} width={1280} height={720} fps={30} durationInFrames={30}
    defaultProps={defaults} calculateMetadata={({ props }) => ({
      fps: props.fps, width: props.width, height: props.height, durationInFrames: props.frames
    })} />;
}

registerRoot(StudioRoot);
