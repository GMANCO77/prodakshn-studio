import { AbsoluteFill, Img, interpolate, staticFile } from "remotion";
import { useStage } from "../../../shared/Stage";
import { cityLonLat, type LonLat } from "../../../shared/maps";
import { VOX_FONTS } from "../theme";
import { Cutout } from "./Cutout";
import { Badge, Headline, Stamp, TornLabel } from "./Labels";
import { MapPin, MapRoute, MapTraveler, PaperMap, RegionFill, type Place } from "./Map";
import { MarkerArrow } from "./Marker";
import { AccentDisc, Halftone, PaperBackground } from "./Paper";
import { RansomTitle, Odometer } from "./Titles";
import { EASE_OUT, clamp, tornPolygon, useRealTime, useTime } from "./util";

// Шаблоны вставок VOX: готовые схемы кадра под типовые фразы (Стили/vox/STYLE.md, «Как собрать вставку»).
// Каждый шаблон даёт правильный состав кадра — фон-фактура, главный объект, акцент, надпись или пометка — и сам
// раскладывается под 9:16 и 16:9, не заходя в безопасные зоны и полосу субтитров. Все `at` — секунды от начала вставки:
// элементы появляются по словам речи. Внутри — медленный наезд, чтобы кадр не стоял.

const useLayout = () => {
  const { width: W, height: H } = useStage();
  const v = H > W;
  return { W, H, v, L: <T,>(h: T, vert: T): T => (v ? vert : h) };
};

// Медленный наезд на всю вставку (3–5%).
const Push: React.FC<{ duration: number; amount?: number; origin?: string; children: React.ReactNode }> = ({ duration, amount = 0.04, origin = "50% 45%", children }) => {
  const t = useTime();
  const k = 1 + amount * interpolate(t, [0, duration], [0, 1], clamp);
  return <AbsoluteFill style={{ scale: String(k), transformOrigin: origin }}>{children}</AbsoluteFill>;
};

const Texture: React.FC<{ src: string; filter?: string }> = ({ src, filter }) => (
  <Img src={staticFile(`styles/vox/textures/${src}`)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", filter }} />
);

const DarkPaper: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: "#141414" }}>
    <Texture src="black-paper.jpg" filter="brightness(1.15)" />
    <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 45%, rgba(0,0,0,0.55) 100%)" }} />
  </AbsoluteFill>
);

type Background = "paper" | "dark" | React.ReactNode;
const Bg: React.FC<{ bg: Background; paper: string }> = ({ bg, paper }) =>
  bg === "paper" ? <PaperBackground color={paper} halftone /> : bg === "dark" ? <DarkPaper /> : <>{bg}</>;

const PAPER = "#EFE6D2";

// ─────────────────────────────────────────────────────────────────────────────
// 1. Человек + факт: «Хичкок — главный режиссёр Британии».
// Вырезка человека (PNG с прозрачностью, tools/bin/cutout --mode person --crop) на круге-акценте; факты появляются
// по словам: headline — крупно сверху, badge — круглый значок («№1»), label — полоска под человеком, stamp — штамп.
export type Fact = { text: string; at: number; kind?: "headline" | "badge" | "label" | "stamp"; sub?: string };

