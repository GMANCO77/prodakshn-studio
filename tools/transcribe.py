"""Транскрипция с таймкодами каждого слова.

Запуск из корня проекта:
    tools/venv/bin/python tools/transcribe.py <файл> [--out result.json] [--language ru] [--glossary <словарь.md>|none]

Принимает видео и аудио. Результат: JSON со словами и временем в секундах.
Файл из Клиенты/<клиент>/ — слова из таблицы «Как писать» его словаря (словарь.md) идут подсказкой модели (hotwords):
имена и термины она путает реже. --glossary — другой словарь, none — без подсказки.
"""

import argparse
import json
import os
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.environ.setdefault("HF_HOME", str(ROOT / "tools" / "hf-cache"))

import av  # noqa: E402
from faster_whisper import WhisperModel, decode_audio, download_model  # noqa: E402

import glossary  # noqa: E402  (tools/glossary.py)
import speech_edges  # noqa: E402  (tools/speech_edges.py)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("input", nargs="?")
    parser.add_argument("--prepare", action="store_true", help="только скачать модель, если её ещё нет")
    parser.add_argument("--names", help="имена и названия через запятую: модель напишет их правильно")
    parser.add_argument("--out")
    parser.add_argument("--language", default="ru", help="код языка (ru, en…) или auto — определить самому")
    parser.add_argument("--model", default="large-v3-turbo")
    parser.add_argument("--vad", action="store_true", help="пропускать тишину и музыку без речи (так запускает сборщик Studio)")
    parser.add_argument("--glossary", help="словарь.md (по умолчанию — словарь клиента, в чьей папке файл) или none")
    args = parser.parse_args()
    if args.prepare:
        try:
            download_model(args.model, local_files_only=True)
        except Exception:  # нет ни одного файла или скачан не весь набор
            download_model(args.model)
        print("Модель расшифровки на месте.")
        return
    if not args.input:
        parser.error("укажи видео или аудио")

    if args.glossary == "none":
        hot = None
    elif args.glossary:
        hot = glossary.hotwords(Path(args.glossary).resolve().parent)
    else:
        hot = glossary.hotwords(glossary.find_client(args.input))
    if args.names:
        # Целой фразой, а не списком: после голого списка модель перестаёт ставить точки между предложениями.
        hot = f"В речи встречаются: {', '.join(filter(None, [args.names, hot]))}."
    elif hot:
        print(f"Подсказка из словаря клиента: {len(hot.split())} слов")

    started = time.time()
    with av.open(args.input) as media:
        silent = not media.streams.audio
        length = (media.duration or 0) / av.time_base
    if silent:
        save(args, {"language": None, "duration": round(length, 3), "text": "", "words": []}, started)
        return
    # Половина ядер: на 12 ядрах втрое быстрее обычных четырёх потоков, на Маке с 8 ядрами — те же четыре.
    threads = max(4, (os.cpu_count() or 8) // 2)
    model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=threads)
    segments, info = model.transcribe(
        args.input,
        language=None if args.language == "auto" else args.language,
        word_timestamps=True,
        # Выключено, чтобы повторные дубли не пропадали из расшифровки.
        condition_on_previous_text=False,
        hotwords=hot,
        vad_filter=args.vad,
    )

    words = []
    text_parts = []
    for segment in segments:
        text_parts.append(segment.text.strip())
        for word in segment.words or []:
            # «какой-то» модель отдаёт двумя кусками, второй без пробела впереди: в субтитрах это одно слово.
            if words and word.word.startswith("-") and len(word.word) > 1:
                last = words[-1]
                last["word"] += word.word.strip()
                last["end"] = round(word.end, 3)
                last["probability"] = min(last["probability"], round(word.probability, 3))
                continue
            words.append(
                {
                    "word": word.word.strip(),
                    "start": round(word.start, 3),
                    "end": round(word.end, 3),
                    "probability": round(word.probability, 3),
                }
            )

    words = speech_edges.tighten(words, speech_edges.quiet_spans(decode_audio(args.input), 16000))

    result = {
        "language": info.language,
        "duration": round(info.duration, 3),
        "text": " ".join(text_parts),
        "words": words,
    }
    save(args, result, started)


def save(args, result: dict, started: float) -> None:
    out = Path(args.out) if args.out else Path(args.input).with_suffix(".words.json")
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(result["text"])
    print(f"Слов: {len(result['words'])}. Готово за {time.time() - started:.1f} с. Файл: {out}")


if __name__ == "__main__":
    main()
