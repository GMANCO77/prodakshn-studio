import { Video } from "@remotion/media";
import { AbsoluteFill, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { AnalogLook } from "./Analog";
import { FocusHunt } from "./Camera";
import { TearReveal } from "./Transitions";

// Каркас стиля: говорящий в кадре целиком + коллажные вставки на весь экран по таймкодам слов.
// Голос и звук исходника продолжают звучать под вставками. Внутри вставки время идёт от её начала.
// Каждая вставка по умолчанию получает «аналоговость» (зерно, лёгкая аберрация, засветка, виньетка).
export type InsertSpec = {
  name: string;
  start: number; // секунды ролика
  end: number;
  focusHunt?: boolean; // «поиск фокуса» на входе (то же, что enter: "focus")
  enter?: "cut" | "focus" | "tear"; // вход: склейка (по умолчанию), поиск фокуса, рваная бумага
  analog?: boolean; // по умолчанию true; false — если обработка уже внутри (экран, архив)
  content: React.ReactNode;
};

const Enter: React.FC<{ insert: InsertSpec; children: React.ReactNode }> = ({ insert, children }) => {
  const enter = insert.enter ?? (insert.focusHunt ? "focus" : "cut");
  if (enter === "focus") return <FocusHunt at={[0]}>{children}</FocusHunt>;
  if (enter === "tear") return <TearReveal seed={insert.name}>{children}</TearReveal>;
  return <>{children}</>;
};

// punchIns — резкие наезды на лицо между вставками (жёсткая смена масштаба на слове, без плавности):
// с момента at кадр увеличен в scale раз до следующего наезда; scale 1 — вернуть общий план.
// Правило стиля: кусок лица дольше 3 с без вставок получает наезд или подпись.
export type PunchIn = { at: number; scale: number; origin?: string };

export const TalkingHeadWithInserts: React.FC<{
  video: string; // путь внутри editor/public/
  inserts: InsertSpec[];
  punchIns?: PunchIn[];
}> = ({ video, inserts, punchIns = [] }) => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const t = frame / fps;
  const current = [...punchIns].sort((a, b) => a.at - b.at).filter((p) => p.at <= t).pop();
  return (
    <AbsoluteFill style={{ backgroundColor: "#111111" }}>
      <AbsoluteFill style={{ scale: String(current?.scale ?? 1), transformOrigin: current?.origin ?? "50% 35%" }}>
        <Video name="Говорящий" src={staticFile(video)} objectFit="cover" style={{ width: "100%", height: "100%" }} />
      </AbsoluteFill>
      {inserts.map((insert) => (
        <Sequence
          key={insert.name}
          name={`Вставка: ${insert.name}`}
          from={Math.round(insert.start * fps)}
          durationInFrames={Math.round((insert.end - insert.start) * fps)}
        >
          <AbsoluteFill style={{ overflow: "hidden" }}>
            <Enter insert={insert}>{insert.analog === false ? insert.content : <AnalogLook>{insert.content}</AnalogLook>}</Enter>
          </AbsoluteFill>
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
