import { AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { ShapeMatchCut } from "../shared/ShapeMatchCut";
import { Stage, useStage } from "../shared/Stage";
import { COUNTRIES } from "../shared/maps";
import {
  ArchiveLabel, ArchiveTreatment, BarChart, BigNumber, CloudLayer, Cutout, EventCrowd, FocusHunt, MapJourney,
  MapPin, MarkerHighlight, MotionRate, NameMark, Odometer, PaperBackground, PaperMap, PassThrough, PeakCut, PersonFact,
  PhotoParallax, PlaceCard, PressQuote, QuestionCard, RansomTitle, RegionFill, SceneStack, ScreenTreatment,
  SilhouetteFill, SketchPhoto, TearReveal, TimelineBar, TornLabel,
} from "../styles/vox/components";
import { HistoricPhoto } from "../styles/vox/components/HistoricPhoto";
import { VOX_FONTS, theme } from "../styles/vox/theme";
import { barShares } from "./caption-rules";

type Point = [number, number];
type Image = { src: string; size?: Point };
type Parameters = Record<string, string | number | number[]>;
export type TechniqueEdit = {
  presetId?: string;
  parameters?: Parameters;
  images?: Record<string, Image>;
  startMs: number;
  endMs: number;
  accent?: string; // цвет стиля ролика вместо жёлтого VOX
};

const { ink, paper } = theme.colors;
const footage = new Set(["vox-t02", "vox-t04", "vox-f01"]);

export function StudioFootage({ edits, children }: { edits: TechniqueEdit[]; children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  let result = children;
  for (const edit of edits) {
    const from = Math.round(edit.startMs * fps / 1000);
    const to = Math.max(from + 1, Math.round(edit.endMs * fps / 1000));
    if (frame < from || frame >= to) continue;
    const start = from / fps;
    const end = to / fps;
    if (edit.presetId === "vox-t02") {
      result = <FocusHunt at={[start]} duration={end - start}>{result}</FocusHunt>;
    } else if (edit.presetId === "vox-t04") {
      result = <PeakCut start={start} end={end} from={{ scale: 1.18, x: -width * 0.025 }}
        to={{ scale: 1.18, x: width * 0.025 }} a={result} b={result} />;
    } else if (edit.presetId === "vox-f01") {
      const zoom = 1 + Number(edit.parameters?.zoom ?? 22) / 100;
      result = <AbsoluteFill style={{ scale: String(zoom), transformOrigin: "50% 42%" }}>{result}</AbsoluteFill>;
    }
  }
  return <>{result}</>;
}

function mapBounds([lon, lat]: Point, wide = 12): [Point, Point] {
  const tall = wide * 7 / 12;
  return [[Math.max(-180, lon - wide), Math.max(-80, lat - tall)], [Math.min(180, lon + wide), Math.min(80, lat + tall)]];
}

function Photo({ src }: { src: string }) {
  return <Img src={staticFile(src)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
}

function TechniqueScene({ edit }: { edit: TechniqueEdit }) {
  const { width: w, height: h } = useStage();
  const p = edit.parameters ?? {};
  const accent = edit.accent ?? theme.colors.accent;
  const image = (key: string) => edit.images?.[key]?.src ?? "";
  const text = (key: string) => typeof p[key] === "string" ? String(p[key]) : "";
  const point = (key: string, fallback: Point = [0, 0]): Point => {
    const value = p[key];
    return Array.isArray(value) && value.length === 2 ? [value[0], value[1]] : fallback;
  };
  const duration = Math.max(0.1, (edit.endMs - edit.startMs) / 1000);
  const caption = text("text");
  const words = caption.split(/\s+/).filter(Boolean);
  const image1 = image("image");
  const image2 = image("image2");
  const image3 = image("image3");
  // В 9:16 кадр узкий: надписи от ширины в ~1,45 раза крупнее, иначе на телефоне мелко. Подпись стоит выше
  // полосы субтитров (центр ~71,5% в 9:16, ~85% в 16:9) и растёт вверх.
  const vertical = h > w;
  const u = vertical ? 1.45 : 1;
  const title = (value: string, at = 0.15) => <TornLabel text={value} x={w * 0.5} y={h * (vertical ? 0.655 : 0.72)} at={at}
    anchor="bottom" bg={accent} color={ink} maxWidth={w * (vertical ? 0.86 : 0.8)} size={Math.round(w * 0.045 * u)} />;
  const place = point("place");
  const region = text("region");
  const photo = image1 ? <Photo src={image1} /> : null;

  switch (edit.presetId) {
    case "vox-v01":
      return <PersonFact photo={image1} shape="rect" accent={accent} duration={duration}
        facts={[{ text: caption, at: duration * 0.14, kind: "label" }]}
        name={text("name") ? { name: text("name"), at: duration * 0.28 } : undefined} />;
    case "vox-v02":
      return <EventCrowd photos={[image1, image2, image3].filter(Boolean).map(src => ({ src }))}
        accent={accent} stamp={{ text: caption, at: duration * 0.3 }} duration={duration} />;
    case "vox-v03":
      return <PressQuote clipping={image1 ? { src: image1 } : undefined} quote={caption} source={text("source")}
        accent={accent} quoteAt={duration * 0.12} duration={duration} />;
    case "vox-v04":
      return <PlaceCard photo={{ src: image1 }} label={{ text: caption, at: duration * 0.2 }}
        sub={text("date") ? { text: text("date"), at: duration * 0.3 } : undefined} subSize={vertical ? 58 : 56} accent={accent} duration={duration} />;
    case "vox-v05":
      return <MapJourney from={{ place: point("from"), label: text("fromLabel") }} to={{ place: point("to"), label: text("toLabel") }}
        accent={accent} traveler={image1 || undefined} routeAt={duration * 0.14} routeDuration={duration * 0.65} pinSize={vertical ? 78 : 64} />;
    case "vox-v06": {
      const value = /^\d{1,9}$/.test(caption) ? Number(caption) : caption;
      return <BigNumber value={value} accent={accent} at={duration * 0.05} duration={duration}
        label={text("caption") ? { text: text("caption"), at: duration * 0.25 } : undefined} />;
    }
    case "vox-v07":
      return <QuestionCard words={words} image={image1 || undefined} accent={accent} at={duration * 0.08}
        stagger={Math.min(0.12, duration * 0.38 / words.length)} duration={duration} />;
    case "vox-v08":
      return <PaperMap bounds={mapBounds(place)} width={w} height={h}>
        {COUNTRIES.some(country => country.id === region) && <RegionFill target={region} color={accent} />}
        <MapPin place={place} label={caption} color={accent} at={duration * 0.16} size={vertical ? 82 : 68} />
      </PaperMap>;
    case "vox-v09":
      return <AbsoluteFill><PaperBackground color={paper} />
        {typeof p.value === "number" && <Odometer value={p.value} x={w / 2} y={h * 0.32} duration={duration * 0.62}
          size={w * 0.1 * u} color={ink} />}
        <TimelineBar x={w * 0.18} y={h * 0.55} width={w * 0.64} duration={duration * 0.7} accent={accent}
          start={{ label: text("fromLabel") }} end={{ label: text("toLabel") }} size={w * 0.048 * u} />
      </AbsoluteFill>;
    case "vox-v10":
      return <AbsoluteFill><PaperBackground color={paper} />
        <RansomTitle words={words} x={w / 2} y={h * 0.38} size={w * 0.07 * u} maxWidth={w * 0.86} accent={accent}
          stagger={Math.min(0.12, duration * 0.4 / words.length)} />
        {text("caption") && title(text("caption"), duration * 0.46)}
      </AbsoluteFill>;
    case "vox-v11":
      return <SceneStack duration={duration} layers={[
        { at: 0, from: "top", node: photo },
        { at: duration * 0.22, from: "bottom", node: image2 ? <Cutout src={image2} shape="alpha" x={w / 2} y={h / 2}
          width={w * 0.65} height={h * 0.65} from="none" /> : null },
        { at: duration * 0.4, from: "left", node: title(caption, 0) },
      ]} />;
    case "vox-v12":
      return <ScreenTreatment crt>
        {photo}
        {/* маркер — по строке на экране, выше подписи, а не под ней */}
        <MarkerHighlight x={w * 0.18} y={h * (vertical ? 0.34 : 0.36)} w={w * 0.64} h={h * (vertical ? 0.045 : 0.075)} at={duration * 0.2} />
        {title(caption, duration * 0.32)}
      </ScreenTreatment>;
    case "vox-v13":
      return <AbsoluteFill><PaperBackground color={paper} />
        <SilhouetteFill src={image1} x={w / 2} y={h * 0.42} width={w * 0.63} height={h * 0.66}>
          {/* в силуэте видно середину карты: берём шире, чтобы попали берега и границы */}
          <PaperMap bounds={mapBounds(place, 34)} width={w * 0.63} height={h * 0.66}>
            <MapPin place={place} color={accent} at={duration * 0.22} size={vertical ? 82 : 72} />
          </PaperMap>
        </SilhouetteFill>
        {title(caption, duration * 0.35)}
      </AbsoluteFill>;
    case "vox-v14":
      return <PhotoParallax photo={image1} cutout={image2} plate={image3 || undefined} end={duration} grayscale={false} />;
    case "vox-v15":
      return <ArchiveTreatment>
        {photo}
        <ArchiveLabel title={caption} date={text("date") || undefined} x={w * 0.09} y={h * 0.61}
          at={duration * 0.15} bg="#211e17" size={w * 0.042 * u} dateScale={0.74} />
      </ArchiveTreatment>;
    case "vox-v16":
      return <AbsoluteFill><PaperBackground color={paper} />
        <SketchPhoto src={image1} x={w / 2} y={h / 2} width={w} height={h} duration={duration * 0.55} />
      </AbsoluteFill>;
    case "vox-v17": {
      const bars = barShares(Array.isArray(p.values) ? p.values : []);
      return <AbsoluteFill><PaperBackground color={paper} />
        <div style={{ position: "absolute", left: "12%", right: "12%", top: "12%", textAlign: "center",
          fontFamily: VOX_FONTS.serif, fontSize: w * 0.05 * u, fontWeight: 800, color: ink }}>{caption}</div>
        <BarChart x={w * 0.18} y={h * (vertical ? 0.64 : 0.73)} width={w * 0.64} height={h * (vertical ? 0.44 : 0.42)}
          values={bars.shares} labels={(Array.isArray(p.values) ? p.values : []).map(value => Number(value).toLocaleString("ru-RU"))} labelSize={w * 0.034 * u} color={ink} accent={accent} accentIndex={bars.accentIndex}
          stagger={duration / (Math.max(1, bars.shares.length) * 3)} />
      </AbsoluteFill>;
    }
    case "vox-t01":
      return <TearReveal duration={duration * 0.85}>{photo}</TearReveal>;
    case "vox-t03":
      return <PassThrough start={0} end={duration * 0.86} front={<><PaperBackground color="#7899aa" />
        <CloudLayer count={6} seed="studio-clouds" /></>} back={photo} />;
    case "vox-t05":
      return <ShapeMatchCut fillBlur={20} shots={[
        { src: image1, imgSize: edit.images?.image?.size ?? [w, h], anchor: point("anchor1", [0.5, 0.5]),
          size: Number(p.size1 ?? 55) / 100, duration: duration / 2 },
        { src: image2, imgSize: edit.images?.image2?.size ?? [w, h], anchor: point("anchor2", [0.5, 0.5]),
          size: Number(p.size2 ?? 55) / 100, duration: duration / 2 },
      ]} />;
    case "vox-f02":
      return <NameMark name={caption} place={text("place") || undefined} x={w * 0.1} y={h * (vertical ? 0.6 : 0.68)}
        markColor={accent} size={w * 0.046 * u} placeScale={0.72} />;
    case "vox-h01":
      return <HistoricPhoto seed={image1}
        texture={{ src: "styles/vox/textures/paper-grain.png", kind: "surface", blend: "soft-light", opacity: 0.45 }}>
        {photo}
      </HistoricPhoto>;
    default:
      return null;
  }
}

export function VoxTechnique({ edit }: { edit: TechniqueEdit }) {
  const { width, height } = useVideoConfig();
  if (edit.presetId && footage.has(edit.presetId)) return null;
  const vertical = height > width;
  return <Stage width={vertical ? 1080 : 1920} height={vertical ? 1920 : 1080} transparent>
    <MotionRate fps={12}><TechniqueScene edit={edit} /></MotionRate>
  </Stage>;
}