export const PersonFact: React.FC<{
  photo: string;
  shape?: "alpha" | "rect";
  accent: string;
  facts: Fact[];
  name?: { name: string; place?: string; at: number };
  background?: Background;
  disc?: boolean;
  duration?: number;
}> = ({ photo, shape = "alpha", accent, facts, background = "paper", disc = true, duration = 2.5 }) => {
  const { W, L } = useLayout();
  const person = L({ x: 650, y: 560, w: 600, h: 860 }, { x: 420, y: 770, w: 580, h: 840 });
  return (
    <AbsoluteFill>
      <Bg bg={background} paper={PAPER} />
      <Push duration={duration}>
        {disc ? <AccentDisc x={person.x} y={person.y - L(40, 60)} size={L(720, 660)} color={accent} at={0.05} /> : null}
        <Cutout src={photo} shape={shape} x={person.x} y={person.y} width={person.w} height={person.h} at={0} from="drop" rotate={-2} seed={`pf-${photo}`} />
        {facts.map((f, i) => {
          const kind = f.kind ?? "label";
          if (kind === "headline")
            return <Headline key={i} text={f.text} x={L(1330, W / 2)} y={L(330, 300)} at={f.at} size={L(110, 96)} color="#111111" />;
          if (kind === "badge")
            return <Badge key={i} text={f.text} sub={f.sub} x={L(940, 790)} y={L(250, 440)} at={f.at} size={L(230, 250)} bg={accent} />;
          if (kind === "stamp") return <Stamp key={i} text={f.text} x={L(1330, 560)} y={L(760, 900)} at={f.at} size={L(100, 96)} />;
          return (
            <TornLabel key={i} text={f.text} x={L(1330, person.x + 40)} y={L(560 + i * 10, 1170)} rotate={-4} at={f.at} bg={accent} color="#111111" font="condensed" uppercase size={L(64, 62)} seed={`pf-l-${i}`} />
          );
        })}
      </Push>
    </AbsoluteFill>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 2. Событие / толпа: «на премьеру выстраиваются толпы людей».
// 1–3 архивных фото рваными полосами на тёмной бумаге (position — какую часть фото оставить: убрать чужие надписи),
// вспышки фотографов в моменты flashes, штамп («АНШЛАГ») и дата.
export const EventCrowd: React.FC<{
  photos: { src: string; position?: string; zoom?: number }[];
  accent: string;
  stamp?: { text: string; at: number };
  date?: { text: string; at: number };
  flashes?: number[];
  duration?: number;
}> = ({ photos, accent, stamp, date, flashes = [], duration = 2.2 }) => {
  const { L } = useLayout();
  const real = useRealTime();
  const boxes = L(
    [
      { x: 760, y: 470, w: 1100, h: 700, r: -3, from: "left" as const },
      { x: 1330, y: 640, w: 760, h: 500, r: 4, from: "right" as const },
      { x: 400, y: 300, w: 520, h: 360, r: -6, from: "top" as const },
    ],
    [
      { x: 540, y: 560, w: 980, h: 660, r: -3, from: "left" as const },
      { x: 590, y: 1000, w: 880, h: 520, r: 4, from: "right" as const },
      { x: 300, y: 330, w: 520, h: 360, r: -6, from: "top" as const },
    ],
  );
  // Вспышки: по реальному времени (не «на двойках»), короткие — 0,15 с.
  const flash = flashes.reduce((m, f) => Math.max(m, interpolate(real - f, [0, 0.03, 0.15], [0, 0.85, 0], clamp)), 0);
  return (
    <AbsoluteFill>
      <DarkPaper />
      <Push duration={duration}>
        {photos.slice(0, 3).map((p, i) => {
          const b = boxes[i];
          return (
            <Cutout key={i} src={p.src} position={p.position} zoom={p.zoom} x={b.x} y={b.y} width={b.w} height={b.h} rotate={b.r} at={i * 0.22} from={b.from} torn seed={`crowd-${i}`} />
          );
        })}
        {stamp ? <Stamp text={stamp.text} x={boxes[0].x} y={boxes[0].y} at={stamp.at} size={L(120, 120)} color="#D7262E" /> : null}
        {date ? (
          <TornLabel text={date.text} x={L(380, 280)} y={L(820, 1230)} rotate={-3} at={date.at} bg={accent} color="#111111" font="typewriter" size={L(46, 50)} seed="crowd-date" />
        ) : null}
      </Push>
      {flash > 0.01 ? (
        <AbsoluteFill style={{ background: "radial-gradient(circle at 62% 38%, rgba(255,255,255,1) 0%, rgba(255,255,255,0.6) 30%, rgba(255,255,255,0) 70%)", opacity: flash, mixBlendMode: "screen" }} />
      ) : null}
    </AbsoluteFill>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 3. Цитата из прессы: «критики восхваляют его талант».
// Вырезка газеты/журнала (скан; position — на нужной строке) + крупная цитата ПО-РУССКИ на кремовом обрывке, слова
// проявляются по очереди, ключевые слова выделяются маркером; ниже — источник машинописью.
export const PressQuote: React.FC<{
  // marks — строки на вырезке под маркер, в долях кадра вырезки [x, y, ширина, высота]; лучше вырезать скан
  // заранее ровно в пропорции рамки (9:16 — 1,6:1, 16:9 — 1,3:1), тогда доли = доли картинки.
  clipping?: { src: string; position?: string; marks?: [number, number, number, number][]; marksAt?: number };
  quote: string;
  source: string;
  accent: string;
  quoteAt?: number;
  accentWords?: string[]; // слова цитаты под маркер
  accentAt?: number;
  duration?: number;
}> = ({ clipping, quote, source, accent, quoteAt = 0.35, accentWords = [], accentAt, duration = 2.3 }) => {
  const { L } = useLayout();
  const t = useTime();
  const words = quote.split(/\s+/);
  const card = L({ left: 1050, top: 230, width: 780 }, { left: 70, top: 880, width: 900 });
  const fs = L(60, 62);
  const markAt = accentAt ?? quoteAt + words.length * 0.05 + 0.2;
  const norm = (w: string) => w.toLowerCase().replace(/[«»"“”.,!?:;—-]/g, "");
  const marked = new Set(accentWords.map(norm));
  return (
    <AbsoluteFill>
      <PaperBackground color="#E6E0D2" texture="grunge" halftone />
      <Push duration={duration}>
        {clipping ? (
          <Cutout
            src={clipping.src}
            position={clipping.position}
            x={L(560, 540)}
            y={L(500, 545)}
            width={L(860, 960)}
            height={L(660, 600)}
            rotate={-2.5}
            at={0}
            from="pop"
            torn
            seed="press-clip"
            overlay={(clipping.marks ?? []).map(([mx, my, mw, mh], i) => {
              const s0 = (clipping.marksAt ?? 0.3) + i * 0.3;
              const m = interpolate(t, [s0, s0 + 0.3], [0, 1], { ...clamp, easing: EASE_OUT });
              return t < s0 ? null : (
                <div key={i} style={{ position: "absolute", left: `${mx * 100}%`, top: `${my * 100}%`, width: `${mw * 100 * m}%`, height: `${mh * 100}%`, backgroundColor: accent, mixBlendMode: "multiply", opacity: 0.85, borderRadius: 3 }} />
              );
            })}
          />
        ) : null}
        <div style={{ position: "absolute", left: card.left, top: card.top, width: card.width, filter: "drop-shadow(0 8px 12px rgba(0,0,0,0.3))", opacity: t < quoteAt ? 0 : 1 }}>
          <div style={{ backgroundColor: "#FBF8F1", clipPath: tornPolygon("press-card", 3, 16), padding: `${fs * 0.5}px ${fs * 0.55}px ${fs * 0.45}px ${fs * 1.25}px`, position: "relative" }}>
            {/* кавычка — в своём поле слева, не на первой букве цитаты */}
            <div style={{ position: "absolute", left: fs * 0.12, top: -fs * 0.35, fontFamily: VOX_FONTS.serif, fontWeight: 900, fontSize: fs * 2.2, color: accent, lineHeight: 1 }}>«</div>
            <div style={{ fontFamily: VOX_FONTS.serif, fontStyle: "italic", fontWeight: 700, fontSize: fs, lineHeight: 1.18, color: "#141414" }}>
              {words.map((w, i) => {
                const start = quoteAt + i * 0.05;
                const p = interpolate(t, [start, start + 0.2], [0, 1], { ...clamp, easing: EASE_OUT });
                const m = marked.has(norm(w)) ? interpolate(t, [markAt, markAt + 0.3], [0, 1], clamp) : 0;
                return (
                  <span key={i} style={{ display: "inline-block", marginRight: "0.25em", opacity: t < start ? 0 : p, translate: `0px ${(1 - p) * 14}px`, background: m > 0 ? `linear-gradient(${accent}, ${accent}) no-repeat 0 72% / ${m * 100}% 42%` : undefined }}>
                    {w}
                  </span>
                );
              })}
            </div>
            <div style={{ fontFamily: VOX_FONTS.typewriter, fontSize: fs * 0.55, color: "#444", marginTop: fs * 0.35, opacity: interpolate(t, [quoteAt + 0.3, quoteAt + 0.6], [0, 1], clamp) }}>— {source}</div>
            <Halftone size={4} opacity={0.08} />
          </div>
        </div>
      </Push>
    </AbsoluteFill>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 4. Место: «не остаётся незамеченным в Голливуде».
// Фото места в рваной рамке (не на весь экран) на бумаге, подпись-полоска, мелкая строка (год), мини-карта с булавкой.
export const PlaceCard: React.FC<{
  photo: { src: string; position?: string };
  label: { text: string; at: number };
  sub?: { text: string; at: number };
  subSize?: number;
  miniMap?: { place: Place; bounds: [LonLat, LonLat]; at: number };
  accent: string;
  arrow?: { at: number; to: [number, number] }; // стрелка от подписи к точке на фото (координаты сцены)
  duration?: number;
}> = ({ photo, label, sub, subSize, miniMap, accent, arrow, duration = 2.2 }) => {
  const { L } = useLayout();
  const t = useTime();
  const box = L({ x: 760, y: 470, w: 1180, h: 760 }, { x: 520, y: 640, w: 960, h: 780 });
  const lab = L({ x: 520, y: 790 }, { x: 330, y: 1120 }); // в 16:9 выше полосы субтитров (центр ~85%)
  const inset = L({ x: 1580, y: 330, s: 380 }, { x: 760, y: 330, s: 320 });
  const mapIn = miniMap ? interpolate(t, [miniMap.at, miniMap.at + 0.3], [0, 1], { ...clamp, easing: EASE_OUT }) : 0;
  return (
    <AbsoluteFill>
      <PaperBackground color={PAPER} halftone />
      <Push duration={duration}>
        <Cutout src={photo.src} position={photo.position} x={box.x} y={box.y} width={box.w} height={box.h} rotate={-2} at={0} from="drop" torn seed="place" />
        <TornLabel text={label.text} x={lab.x} y={lab.y} rotate={-4} at={label.at} bg={accent} color="#111111" font="condensed" uppercase size={L(76, 72)} seed="place-label" />
        {sub ? (
          // справа от подписи: ширину полоски оцениваем по числу букв (Oswald 700 ≈ 0,5 кегля на букву + поля)
          <TornLabel text={sub.text} x={lab.x + (label.text.length * L(76, 72) * 0.5 + L(76, 72) * 0.84) / 2 + (sub.text.length * (subSize ?? L(40, 42)) * 0.62) / 2 + (subSize ? 40 : 10)} y={lab.y + L(20, 24)} rotate={3} at={sub.at} bg="#FBF8F1" color="#111111" font="typewriter" size={(subSize ?? L(40, 42))} seed="place-sub" />
        ) : null}
        {arrow ? <MarkerArrow x1={lab.x + 120} y1={lab.y - 60} x2={arrow.to[0]} y2={arrow.to[1]} at={arrow.at} color="#111111" bend={0.3} /> : null}
        {miniMap && t >= miniMap.at ? (
          <div style={{ position: "absolute", left: inset.x - inset.s / 2, top: inset.y - inset.s / 2, width: inset.s, height: inset.s, border: "10px solid #FBF8F1", boxShadow: "0 10px 16px rgba(0,0,0,0.35)", rotate: "4deg", overflow: "hidden", opacity: mapIn, scale: String(0.85 + 0.15 * mapIn) }}>
            <PaperMap bounds={miniMap.bounds} width={inset.s - 20} height={inset.s - 20} padding={8} grid={false} lakes={false}>
              <MapPin place={miniMap.place} at={miniMap.at + 0.2} color={accent} size={L(40, 38)} doppler />
            </PaperMap>
          </div>
        ) : null}
      </Push>
    </AbsoluteFill>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 5. Перемещение: «переманить на другой континент».
// Карта: сначала крупно место отправления (подсвечена страна), затем отъезд; маршрут рисуется, по нему едет вырезка
// (человек, самолёт); в конце падает булавка с расходящимися кругами. Подписи не мельчают при отъезде.
export const MapJourney: React.FC<{
  from: { place: Place; label: string };
  to: { place: Place; label: string };
  accent: string;
  highlight?: string; // страна отправления, код или название
  traveler?: string; // PNG с прозрачностью
  routeAt?: number;
  routeDuration?: number;
  zoomFrom?: number; // крупность начала (1 — без отъезда)
  bounds?: [LonLat, LonLat];
  title?: { text: string; at: number };
  pinSize?: number;
}> = ({ from, to, accent, highlight, traveler, routeAt = 0.8, routeDuration = 0.9, zoomFrom = 1.8, bounds, title, pinSize }) => {
  const { W, H, L } = useLayout();
  const a = typeof from.place === "string" ? cityLonLat(from.place) : from.place;
  const b = typeof to.place === "string" ? cityLonLat(to.place) : to.place;
  const auto: [LonLat, LonLat] = [
    [Math.min(a[0], b[0]) - 14, Math.min(a[1], b[1]) - 12],
    [Math.max(a[0], b[0]) + 14, Math.max(a[1], b[1]) + 12],
  ];
  const pts = [from.place, to.place];
  const westward = b[0] < a[0]; // маршрут идёт на запад — влево по карте
  return (
    <AbsoluteFill>
      <PaperMap
        bounds={bounds ?? auto}
        width={W}
        height={H}
        grid={10}
        zoom={zoomFrom > 1 ? { to: from.place, from: zoomFrom, scale: 1, start: Math.max(0, routeAt - 0.45), end: routeAt + 0.35 } : undefined}
      >
        {highlight ? <RegionFill target={highlight} at={-1} color={accent} /> : null}
        <MapRoute points={pts} at={routeAt} duration={routeDuration} bend={0.2} />
        {traveler ? <MapTraveler points={pts} at={routeAt} duration={routeDuration} bend={0.2} src={traveler} /> : null}
        {/* Булавки — поверх маршрута, чтобы линия не шла по подписи. Фото путешественника стоит над булавками —
            подписи тогда сбоку, со стороны, противоположной маршруту, иначе фото их закрывает. */}
        <MapPin place={from.place} label={from.label} labelSide={traveler ? (westward ? "right" : "left") : "top"} at={-1} color={accent} doppler={false} size={pinSize} />
        <MapPin place={to.place} label={to.label} labelSide={traveler ? (westward ? "left" : "right") : "top"} at={routeAt + routeDuration - 0.05} color={accent} size={pinSize} />
      </PaperMap>
      {title ? <TornLabel text={title.text} x={W / 2} y={L(140, 320)} rotate={-2} at={title.at} bg="#FBF8F1" color="#111111" font="condensed" uppercase size={L(60, 64)} seed="journey-title" /> : null}
    </AbsoluteFill>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 6. Цифра / дата: «в 1939 году», «12 фильмов». Число крупно на круге-акценте (счётчиком или через размытие) + подпись.
export const BigNumber: React.FC<{
  value: number | string;
  accent: string;
  label?: { text: string; at: number };
  at?: number;
  odometer?: boolean;
  from?: number;
  prefix?: string;
  suffix?: string;
  background?: Background;
  duration?: number;
}> = ({ value, accent, label, at = 0, odometer = typeof value === "number", from = 0, prefix, suffix, background = "paper", duration = 2 }) => {
  const { W, L } = useLayout();
  const cy = L(470, 640);
  return (
    <AbsoluteFill>
      <Bg bg={background} paper={PAPER} />
      <Push duration={duration}>
        <AccentDisc x={W / 2} y={cy} size={L(600, 640)} color={accent} at={at} />
        {odometer && typeof value === "number" ? (
          <Odometer value={value} from={from} x={W / 2} y={cy} at={at + 0.05} size={L(280, 250)} color="#111111" prefix={prefix} suffix={suffix} />
        ) : (
          <Headline text={`${prefix ?? ""}${value}${suffix ?? ""}`} x={W / 2} y={cy} at={at + 0.05} size={L(300, 260)} italic color="#111111" />
        )}
        {label ? <TornLabel text={label.text} x={W / 2} y={L(800, 1060)} rotate={-3} at={label.at} bg="#111111" color="#F5F2EA" font="condensed" uppercase size={L(64, 62)} seed="bignum" /> : null}
      </Push>
    </AbsoluteFill>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 7. Вопрос: «Но поедет ли он в Америку?» — слова из обрывков + огромный знак вопроса. Субтитры на эту фразу скрыть
// (hideAt у Captions): надпись и есть эти слова.
export const QuestionCard: React.FC<{
  words: string[];
  accent: string;
  at?: number;
  stagger?: number;
  image?: string; // вырезка (PNG) — кто задаёт вопрос / о ком
  background?: Background;
  duration?: number;
}> = ({ words, accent, at = 0, stagger = 0.12, image, background = "dark", duration = 2 }) => {
  const { W, L } = useLayout();
  const t = useTime();
  const qAt = at + words.length * stagger + 0.1;
  const q = interpolate(t, [qAt, qAt + 0.25], [0, 1], { ...clamp, easing: EASE_OUT });
  return (
    <AbsoluteFill>
      <Bg bg={background} paper={PAPER} />
      <Push duration={duration}>
        {/* вырезка — сразу с начала вставки, чтобы не было пустого кадра до первого слова */}
        {image ? <Cutout src={image} shape="alpha" x={L(420, 300)} y={L(640, 1000)} width={L(420, 420)} height={L(620, 560)} rotate={-3} at={0} from="drop" seed="q-img" /> : null}
        {/* без вырезки слева вопрос и «?» стоят по центру, иначе кадр перекошен вправо */}
        <RansomTitle words={words} x={image ? L(W * 0.58, W / 2) : W / 2} y={L(360, 520)} at={at} stagger={stagger} size={L(84, 88)} maxWidth={L(1300, 960)} accent={accent} seed="question" />
        {t >= qAt ? (
          <div style={{ position: "absolute", left: image ? L(1440, 760) : W / 2, top: image ? L(560, 880) : L(640, 880), translate: "-50% -50%", rotate: `${8 - 8 * q}deg`, scale: String(0.6 + 0.4 * q), opacity: q, filter: "drop-shadow(0 8px 10px rgba(0,0,0,0.4))" }}>
            <div style={{ backgroundColor: accent, clipPath: tornPolygon("q-mark", 6, 10), padding: "10px 46px 0", fontFamily: VOX_FONTS.serif, fontWeight: 900, fontSize: L(300, 320), lineHeight: 1, color: "#111111" }}>?</div>
          </div>
        ) : null}
      </Push>
    </AbsoluteFill>
  );
};
