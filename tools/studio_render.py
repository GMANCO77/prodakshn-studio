"""Render a validated Продакшн Студио revision through the existing cut pipeline."""
import argparse
import hashlib
import json
import math
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from fractions import Fraction
from pathlib import Path

import cutlib
from studio_worker_diagnostics import details_enabled, emit, milliseconds_since, observe, stage

ROOT = Path(__file__).resolve().parents[1]
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp"}
# fast: обычный режим кодировщика (twoloop) в ffmpeg 9.1 на части записей зацикливается навсегда (поймано 2026-12-23).
AAC = ("-c:a", "aac", "-aac_coder", "fast", "-b:a", "192k")
AUDIO_SUFFIXES = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac"}
FONT_SUFFIXES = {".ttf", ".otf", ".woff2"}
# Форматы и готовые звуки — те же, что в studio/packages/contracts (looks.mjs, sketch.mjs).
FORMATS = {"9:16": (720, 1280), "4:5": (864, 1080), "1:1": (1080, 1080), "16:9": (1280, 720)}
FINALS = {"9:16": (1080, 1920), "4:5": (1080, 1350), "1:1": (1080, 1080), "16:9": (1920, 1080)}
SOUNDS = Path("looks/sfx")
VOICE_LUFS, FINAL_LUFS, PEAK = -16, -14, -1.5
VIDEO_SUFFIXES = {".mp4", ".mov", ".mkv", ".webm", ".m4v"}


def verified_assets(revision: dict, media_root: Path) -> dict:
    resolved = {}
    with stage(
        "render.assets.verify.started", "render.assets.verify.completed", "render.assets.verify.failed",
        asset_count=len(revision["assets"]), verified_asset_count=0,
    ) as verification:
        try:
            media_root = media_root.resolve(strict=True)
        except OSError:
            verification.failed("media_root_inaccessible")
            raise
        for asset in revision["assets"]:
            started = time.monotonic()
            fields = {"asset_id": asset["id"], "expected_bytes": asset["size"], "expected_sha256": asset["sha256"]}
            reason = "asset_unavailable"
            try:
                path = (media_root / asset["path"]).resolve(strict=True)
                if not path.is_relative_to(media_root):
                    reason = "asset_outside_root"
                    raise ValueError()
                info = path.stat()
                fields["bytes"] = info.st_size
                if not stat.S_ISREG(info.st_mode):
                    reason = "asset_not_regular"
                    raise ValueError()
                if info.st_size != asset["size"]:
                    reason = "asset_size_mismatch"
                    raise ValueError()
                with path.open("rb") as stream:
                    fields["actual_sha256"] = hashlib.file_digest(stream, "sha256").hexdigest()
                fields["hash_matches"] = fields["actual_sha256"] == asset["sha256"]
                if not fields["hash_matches"]:
                    reason = "asset_hash_mismatch"
                    raise ValueError()
            except (OSError, ValueError) as error:
                if isinstance(error, FileNotFoundError):
                    reason = "asset_missing"
                emit("render.asset.failed", attributes={**fields, "technical_reason": reason},
                     duration_ms=milliseconds_since(started), error=error)
                verification.failed(reason, error)
                raise ValueError("Исходник отсутствует, ещё не скачан или изменён: " + asset["path"]) from None
            emit("render.asset.verified", attributes=fields, duration_ms=milliseconds_since(started))
            resolved[asset["id"]] = path
            verification.attributes["verified_asset_count"] += 1
    return resolved


def translate(events: list, segments: list, rate, counts=None) -> list:
    translated = []
    if counts is not None:
        counts.update(source_anchor_count=0, translated_source_count=0, dropped_event_count=0)
    for event in events:
        if event["anchor"] == "timeline":
            translated.append(dict(event))
            continue
        before = len(translated)
        for segment, offset in zip(segments, cutlib.timeline_offsets(segments)):
            start = max(event["startMs"], segment["start"] * 1000)
            end = min(event["endMs"], segment["end"] * 1000)
            if start < end:
                delta = (float(offset / rate) - segment["start"]) * 1000
                translated.append({**event, "startMs": round(start + delta), "endMs": round(end + delta)})
        if counts is not None:
            counts["source_anchor_count"] += 1
            key = "translated_source_count" if len(translated) > before else "dropped_event_count"
            counts[key] += 1
    return sorted(translated, key=lambda item: item["startMs"])


def duration_milliseconds(seconds):
    try:
        return round(seconds * 1000)
    except (ValueError, OverflowError, TypeError):
        return None


def media_fields(media):
    return {
        "media_duration_ms": duration_milliseconds(media["duration"]), "duration_source": "container",
        "width": media["width"], "height": media["height"],
        "frame_rate_num": media["rate"].numerator, "frame_rate_den": media["rate"].denominator,
        "audio_rate": media["audio_rate"], "audio_channels": media["audio_channels"],
    }


