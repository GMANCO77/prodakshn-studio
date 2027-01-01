"""Черновая нарезка по cut.json (шаг 1).

Запуск из корня проекта:
    tools/venv/bin/python tools/render_cut.py Клиенты/<клиент>/Экспорт/<ролик>/cut.json [--out <папка ролика>/cut.mp4]

Делает:
  - cut.mp4 — оставленные отрезки подряд. Границы привязаны к кадрам исходника, на каждом стыке
    звук плавно сходит и входит за 10 мс, чтобы не щёлкало;
  - cut-words.json — слова, попавшие в нарезку, со временем на её таймлайне (для субтитров в Remotion);
  - paper-edit.md — текст нарезки по отрезкам, чтобы прочитать её подряд и проверить стыки.
Звук не чистится: это шаг 2.

Видео кодируется по одному отрезку, потом куски склеиваются без пережатия. Одной командой нельзя: если отрезки
переставлены местами, ffmpeg держит в памяти все кадры между ними (4K с телефона — больше 7 ГБ).
--fit 900x1600 — уменьшить кадр так, чтобы он закрывал этот размер (так делает Studio); мелкое видео не растягивается.
"""

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cutlib  # noqa: E402
from studio_worker_diagnostics import enabled, observe, stage  # noqa: E402

FADE = 0.01


def fit_filter(fit: str | None) -> str:
    """Кадр не больше нужного для этого размера. Стороны чётные: иначе yuv420p не собрать."""
    if not fit:
        return ""
    width, height = (int(side) for side in fit.split("x"))
    share = f"min(1,max({width}/iw,{height}/ih))"
    return f",scale=w='2*round(iw*{share}/2)':h='2*round(ih*{share}/2)':flags=bicubic"


def encode(source: Path, segments: list[dict], rate, video: list[str], fit: str | None, folder: Path) -> Path:
    """Отрезки по очереди: в памяти только кадры текущего. Возвращает список для склейки."""
    names = []
    total, done = sum(seg["end_f"] - seg["start_f"] for seg in segments), 0
    for i, seg in enumerate(segments):
        name = f"{i:04d}.mp4"
        # На четверть кадра раньше: округление времени в файле не должно съесть первый кадр.
        start = max(0.0, float((seg["start_f"] - 0.25) / rate))
        subprocess.run([
            cutlib.FFMPEG, "-v", "error", "-y", "-ss", f"{start:.6f}", "-i", str(source), "-map", "0:v:0", "-an", "-sn", "-dn",
            "-vf", f"fps={rate}:start_time=0{fit_filter(fit)}", "-frames:v", str(seg["end_f"] - seg["start_f"]),
            *video, "-bf", "0", "-video_track_timescale", str(rate.numerator), str(folder / name),
        ], check=True)
        names.append(f"file '{name}'")
        done += seg["end_f"] - seg["start_f"]
        # Эту строку читает сборщик студии (apps/worker/progress.mjs): по ней видно, сколько собрано.
        print(f"Нарезано кадров {done}/{total}", flush=True)
    listing = folder / "list.txt"
    listing.write_text("\n".join(names) + "\n", encoding="utf-8")
    return listing


