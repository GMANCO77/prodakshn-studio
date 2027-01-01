"""Общие функции для cut.json: чтение, привязка к кадрам, перенос слов на таймлайн нарезки, субтитры.

Формат cut.json (пути — от корня проекта, время — секунды исходника):
{
  "name": "1.4",
  "source": "Клиенты/<клиент>/Исходники/клип.mp4",
  "transcript": "Клиенты/<клиент>/Экспорт/<ролик>/transcript.json",   // необязательно: слова для субтитров
  "words_per_caption": 3,                            // необязательно, по умолчанию 3
  "replacements": {"моем": "моём"},                  // необязательно: исправления слов в субтитрах (к ним сами
                                                     //   добавляются варианты из Клиенты/<клиент>/словарь.md)
  "segments": [                                      // что оставить, по порядку
    {"start": 6.0, "end": 12.3, "note": "любой комментарий"},
    {"start": 12.66, "end": 25.92}
  ],
  "captions": [{"text": "...", "start": 0.26, "end": 0.92}]   // необязательно: готовые субтитры
}                                                    // на таймлайне нарезки (заменяют автоматические)
"""

import json
import math
import re
import shutil
import subprocess
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"


def project_path(value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else ROOT / path


def load_cut(path: Path) -> dict:
    cut = json.loads(path.read_text(encoding="utf-8"))
    if not cut.get("segments"):
        raise SystemExit("В cut.json нет segments")
    cut.setdefault("name", path.parent.name)
    # Словарь клиента (Клиенты/<клиент>/словарь.md): его варианты исправляются в субтитрах; свои replacements главнее.
    import sys
    if str(Path(__file__).parent) not in sys.path:
        sys.path.insert(0, str(Path(__file__).parent))
    import glossary  # noqa: E402  (tools/glossary.py)
    fixes = glossary.load(glossary.find_client(path))["fixes"]
    if fixes:
        cut["replacements"] = {**fixes, **cut.get("replacements", {})}
        cut["_glossary_fixes"] = len(fixes)
    return cut


def probe_media(path: Path) -> dict:
    out = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries",
         "stream=codec_type,width,height,r_frame_rate,sample_rate,channels:format=duration",
         "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    )
    info = json.loads(out.stdout)
    video = next((s for s in info["streams"] if s["codec_type"] == "video"), None)
    audio = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    if video is None:
        raise SystemExit(f"В файле нет видео: {path}")
    rate = Fraction(video["r_frame_rate"])
    return {
        "duration": float(info["format"]["duration"]),
        "width": int(video["width"]),
        "height": int(video["height"]),
        "rate": rate,  # кадров в секунду, дробью (например 30000/1001)
        "audio_rate": int(audio["sample_rate"]) if audio else None,
        "audio_channels": int(audio["channels"]) if audio else 0,
    }


def snapped_segments(cut: dict, rate: Fraction) -> list[dict]:
    """Границы отрезков по кадрам исходника: видео и звук режутся в одних точках, без сдвига."""
    result = []
    for seg in cut["segments"]:
        start_f = round(Fraction(str(seg["start"])) * rate)
        end_f = round(Fraction(str(seg["end"])) * rate)
        if end_f <= start_f:
            raise SystemExit(f"Пустой или перевёрнутый отрезок: {seg}")
        result.append({
            "start_f": start_f,
            "end_f": end_f,
            "start": float(start_f / rate),
            "end": float(end_f / rate),
            "note": seg.get("note", ""),
            "mute": bool(seg.get("mute")),  # экран графики: голоса и субтитров нет
        })
    return result


def timeline_offsets(segments: list[dict]) -> list[int]:
    offsets, total = [], 0
    for seg in segments:
        offsets.append(total)
        total += seg["end_f"] - seg["start_f"]
    return offsets


def load_words(cut: dict) -> list[dict]:
    if not cut.get("transcript"):
        return []
    data = json.loads(project_path(cut["transcript"]).read_text(encoding="utf-8"))
    return data["words"] if isinstance(data, dict) else data


def fix_word(word: str, replacements: dict) -> str:
    match = re.match(r"^([«\"(]*)(.*?)([.,!?…:;»\")]*)$", word)
    if not match:
        return word
    lead, core, tail = match.groups()
    for wrong, right in replacements.items():
        if core.lower() == wrong.lower():
            core = right.upper() if core.isupper() and len(core) > 1 else (
                right[:1].upper() + right[1:] if core[:1].isupper() else right
            )
            break
    return lead + core + tail


def words_on_timeline(cut: dict, segments: list[dict], rate: Fraction) -> list[dict]:
    """Слова исходника, попавшие в нарезку, со временем на таймлайне нарезки."""
    replacements = cut.get("replacements", {})
    offsets = timeline_offsets(segments)
    result = []
    words = load_words(cut)
    for index, w in enumerate(words):
        mid = (w["start"] + w["end"]) / 2
        for seg, offset in zip(segments, offsets):
            if not seg["mute"] and seg["start"] <= mid < seg["end"]:
                base = float(offset / rate) - seg["start"]
                result.append({
                    "word": fix_word(w["word"], replacements),
                    "start": round(max(seg["start"], w["start"]) + base, 3),
                    "end": round(min(seg["end"], w["end"]) + base, 3),
                })
                # Пауза после слова в речи: в нарезке её может уже не быть, а субтитр делится по ней.
                pause = words[index + 1]["start"] - w["end"] if index + 1 < len(words) else 0
                if pause >= 0.12:
                    result[-1]["pause"] = round(pause, 3)
                break
    return result


# Слова, которыми строка субтитра не кончается: они относятся к следующему слову.
LEADING = set("""a an the about after before because when what how one two three four five in on at of to for from with by as into about and or but so if that than my your his her our their this these
some every very is are was were be it's i'm we're you're they're he's she's let's i you he she we they will would can could should must have has
don't not no в во на с со к ко о об от до из у за по под над при для без через про и а но или что чтобы как если когда то не ни же бы
один одна два две три четыре пять шесть семь восемь девять десять сто почему мой моя моё мои твой ваш ваша ваше ваши наш наша наше наши его её их этот эта это эти тот та те весь вся все всё очень самый самая самое
я ты он она мы вы они который которая которое которые""".split())


def split_line(words: list[dict], per: int) -> list[list[dict]]:
    """Делит кусок речи на строки до per слов: по паузам, запятым и смыслу, без оборванных концов вроде «LIFE SO YOU»."""
    def cost(start: int, end: int) -> float:
        size, last, rest = end - start, words[end - 1], end < len(words)
        value = (per - size) * 0.6 + (1.6 if size == 1 and len(words) > 1 else 0)
        # Пауза внутри строки хуже короткой строки.
        value += sum(min(4.0, w.get("pause", 0) * 14) for w in words[start:end - 1])
        value += sum(2.5 for w in words[start:end - 1] if re.search(r"[,;:—]$", w["word"]))
        if rest and re.sub(r"[^\w']", "", last["word"].lower().replace("’", "'")) in LEADING or rest and re.fullmatch(r"\W*\d+", last["word"]):
            value += 4.5
        return value

    best: list[tuple[float, int]] = [(0.0, 0)]
    for end in range(1, len(words) + 1):
        best.append(min((best[start][0] + cost(start, end), start) for start in range(max(0, end - per), end)))
    lines, end = [], len(words)
    while end:
        start = best[end][1]
        lines.append(words[start:end])
        end = start
    return lines[::-1]


def build_captions(cut: dict, words: list[dict], total: float) -> list[dict]:
    if cut.get("captions"):
        return cut["captions"]
    per = int(cut.get("words_per_caption", 3))
    # Отдельные знаки («—») не считаются словами: приклеиваются к предыдущему слову.
    merged: list[dict] = []
    for w in words:
        if merged and not re.search(r"\w", w["word"]):
            merged[-1] = {**merged[-1], "word": f"{merged[-1]['word']} {w['word']}", "end": w["end"], "pause": w.get("pause", 0)}
        else:
            merged.append(dict(w))
    words = merged
    groups, current = [], []
    for w in words:
        if current and max(w["start"] - current[-1]["end"], current[-1].get("pause", 0)) > 0.6:
            groups.append(current)
            current = []
        current.append(w)
        if re.search(r"[.!?…]$", w["word"]):
            groups.append(current)
            current = []
    if current:
        groups.append(current)
    groups = [line for group in groups for line in split_line(group, per)]
    captions = []
    for i, group in enumerate(groups):
        next_start = groups[i + 1][0]["start"] if i + 1 < len(groups) else total
        captions.append({
            "text": " ".join(w["word"] for w in group),
            "start": group[0]["start"],
            "end": round(min(group[-1]["end"] + 0.3, next_start), 3),
        })
    return captions


def srt_time(seconds: float) -> str:
    ms = int(round(max(0.0, seconds) * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def to_srt(captions: list[dict]) -> str:
    blocks = []
    for i, c in enumerate(captions, 1):
        blocks.append(f"{i}\n{srt_time(c['start'])} --> {srt_time(c['end'])}\n{c['text']}\n")
    return "\n".join(blocks)


def timecode(frames: int, rate: Fraction) -> str:
    base = math.ceil(rate)  # 29.97 → 30 (non-drop)
    f = frames % base
    total_s = frames // base
    return f"{total_s // 3600:02d}:{total_s // 60 % 60:02d}:{total_s % 60:02d}:{f:02d}"