def timeline(cut, media):
    rate = media["rate"]
    with stage("render.timeline.started", "render.timeline.calculated", "render.timeline.invalid",
               segment_count=len(cut["segments"]), frame_rate_num=rate.numerator, frame_rate_den=rate.denominator,
               media_duration_ms=duration_milliseconds(media["duration"])) as calculation:
        calculation.failed("invalid_segment")
        segments = cutlib.snapped_segments(cut, rate)
        output_seconds = sum(seg["end_f"] - seg["start_f"] for seg in segments) / rate
        requested = sum(Fraction(str(seg["end"])) - Fraction(str(seg["start"])) for seg in cut["segments"])
        requested_ms = round(requested * 1000)
        snapped_ms = round(output_seconds * 1000)
        boundary = media["duration"] + 0.5 / float(rate)
        outside = sum(seg["end"] > boundary for seg in segments)
        calculation.attributes.update(requested_duration_ms=requested_ms, calculated_duration_ms=snapped_ms,
                                      duration_delta_ms=round((output_seconds - requested) * 1000), outside_source_count=outside)
        if details_enabled():
            for index, (requested, snapped) in enumerate(zip(cut["segments"], segments)):
                emit("render.timeline.segment", attributes={
                    "segment_index": index, "start_us": round(Fraction(str(requested["start"])) * 1_000_000),
                    "end_us": round(Fraction(str(requested["end"])) * 1_000_000),
                    "start_frame": snapped["start_f"], "end_frame": snapped["end_f"],
                    "outside_source": snapped["end"] > boundary,
                })
        if outside:
            calculation.failed("segment_outside_source")
            raise ValueError("Склейка выходит за длительность исходника.")
        calculation.attributes.pop("technical_reason", None)
    return segments, output_seconds


def prepare_captions(revision, cut, segments, rate, output_seconds, public, transcript_id):
    with stage(
        "render.captions.started", "render.captions.prepared", "render.captions.failed",
        has_transcript=bool(transcript_id), input_caption_count=len(revision["captions"]),
    ) as preparation:
        captions = translate(revision["captions"], segments, rate, preparation.attributes)
        if not captions and transcript_id:
            words = json.loads((public / "cut-words.json").read_text(encoding="utf-8"))
            look = revision.get("look")
            if look:
                cut = {**cut, "words_per_caption": look["captions"]["words"]}
            mapped = cutlib.build_captions(cut, words, float(output_seconds))
            captions = [{"text": c["text"], "startMs": round(c["start"] * 1000), "endMs": round(c["end"] * 1000)}
                        for c in mapped if c["end"] > c["start"]]
            if look:
                for caption in captions:
                    caption["words"] = caption_words(caption, words)
            preparation.attributes.update(transcript_word_count=len(words), generated_from_transcript=True,
                                          discarded_generated_count=len(mapped) - len(captions))
        preparation.attributes["caption_count"] = len(captions)
        return captions


def caption_words(caption, words):
    """Время каждого слова титра — стиль может подсвечивать произносимое. Знаки без букв остаются у предыдущего слова."""
    result = []
    for word in words:
        if not caption["startMs"] - 1 <= word["start"] * 1000 < caption["endMs"]:
            continue
        if result and not any(char.isalnum() for char in word["word"]):
            result[-1]["text"] += " " + word["word"]
            continue
        result.append({"text": word["word"], "startMs": round(word["start"] * 1000), "endMs": round(word["end"] * 1000)})
    return result if " ".join(word["text"] for word in result) == caption["text"] else []


def copy_for_render(path: Path, asset_id: str, suffixes: set, public: Path) -> str:
    suffix = path.suffix.lower()
    if suffix not in suffixes:
        raise ValueError("Неподдерживаемый формат ассета: " + suffix)
    name = asset_id + suffix
    shutil.copyfile(path, public / name)
    return name


