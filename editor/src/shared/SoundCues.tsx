import { Audio } from "@remotion/media";
import { Sequence, interpolate, staticFile, useVideoConfig } from "remotion";

// Звуковые эффекты по времени. Файлы — копии из библиотек (База/sfx, Ассеты стиля) в editor/public/<клиент>/<ролик>/sfx.
// Обычно звуки ролика задаются звуковой картой sfx.json рядом с композицией (cuesFromSheet ниже): её проверяет и
// сводит tools/sfx_check.py, правила — База/знания/звук.md.
export type SoundCue = {
  name: string;
  file: string; // путь внутри editor/public/
  at: number; // когда начать кусок файла, с
  volume: number;
  trim?: number; // пропустить начало файла, с (один дубль из многодублевого файла)
  maxSeconds?: number;
  fadeOutSeconds?: number;
};

// Строка звуковой карты: moment — момент события на экране, align — где в файле (после trim) это событие
// (атака, у вжуха и нарастания — пик). Остальные поля карты (level, kind, origin…) нужны инструментам, не рендеру.
export type SheetCue = {
  name: string;
  file: string; // внутри editor/public/<dir>/
  moment: number;
  align?: number;
  volume: number;
  trim?: number;
  maxSeconds?: number;
  fadeOutSeconds?: number;
  off?: boolean;
};

export type SoundSheet = { dir: string; cues: SheetCue[] };

export const cuesFromSheet = (sheet: SoundSheet): SoundCue[] =>
  sheet.cues
    .filter((c) => !c.off)
    .map((c) => ({
      name: c.name,
      file: `${sheet.dir}/${c.file}`,
      at: c.moment - (c.align ?? 0),
      volume: c.volume,
      trim: c.trim,
      maxSeconds: c.maxSeconds,
      fadeOutSeconds: c.fadeOutSeconds,
    }));

const Cue: React.FC<{ cue: SoundCue }> = ({ cue }) => {
  const { fps } = useVideoConfig();
  const duration = cue.maxSeconds ? Math.round(cue.maxSeconds * fps) : undefined;
  const fade = cue.fadeOutSeconds && duration ? cue.fadeOutSeconds * fps : 0;
  return (
    <Sequence name={cue.name} from={Math.round(cue.at * fps)} durationInFrames={duration}>
      <Audio
        src={staticFile(cue.file)}
        trimBefore={cue.trim ? Math.round(cue.trim * fps) : undefined}
        volume={
          fade && duration
            ? (f) =>
                interpolate(f, [duration - fade, duration], [cue.volume, 0], {
                  extrapolateLeft: "clamp",
                  extrapolateRight: "clamp",
                })
            : cue.volume
        }
      />
    </Sequence>
  );
};

export const SoundCues: React.FC<{ cues: SoundCue[] }> = ({ cues }) => (
  <>
    {cues.map((cue) => (
      <Cue key={cue.name} cue={cue} />
    ))}
  </>
);