def main() -> None:
    parser = argparse.ArgumentParser(description="Черновая нарезка по cut.json")
    parser.add_argument("cut")
    parser.add_argument("--out")
    parser.add_argument("--fit", help="размер кадра, который нужно закрыть, например 900x1600")
    args = parser.parse_args()

    cut_path = Path(args.cut)
    cut = cutlib.load_cut(cut_path)
    source = cutlib.project_path(cut["source"])
    media = observe("ffprobe-video", cutlib.probe_media, source)
    rate = media["rate"]
    segments = cutlib.snapped_segments(cut, rate)
    out = Path(args.out) if args.out else cut_path.parent / "cut.mp4"
    has_audio = media["audio_channels"] > 0

    n = len(segments)
    audio_codec = "aac" if has_audio else None
    video_codec, encoder_preset, crf, pixel_format = "libx264", "medium", 16, "yuv420p"
    video = ["-c:v", video_codec, "-preset", encoder_preset, "-crf", str(crf), "-pix_fmt", pixel_format]
    parts = []
    if has_audio:
        for i, seg in enumerate(segments):
            length = seg["end"] - seg["start"]
            fades = []
            if i > 0:
                fades.append(f"afade=t=in:d={FADE}")
            if i < n - 1:
                fades.append(f"afade=t=out:st={max(0.0, length - FADE):.4f}:d={FADE}")
            chain = ",".join([f"atrim=start={seg['start']}:end={seg['end']}", "asetpts=PTS-STARTPTS", *(["volume=0"] if seg["mute"] else fades)])
            parts.append(f"[1:a:0]{chain}[a{i}]")
        labels = "".join(f"[a{i}]" for i in range(n))
        parts.append(f"{labels}concat=n={n}:v=0:a=1[aout]")

    def cut_video() -> None:
        with tempfile.TemporaryDirectory(prefix="cut-", dir=out.parent) as folder:
            listing = encode(source, segments, rate, video, args.fit, Path(folder))
            command = [cutlib.FFMPEG, "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(listing)]
            if has_audio:
                # fast: обычный режим (twoloop) в ffmpeg 9.1 на части записей зацикливается навсегда.
                command += ["-vn", "-i", str(source), "-filter_complex", ";".join(parts), "-map", "0:v:0", "-map", "[aout]",
                            "-c:a", audio_codec, "-aac_coder", "fast", "-b:a", "192k"]
            subprocess.run([*command, "-c:v", "copy", "-video_track_timescale", str(rate.numerator),
                            "-movflags", "+faststart", str(out)], check=True)

    with stage(
        "render.cut.ffmpeg.started", "render.cut.ffmpeg.completed", "render.cut.ffmpeg.failed",
        segment_count=n, has_audio=has_audio, video_codec=video_codec, audio_codec=audio_codec,
        pixel_format=pixel_format, encoder_preset=encoder_preset, crf=crf, frame_rate_num=rate.numerator,
        frame_rate_den=rate.denominator, width=media["width"], height=media["height"],
    ) as execution:
        observe("ffmpeg-cut", cut_video)
        if enabled():
            try:
                execution.attributes["bytes"] = out.stat().st_size
            except OSError:
                pass

    total_f = sum(s["end_f"] - s["start_f"] for s in segments)
    total = float(total_f / rate)
    words = cutlib.words_on_timeline(cut, segments, rate)
    (out.parent / "cut-words.json").write_text(json.dumps(words, ensure_ascii=False, indent=1), encoding="utf-8")

    offsets = cutlib.timeline_offsets(segments)
    source_words = cutlib.load_words(cut)
    lines = [f"# Бумажная нарезка: {cut['name']}", "", f"Исходник: `{cut['source']}`. Длина нарезки: {total:.2f} с.", ""]
    for i, (seg, offset) in enumerate(zip(segments, offsets), 1):
        text = " ".join(
            cutlib.fix_word(w["word"], cut.get("replacements", {}))
            for w in source_words
            if seg["start"] <= (w["start"] + w["end"]) / 2 < seg["end"]
        )
        start_on_cut = float(offset / rate)
        lines.append(
            f"**{i}.** исходник {seg['start']:.2f}–{seg['end']:.2f} с → нарезка {start_on_cut:.2f} с"
            + (f" ({seg['note']})" if seg["note"] else "")
        )
        lines.append(f"> {text or '(без слов)'}")
        lines.append("")
    (out.parent / "paper-edit.md").write_text("\n".join(lines), encoding="utf-8")

    print(f"Нарезка: {out} ({n} отрезков, {total:.2f} с)")
    print(f"Слова на таймлайне нарезки: {out.parent / 'cut-words.json'} ({len(words)})")
    print(f"Бумажная нарезка: {out.parent / 'paper-edit.md'}")


if __name__ == "__main__":
    main()