def image_dimensions(path: Path) -> list:
    output = observe(
        "ffprobe-image", subprocess.run,
        [cutlib.FFPROBE, "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height", "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    )
    stream = json.loads(output.stdout)["streams"][0]
    return [stream["width"], stream["height"]]


QUICK_PRESETS = {"vox-big-number", "vox-torn-label"}
FACES = ROOT / "tools" / "bin" / "faces"
FACES_WINDOWS = ROOT / "tools" / "faces.ps1"


def face_finder(vision) -> list[str] | None:
    """Команда поиска лиц. Мак — tools/bin/faces (Apple Vision), собирается сам, если его нет или исходник новее.
    Windows — tools/faces.ps1 (поиск лиц, встроенный в Windows), ставить ничего не нужно."""
    if sys.platform == "win32":
        shell = Path(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
        return [str(shell), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(FACES_WINDOWS)]
    if sys.platform != "darwin":
        vision.failed("vision_platform_unsupported")
        return None
    source = ROOT / "tools" / "faces.swift"
    if not FACES.exists() or FACES.stat().st_mtime < source.stat().st_mtime:
        FACES.parent.mkdir(exist_ok=True)
        try:
            with stage("render.vision.compile.started", "render.vision.compile.completed", "render.vision.compile.failed"):
                observe(
                    "swiftc", subprocess.run, ["swiftc", "-O", str(source), "-o", str(FACES)],
                    check=True, capture_output=True, timeout=600,
                )
        except (OSError, subprocess.SubprocessError) as error:
            vision.failed("vision_compile_failed", error)
            print("Лица не ищем: не собрался tools/bin/faces — вставки «Авто» встанут на прежнее место.", file=sys.stderr)
            return None
    return [str(FACES)]


def find_faces(video: Path, inserts: list, workspace: Path) -> None:
    """Для быстрых вставок «Авто»: лица в трёх кадрах вставки (начало, середина, конец) — editor/src/studio/insert-placement.ts.
    Не нашлось или не вышло — вставка встаёт на прежнее место; сборку это не останавливает."""
    # Готовой графике и рисункам лицо нужно, чтобы человек остался виден рядом с ними.
    wanted = [item for item in inserts if item.get("presetId") in QUICK_PRESETS and item.get("placement", "auto") == "auto"
              or item.get("presetId") == "sketch" or str(item.get("presetId")).startswith("g-")]
    if not wanted:
        emit("render.vision.skipped", attributes={"insert_count": 0, "technical_reason": "vision_not_needed"})
        return
    with stage("render.vision.started", "render.vision.completed", "render.vision.failed",
               insert_count=len(wanted), frame_count=0) as vision:
        started = time.monotonic()
        finder = face_finder(vision)
        vision.attributes["vision_available"] = finder is not None
        if not finder:
            vision_fallback(vision, started)
            return
        analyse_faces(video, wanted, workspace, finder, vision, started)


def vision_fallback(vision, started):
    vision.attributes["render_outcome"] = "fallback"
    emit("render.vision.fallback", attributes=vision.attributes,
         duration_ms=milliseconds_since(started), error=vision.error)


def analyse_faces(video, wanted, workspace, finder, diagnostics, started):
    step = "vision_probe_failed"
    try:
        media = observe("ffprobe-video", cutlib.probe_media, video)
        emit("render.cut.output.probed", attributes=media_fields(media))
        step = "vision_frame_failed"
        folder = workspace / "faces"
        folder.mkdir(exist_ok=True)
        frames = []
        for number, item in enumerate(wanted):
            for share in (0.15, 0.5, 0.85):
                moment = (item["startMs"] + (item["endMs"] - item["startMs"]) * share) / 1000
                frame = folder / f"{number}-{len(frames) % 3}.jpg"
                observe(
                    "ffmpeg-frame", subprocess.run,
                    [cutlib.FFMPEG, "-v", "error", "-ss", f"{moment:.3f}", "-i", str(video),
                     "-frames:v", "1", "-vf", "scale=640:-2", "-y", str(frame)],
                    check=True, timeout=60,
                )
                frames.append(frame)
                diagnostics.attributes["frame_count"] = len(frames)
        step = "vision_detection_failed"
        vision = observe(
            "vision", subprocess.run, [*finder, *map(str, frames)],
            capture_output=True, text=True, check=True, timeout=300,
        )
        found = json.loads(vision.stdout)
        if isinstance(found, list):
            diagnostics.attributes["processed_frame_count"] = len(found)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        diagnostics.failed(step, error)
        vision_fallback(diagnostics, started)
        print("Лица не нашли (" + str(error) + ") — вставки «Авто» встанут на прежнее место.", file=sys.stderr)
        return
    diagnostics.attributes["faces_detected"] = False
    for number, item in enumerate(wanted):
        item["frames"] = found[number * 3:number * 3 + 3]
        boxes = [box for frame in item["frames"] for box in frame]
        item["faces"] = {"boxes": boxes, "frame": [media["width"], media["height"]]}
        if boxes:
            diagnostics.attributes["faces_detected"] = True
    if not diagnostics.attributes["faces_detected"]:
        diagnostics.failed("vision_no_faces")
        vision_fallback(diagnostics, started)


def prepare_inserts(revision, segments, rate, assets, public, cut_video, workspace):
    with stage("render.inserts.started", "render.inserts.prepared", "render.inserts.failed",
               input_insert_count=len(revision["inserts"])) as preparation:
        inserts = []
        copied = {}
        for insert in translate(revision["inserts"], segments, rate, preparation.attributes):
            preparation.attributes["technique_id"] = insert.get("presetId")
            asset_id = insert.get("assetId")
            if asset_id and asset_id not in copied:
                copied[asset_id] = copy_for_render(assets[asset_id], asset_id, IMAGE_SUFFIXES, public)
            rendered = {**insert, **({"file": copied[asset_id]} if asset_id else {})}
            if "parameters" in insert:
                rendered["images"] = {}
                for key in ("image", "image2", "image3"):
                    image_id = insert["parameters"].get(key)
                    if not image_id:
                        continue
                    if image_id not in copied:
                        copied[image_id] = copy_for_render(assets[image_id], image_id, IMAGE_SUFFIXES, public)
                    image = {"src": copied[image_id]}
                    if insert["presetId"] == "vox-t05":
                        image["size"] = image_dimensions(assets[image_id])
                    rendered["images"][key] = image
            for element in insert.get("sketch", {}).get("elements", []):
                image_id = element.get("asset")
                if not image_id:
                    continue
                if image_id not in copied:
                    copied[image_id] = copy_for_render(assets[image_id], image_id, IMAGE_SUFFIXES, public)
                rendered.setdefault("images", {})[image_id] = {"src": copied[image_id]}
            inserts.append(rendered)
        preparation.attributes.pop("technique_id", None)
        find_faces(cut_video, inserts, workspace)
        for item in inserts:
            item.pop("frames", None)
        limited = details_enabled()
        for index, item in enumerate(inserts):
            if item.get("presetId") or (limited and index < 80):
                placement = item.get("placement", "auto")
                if item.get("presetId") in QUICK_PRESETS:
                    strategy = "explicit" if placement != "auto" else "face_hint" if item.get("faces", {}).get("boxes") else "center_fallback"
                else:
                    strategy = "preset_default"
                emit("render.insert.prepared" if item.get("presetId") else "render.insert.detail", attributes={
                    "insert_index": index, "technique_id": item.get("presetId"), "placement": placement,
                    "placement_strategy": strategy, "start_ms": item["startMs"], "end_ms": item["endMs"],
                    "has_asset": bool(item.get("file") or item.get("images")),
                })
        preparation.attributes.update(insert_count=len(inserts), copied_asset_count=len(copied))
        return inserts, copied


def prepare_audio(revision, assets, public, copied):
    with stage("render.audio.started", "render.audio.prepared", "render.audio.failed",
               audio_cue_count=len(revision["audioCues"])):
        cues = []
        for cue in revision["audioCues"]:
            if cue.get("sound"):
                cues.append({"startMs": cue["startMs"], "volume": cue["volume"], "file": (SOUNDS / (cue["sound"] + ".m4a")).as_posix()})
                continue
            asset_id = cue["assetId"]
            if asset_id not in copied:
                copied[asset_id] = copy_for_render(assets[asset_id], asset_id, AUDIO_SUFFIXES, public)
            if assets[asset_id].suffix.lower() not in AUDIO_SUFFIXES:
                raise ValueError("Звуковое событие должно ссылаться на аудиофайл.")
            cues.append({**cue, "file": copied[asset_id]})
        return cues


def loudness(path, *before):
    """Замер громкости: (LUFS, пик в дБ); None — звука нет или он почти не слышен. before — параметры ffmpeg перед входом."""
    result = subprocess.run(
        [cutlib.FFMPEG, "-hide_banner", "-nostats", *before, "-i", str(path), "-map", "0:a:0", "-af", "ebur128=peak=true:framelog=verbose",
         "-f", "null", "-"],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
    )
    summary = result.stderr.rpartition("Summary:")[2]
    level, peak = (re.search(pattern, summary) for pattern in (r"I:\s+(-?[\d.]+) LUFS", r"Peak:\s+(-?[\d.]+) dBFS"))
    if result.returncode or not level or not peak or float(level[1]) <= -60:
        return None
    return float(level[1]), float(peak[1])


def to_level(measured, target):
    """Ровное усиление до target LUFS; пики выше PEAK мягко прижимает ограничитель (на 192 кГц он видит и пики между отсчётами)."""
    level, peak = measured
    gain = target - level
    chain = f"volume={gain:.2f}dB"
    if peak + gain > PEAK:
        chain += f",aresample=192000,alimiter=limit={10 ** (PEAK / 20):.4f}:attack=5:release=60:level=0"
    return chain


def level_audio(path, target, workspace, clean=False):
    """Выравнивает громкость в файле до target LUFS; картинка копируется без пересжатия. Нет звука — файл не меняется."""
    measured = loudness(path)
    if not measured:
        return False
    # Гул ниже 70 Гц у голоса убирается: он съедает громкость и не слышен на телефоне.
    chain = ("highpass=f=70," if clean else "") + to_level(measured, target)
    out = workspace / ("level-" + path.name)
    observe("ffmpeg-audio", subprocess.run,
            [cutlib.FFMPEG, "-v", "error", "-y", "-i", str(path), "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy",
             "-af", chain, "-ar", "48000", *AAC, "-movflags", "+faststart", str(out)],
            check=True, timeout=300)
    out.replace(path)
    return True


# Хранилище студии принимает превью до 50 МБ (studio/apps/web/server/dispatch.mjs). Финала это не касается.
PREVIEW_BYTES = 47_000_000


def fit_preview(path, seconds, workspace, limit=PREVIEW_BYTES):
    """Сжимает слишком тяжёлое превью в два прохода точно под limit. Лёгкое не трогает."""
    if path.stat().st_size <= limit:
        return False
    total = limit * 8 / float(seconds) / 1000  # кбит/с на картинку и звук вместе
    sound = 128 if total > 900 else 64
    # 3% запаса — на заголовки файла и неточность кодировщика.
    video = max(100, int(total * 0.97 - sound))
    out = workspace / ("fit-" + path.name)
    encode = [cutlib.FFMPEG, "-v", "error", "-y", "-i", str(path), "-map", "0:v:0", "-c:v", "libx264", "-preset", "fast", "-b:v", f"{video}k",
              "-maxrate", f"{video * 2}k", "-bufsize", f"{video * 4}k", "-pix_fmt", "yuv420p", "-passlogfile", str(workspace / "fit")]
    observe("ffmpeg-video", subprocess.run, [*encode, "-pass", "1", "-an", "-f", "null", os.devnull], check=True, timeout=1800)
    observe("ffmpeg-video", subprocess.run, [*encode, "-pass", "2", "-map", "0:a:0?", "-ar", "48000", *AAC, "-b:a", f"{sound}k",
                                             "-movflags", "+faststart", str(out)], check=True, timeout=1800)
    out.replace(path)
    return True


def prepare_music(revision, assets, public, output_seconds, has_transcript):
    """Музыка ровной громкости, нужной длины, с затуханием в конце. Под речью её приглушает editor/src/studio."""
    music = (revision.get("mix") or {}).get("music")
    if not music:
        return None
    seconds = float(output_seconds)
    out = public / "music.m4a"
    source = assets[music["assetId"]]
    if source.suffix.lower() not in AUDIO_SUFFIXES:
        raise ValueError("Музыка должна быть аудиофайлом.")
    piece = ["-stream_loop", "-1", "-ss", f"{music['fromMs'] / 1000:.3f}", "-t", f"{seconds:.3f}"]
    measured = loudness(source, *piece)
    observe("ffmpeg-audio", subprocess.run,
            [cutlib.FFMPEG, "-v", "error", "-y", *piece, "-i", str(source), "-map", "0:a:0", "-af",
             (to_level(measured, VOICE_LUFS) + "," if measured else "") + f"afade=t=out:st={max(0.0, seconds - 1.2):.3f}:d=1.2",
             "-ar", "48000", *AAC, str(out)], check=True, timeout=300)
    speech = None
    if has_transcript:
        speech = []
        for word in json.loads((public / "cut-words.json").read_text(encoding="utf-8")):
            start, end = round(word["start"] * 1000), round(word["end"] * 1000)
            if speech and start - speech[-1][1] < 700:
                speech[-1][1] = max(speech[-1][1], end)
            else:
                speech.append([start, end])
    return {"file": out.name, "volume": music["volume"], "speech": speech}


def main_face(revision, cut_video, media, size, seconds, workspace):
    """Центр кадра по ширине, %, и середина главного лица в долях исходного кадра (None — лица нет или оно не нужно)."""
    chosen = revision.get("crop", "auto")
    cropped = media["width"] / media["height"] > size[0] / size[1] * 1.02
    low = media["width"] / media["height"] < size[0] / size[1] / 1.02  # режутся верх и низ
    if revision.get("camera") not in ("auto", "fast") and (chosen != "auto" or not (cropped or low)):
        return (50 if chosen == "auto" else chosen), None  # лицо искать незачем
    face = find_main_face(cut_video, seconds, workspace)
    if chosen != "auto":
        return chosen, face
    return (round(face[0] * 100, 1) if face and cropped else 50), face


def find_main_face(cut_video, seconds, workspace):
    parts = max(1, min(4, round(float(seconds) / 8)))
    spans = [{"startMs": seconds_ms, "endMs": seconds_ms + float(seconds) * 1000 / parts}
             for seconds_ms in (float(seconds) * 1000 * index / parts for index in range(parts))]
    with stage("render.vision.started", "render.vision.completed", "render.vision.failed", insert_count=0, frame_count=0) as vision:
        started = time.monotonic()
        finder = face_finder(vision)
        vision.attributes["vision_available"] = finder is not None
        if not finder:
            vision_fallback(vision, started)
            return None
        analyse_faces(cut_video, spans, workspace, finder, vision, started)
    # В кадре несколько лиц — держим самое крупное.
    largest = [max(frame, key=lambda box: box[2] * box[3]) for span in spans for frame in span.get("frames", []) if frame]
    if not largest:
        return None
    middle = len(largest) // 2
    return sorted(box[0] + box[2] / 2 for box in largest)[middle], sorted(box[1] + box[3] / 2 for box in largest)[middle], sorted(box[3] for box in largest)[middle]


def light_under_captions(cut_video, size, seconds):
    """Светлая ли картинка там, где стоят субтитры: белые буквы на белой рубашке одной тенью не спасти."""
    vertical = size[1] > size[0]
    top, height = (0.6, 0.18) if vertical else (0.78, 0.17)
    frames = 8
    command = [cutlib.FFMPEG, "-v", "error"]
    for index in range(frames):  # быстрые прыжки по файлу вместо чтения целиком
        command += ["-ss", f"{float(seconds) * (index + 0.5) / frames:.3f}", "-t", "0.2", "-i", str(cut_video)]
    chains = [f"[{index}:v:0]trim=end_frame=1,scale={size[0]}:{size[1]}:force_original_aspect_ratio=increase,crop={size[0]}:{size[1]},"
              f"crop=iw*0.74:ih*{height}:iw*0.13:ih*{top},scale=32:8:flags=area,format=gray[g{index}]" for index in range(frames)]
    chains.append("".join(f"[g{index}]" for index in range(frames)) + f"concat=n={frames}:v=1:a=0[out]")
    try:
        pixels = subprocess.run([*command, "-filter_complex", ";".join(chains), "-map", "[out]", "-fps_mode", "passthrough", "-f", "rawvideo", "-"],
                                capture_output=True, check=True, timeout=120).stdout
    except (OSError, subprocess.SubprocessError):
        return False  # затемнение — украшение: без него ролик всё равно собирается
    return bool(pixels) and sum(level > 150 for level in pixels) / len(pixels) > 0.3


def frame_top(source, size, height):
    """Отступ сверху: лицо держим на 42% высоты. Без лица — по центру. То же считает Framed в editor/src/studio/index.tsx."""
    if "y" not in source:
        return (size[1] - height) / 2
    return min(0, max(size[1] - height, size[1] * 0.42 - height * source["y"] / 100))


def camera_props(revision, segments, rate, face, source, size):
    """Живая камера: стыки нарезки в мс монтажа и лицо на кадре ролика."""
    joints, frames = [], 0
    for segment in segments[:-1]:
        frames += segment["end_f"] - segment["start_f"]
        joints.append(round(float(frames / rate) * 1000))
    if face:
        scale = max(size[0] / source["width"], size[1] / source["height"])
        width, height = source["width"] * scale, source["height"] * scale
        left = min(0, max(size[0] - width, size[0] / 2 - width * source["x"] / 100))
        face = {"x": min(1, max(0, (face[0] * width + left) / size[0])), "y": min(1, max(0, (face[1] * height + frame_top(source, size, height)) / size[1])),
                "size": round(face[2] * height / size[1], 3)}
    return {"joints": joints, "face": face}


def reframe_faces(inserts, source, size):
    """Рамки лиц нашли на полном кадре нарезки, а вставка ставится на кадре ролика — переводим."""
    scale = max(size[0] / source["width"], size[1] / source["height"])
    width, height = source["width"] * scale, source["height"] * scale
    left = min(0, max(size[0] - width, size[0] / 2 - width * source["x"] / 100))
    top = frame_top(source, size, height)
    for item in inserts:
        faces = item.get("faces")
        if faces:
            faces["boxes"] = [[(x * width + left) / size[0], (y * height + top) / size[1], w * width / size[0], h * height / size[1]]
                              for x, y, w, h in faces["boxes"]]
            faces["frame"] = list(size)


def output_size(revision, profile):
    chosen = revision.get("format")
    if chosen:
        return (FORMATS if profile == "preview" else FINALS)[chosen]
    width, height = (1280, 720) if profile == "preview" else (1920, 1080)
    return (height, width) if revision["compositionId"] == "studio-vox" else (width, height)


def cut_fit(revision, profile):
    """Больше ролику не нужно: с запасом на наезды. Нарезка в 4K 60 к/с занимала всю память и шла дольше самого рендера."""
    return "x".join(str(round(side * 1.25)) for side in output_size(revision, profile))


def prepare_props(revision, output_seconds, profile, captions, inserts, cues, workspace, editor, public, source=None, music=None, camera=None, shade=False):
    vertical = revision["compositionId"] == "studio-vox"
    fps = 30 if profile == "preview" else 60
    width, height = output_size(revision, profile)
    with stage("render.props.started", "render.props.prepared", "render.props.failed"):
        style_id = revision.get("styleId")
        props = {"file": "cut.mp4", "frames": max(1, round(output_seconds * fps)),
                 "width": width, "height": height,
                 "fps": fps, "theme": style_id or ("vox" if vertical else "demo"), "captions": captions, "inserts": inserts, "audio": cues}
        if style_id:
            props["styleId"] = style_id
        for key, value in (("look", revision.get("look")), ("source", source), ("music", music), ("camera", camera), ("captionShade", shade)):
            if value:
                props[key] = value
        props_path = studio_json(workspace / "props.json", props)
        # Стиль-данные и рисунки берут шрифты из общего набора, звуки — из editor/public/looks/sfx.
        if props.get("look") or any(cue["file"].startswith(SOUNDS.as_posix()) for cue in cues) or any(
                "sketch" in insert or str(insert.get("presetId")).startswith("g-") for insert in inserts):
            for part in ("looks", "fonts", "styles/vox/fonts"):
                shutil.copytree(editor / "public" / part, public / part, dirs_exist_ok=True)
        if any("parameters" in insert and not insert["presetId"].startswith("g-") for insert in inserts) or style_id == "vox":
            for part in ("fonts", "pieces", "textures"):
                path = Path("styles/vox") / part
                if (editor / "public" / path).is_dir():
                    shutil.copytree(editor / "public" / path, public / path, dirs_exist_ok=True)
        elif any(insert.get("presetId") for insert in inserts):
            fonts = Path("styles/vox/fonts")
            (public / fonts).mkdir(parents=True, exist_ok=True)
            for font in ("PlayfairDisplay.ttf", "PlayfairDisplay-Italic.ttf"):
                shutil.copyfile(editor / "public" / fonts / font, public / fonts / font)
        if style_id == "demo":
            font = Path("fonts/Montserrat.ttf")
            (public / font.parent).mkdir(parents=True, exist_ok=True)
            shutil.copyfile(editor / "public" / font, public / font)
        return props, props_path


def render_frames(editor, output, public, props_path, props, profile):
    remotion = editor / "node_modules" / "@remotion" / "cli" / "remotion-cli.js"
    composition, video_codec, audio_codec, concurrency = "studio-render", "h264", "aac", 2
    command = ["node", str(remotion), "render", "src/studio/index.tsx", composition,
               str(output), "--public-dir", str(public), "--props", str(props_path), "--codec", video_codec,
               "--audio-codec", audio_codec, "--concurrency", str(concurrency)]
    browser = os.environ.get("STUDIO_BROWSER_EXECUTABLE")
    if browser:
        command.extend(["--browser-executable", browser])
    with stage(
        "render.remotion.started", "render.remotion.completed", "render.remotion.failed",
        composition_id=composition, profile=profile, width=props["width"], height=props["height"],
        frame_rate_num=props["fps"], frame_rate_den=1, frame_count=props["frames"], concurrency=concurrency,
        video_codec=video_codec, audio_codec=audio_codec, browser_mode="configured_executable" if browser else "remotion_managed",
    ):
        observe("remotion", subprocess.run, command, cwd=editor, check=True)


def validate_output(output, props, output_seconds):
    with stage("render.output.validation_started", "render.output.validated", "render.output.validation_failed",
               expected_duration_ms=round(output_seconds * 1000), duration_tolerance_ms=250) as validation:
        with stage("render.output.probe.started", "render.output.probed", "render.output.probe.failed") as probe:
            try:
                media_out = observe("ffprobe-video", cutlib.probe_media, output)
            except (Exception, SystemExit):
                try:
                    output.stat()
                except FileNotFoundError as error:
                    probe.failed("output_missing", error)
                    validation.failed("output_missing", error)
                except OSError as error:
                    probe.failed("output_unreadable", error)
                    validation.failed("output_unreadable", error)
                else:
                    probe.failed("output_probe_failed")
                    validation.failed("output_probe_failed")
                raise
            probe.attributes.update(media_fields(media_out))
        delta = media_out["duration"] - float(output_seconds)
        validation.attributes.update(media_fields(media_out), expected_width=props["width"], expected_height=props["height"],
                                     expected_fps=props["fps"], duration_delta_ms=duration_milliseconds(delta))
        if math.isfinite(delta):
            validation.attributes["duration_delta_us"] = round(delta * 1_000_000)
        if (media_out["width"], media_out["height"], media_out["rate"]) != (props["width"], props["height"], props["fps"]):
            validation.failed("output_geometry_mismatch")
            raise ValueError("FFprobe вернул неожиданный размер кадра или частоту.")
        if abs(delta) > 0.25:
            validation.failed("output_duration_mismatch")
            raise ValueError("Длительность превью отличается от монтажной карты.")
        try:
            with output.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            size = output.stat().st_size
        except OSError:
            validation.failed("output_unreadable")
            raise
        validation.attributes.update(bytes=size, actual_sha256=digest, render_outcome="verified")
        return {"size": size, "durationMs": round(media_out["duration"] * 1000), "sha256": digest}


def run(revision: dict, media_root: Path, workspace: Path, profile: str) -> dict:
    if revision.get("schemaVersion") != 1 or revision.get("compositionId") not in {"studio-demo", "studio-vox"}:
        raise ValueError("Неподдерживаемая версия движка.")
    emit("render.engine.started", attributes={
        "profile": profile, "composition_id": revision["compositionId"],
        "style_id": revision.get("styleId") or ("look" if revision.get("look") else None) or ("vox" if revision["compositionId"] == "studio-vox" else "demo"),
        "source_count": 1, "additional_asset_count": len(revision["assets"]) - 1,
        "segment_count": len(revision["cut"]["segments"]), "caption_count": len(revision["captions"]),
        "insert_count": len(revision["inserts"]), "has_transcript": bool(revision.get("transcriptAssetId")),
    })
    assets = verified_assets(revision, media_root)
    source = assets[revision["sourceAssetId"]]
    if source.suffix.lower() not in VIDEO_SUFFIXES:
        emit("render.media.probe.failed", attributes={
            "asset_id": revision["sourceAssetId"], "technical_reason": "source_type_invalid",
        })
        raise ValueError("Исходник должен быть видеофайлом.")
    with stage("render.media.probe.started", "render.media.probed", "render.media.probe.failed",
               asset_id=revision["sourceAssetId"]) as analysis:
        media = observe("ffprobe-video", cutlib.probe_media, source)
        analysis.attributes.update(media_fields(media))
    cut = {**revision["cut"], "name": "studio", "source": str(source)}
    transcript_id = revision.get("transcriptAssetId")
    if transcript_id:
        transcript = assets[transcript_id]
        try:
            if transcript.suffix.lower() != ".json" or transcript.stat().st_size > 20_000_000:
                raise ValueError("Нужна расшифровка в формате JSON.")
        except (OSError, ValueError) as error:
            emit("render.captions.failed", attributes={
                "asset_id": transcript_id, "has_transcript": True,
                "technical_reason": "transcript_unreadable" if isinstance(error, OSError) else "transcript_invalid",
            }, error=error)
            raise
        cut["transcript"] = str(transcript)
    segments, output_seconds = timeline(cut, media)
    public = workspace / "public"
    cut_video = public / "cut.mp4"
    with stage("render.cut.started", "render.cut.completed", "render.cut.failed", segment_count=len(segments)):
        public.mkdir()
        cut_path = workspace / "cut.json"
        cut_path.write_text(json.dumps(cut, ensure_ascii=False), encoding="utf-8")
        observe(
            "cut", subprocess.run, [sys.executable, str(ROOT / "tools" / "render_cut.py"), str(cut_path),
                     "--out", str(cut_video), "--fit", cut_fit(revision, profile)],
            cwd=ROOT, check=True, inherit_diagnostics=True,
        )
    captions = prepare_captions(revision, cut, segments, media["rate"], output_seconds, public, transcript_id)
    inserts, copied = prepare_inserts(revision, segments, media["rate"], assets, public, cut_video, workspace)
    cues = prepare_audio(revision, assets, public, copied)
    # Новые ролики (с полем mix) получают ровный звук; прежние версии собираются как раньше.
    mix = revision.get("mix")
    if mix and mix["voice"]:
        level_audio(cut_video, VOICE_LUFS, workspace, clean=True)
    music = prepare_music(revision, assets, public, output_seconds, bool(transcript_id))
    source_frame = camera = None
    if revision.get("format"):
        cut_media = cutlib.probe_media(cut_video)
        size = output_size(revision, profile)
        center, face = main_face(revision, cut_video, cut_media, size, output_seconds, workspace)
        source_frame = {"width": cut_media["width"], "height": cut_media["height"], "x": center}
        if face and cut_media["width"] / cut_media["height"] < size[0] / size[1] / 1.02:
            source_frame["y"] = round(face[1] * 100, 1)
        reframe_faces(inserts, source_frame, size)
        if revision.get("camera") in ("auto", "fast"):
            camera = camera_props(revision, segments, media["rate"], face, source_frame, size)
            if revision["camera"] == "fast":  # быстрый монтаж меняет план по словам и стыкам
                words = json.loads((public / "cut-words.json").read_text(encoding="utf-8")) if transcript_id else []
                camera["beats"] = [round(word["start"] * 1000) for word in words]
    shade = bool(revision.get("look") and captions) and light_under_captions(cut_video, output_size(revision, profile), output_seconds)
    editor = ROOT / "editor"
    props, props_path = prepare_props(revision, output_seconds, profile, captions, inserts, cues, workspace, editor, public,
                                      source_frame, music, camera, shade)
    font = (revision.get("look") or {}).get("fontFile")
    if font:  # фирменный шрифт клиента: проверен вместе с остальными файлами версии
        asset = next(item for item in revision["assets"] if item["path"] == font)
        props["fontFile"] = copy_for_render(assets[asset["id"]], asset["id"], FONT_SUFFIXES, public)
        studio_json(props_path, props)
    output = workspace / "result.mp4"
    render_frames(editor, output, public, props_path, props, profile)
    if mix:
        level_audio(output, FINAL_LUFS, workspace)
    if profile == "preview":
        fit_preview(output, output_seconds, workspace)
    return validate_output(output, props, output_seconds)


def studio_json(path: Path, value: dict) -> Path:
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("revision", type=Path)
    parser.add_argument("media", type=Path)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("profile", choices=["preview", "final"])
    args = parser.parse_args()
    try:
        with stage("render.revision.started", "render.revision.loaded", "render.revision.failed", profile=args.profile):
            value = json.loads(args.revision.read_text(encoding="utf-8"))
        result = run(value, args.media, args.workspace, args.profile)
        with stage("render.result.write.started", "render.result.written", "render.result.write.failed", profile=args.profile):
            studio_json(args.workspace / "result.json", result)
    except ValueError as error:
        sys.exit(str(error))
