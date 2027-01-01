"""Проверка и сведение звуковой карты ролика (sfx.json) ДО рендера видео + отчёт «звуки.md».

Звуковая карта — `editor/src/clients/<клиент>/videos/<ролик>/sfx.json`; её же читает композиция
(`cuesFromSheet` в `editor/src/shared/SoundCues.tsx`). Формат — ниже. Правила — `База/знания/звук.md`.

Запуск из корня проекта:
    tools/venv/bin/python tools/sfx_check.py <sfx.json> [--apply] [--mix] [--mux <видео>]
  --apply  выставить громкость каждого звука под его уровень (тише голоса на 11 / 9 / 7 дБ — «тихо» / «норма» /
           «акцент»); если нужно громче файла — сделать громкую копию рядом (`имя+6dB.wav`); заполнить пустые
           точки выравнивания замером. Пишет обратно в sfx.json.
  --mix    собрать звук ролика без видео: голос + эффекты → <export>/звук-черновик.m4a (послушать до рендера)
  --mux    заменить звук в готовом видео на этот микс → <видео>-звук.mp4 (для чужого монтажа без Remotion)

Что проверяет: громкость каждого эффекта против голоса рядом (норма 6–12 дБ тише), эффект вровень с речью дольше
0,3 с (мешает словам), два звука ближе 0,5 с, один и тот же звук подряд или 3+ раз, густота (больше 3 звуков за 3 с),
проблемы куска файла (тишина в конце, обрыв без фейда, клиппинг, несколько дублей), звук за пределами ролика,
точка выравнивания в карте против замера. Пишет <export>/звуки.md: таблица звуков (момент, что, файл, откуда,
лицензия, громкость), пропущенные моменты с причинами, строки указания авторов (CC BY), замечания.

Формат sfx.json (время — секунды ролика; пути — от корня проекта, file — внутри editor/public/<dir>/):
{
  "name": "hitchcock-v2",
  "export": "docs/demo.md",       // куда писать звуки.md и звук-черновик.m4a
  "voice": "editor/public/test/hitchcock/video.mp4",    // звук под эффектами: голос (+ фон исходника)
  "voice_offset": 0,                                    // где в нём начинается ролик, с
  "duration": 23.75,
  "dir": "test/hitchcock/sfx-v2",                       // папка звуков внутри editor/public (без Remotion — от корня)
  "cues": [
    {"name": "Затвор: портрет", "moment": 0.84,         // момент события на экране
     "file": "shutter-click.wav", "align": 0.0,         // где в файле (после trim) событие: атака или пик вжуха
     "volume": 0.9, "level": "норма",                   // тихо | норма | акцент | число дБ тише голоса
     "kind": "затвор",                                  // категория (вжух/нарастание ставятся пиком)
     "origin": "Стили/vox/Ассеты/sfx/Shutter Click.wav",// откуда копия (для лицензии и отчёта)
     "trim": 0, "maxSeconds": 0.6, "fadeOutSeconds": 0.15,   // необязательно: кусок файла
     "layer": false, "series": false, "off": false}     // layer — нарочно вместе с предыдущим; series — в куске
  ],                                                    //   нарочно несколько дублей; off — выключен
  "skipped": [{"moment": 14.2, "what": "наезд на лицо", "why": "закрыт голосом, звук отвлечёт"}]
}
"""
import argparse
import json
import math
import re
import subprocess
from pathlib import Path

import numpy as np

from sfxlib import (FFMPEG, LEVELS, RATE, ROOT, WIN50, channels, decode, describe, frame_db, load_json, plural,
                    project_path, rel, sliding_db)

PUBLIC = ROOT / "editor" / "public"
PEAK_KINDS = {"вжух", "нарастание", "свист", "whoosh", "riser", "swish"}
STEP = WIN50 / RATE   # 50 мс


def cue_audio(path: Path, cue: dict) -> np.ndarray:
    x = decode(path, start=cue.get("trim") or 0.0, duration=cue.get("maxSeconds"))
    fade = cue.get("fadeOutSeconds") or 0
    if fade and cue.get("maxSeconds"):
        k = min(len(x), int(fade * RATE))
        x[-k:] *= np.linspace(1, 0, k)
    return x * float(cue.get("volume", 1.0))


def target_db(cue: dict) -> float:
    lv = cue.get("level", "норма")
    return float(lv) if isinstance(lv, (int, float)) else LEVELS.get(lv, LEVELS["норма"])


def library_info(origin: str | None) -> dict:
    """Лицензия и источник из каталога библиотеки, откуда взят звук (каталог.json рядом с папкой sfx/)."""
    if not origin or "/sfx/" not in origin:
        return {}
    root_part, inner = origin.split("/sfx/", 1)
    cat = project_path(root_part) / "каталог.json"
    if not cat.exists():
        return {}
    for s in load_json(cat).get("sfx", []):
        if s["file"] == "sfx/" + inner.split(" (")[0]:
            return {k: s[k] for k in ("license", "source", "author") if s.get(k)}
    return {}


def decode_stereo(path: Path, start: float, duration: float) -> np.ndarray:
    """Звук как есть, два канала (моно — одинаково в оба, как играет Remotion)."""
    ch = channels(path)
    cmd = [FFMPEG, "-v", "error", "-ss", f"{start:.4f}", "-i", str(path), "-t", f"{duration:.4f}", "-vn",
           "-ac", "1" if ch == 1 else "2", "-ar", str(RATE), "-f", "f32le", "-"]
    x = np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, np.float32)
    return np.stack([x, x], axis=1) if ch == 1 else x.reshape(-1, 2)


def make_louder(path: Path, gain_db: float) -> Path:
    db = math.ceil(gain_db)
    out = path.with_name(f"{path.stem}+{db}dB.wav")
    subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(path), "-af", f"volume={db}dB", "-ar", str(RATE), str(out)],
                   check=True)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("sheet")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--mix", action="store_true")
    ap.add_argument("--mux")
    args = ap.parse_args()

    sheet_path = project_path(args.sheet)
    sheet = load_json(sheet_path)
    duration = float(sheet["duration"])
    export = project_path(sheet.get("export") or sheet_path.parent)
    export.mkdir(parents=True, exist_ok=True)
    # Звуки — в editor/public/<dir> (для Remotion); для чужого монтажа без Remotion можно папку от корня проекта.
    sfx_dir = PUBLIC / sheet["dir"] if (PUBLIC / sheet["dir"]).exists() else project_path(sheet["dir"])

    voice = None
    if sheet.get("voice") and project_path(sheet["voice"]).exists():
        voice = decode(project_path(sheet["voice"]), start=float(sheet.get("voice_offset") or 0), duration=duration)
        voice = np.pad(voice, (0, max(0, int(duration * RATE) - len(voice))))
        vdb = frame_db(voice, WIN50)
        speech = vdb[vdb > -45]
        voice_ref = float(np.percentile(speech, 90)) if speech.size else None
    else:
        vdb, voice_ref = None, None
        print("Голоса нет (voice не указан или не найден) — громкость против голоса не проверяю.")

    cues = [c for c in sheet["cues"] if not c.get("off")]
    effects = [c for c in cues if c.get("kind") != "музыка"]
    rows, notes, placed = [], [], []
    changed = False
    for idx, cue in enumerate(effects, 1):
        path = sfx_dir / cue["file"]
        if not path.exists():
            notes.append(f"«{cue['name']}»: нет файла `{rel(path)}`")
            rows.append((cue, None, "НЕТ ФАЙЛА"))
            continue
        info = describe(path, trim=cue.get("trim") or 0.0, max_seconds=cue.get("maxSeconds"))
        kind = cue.get("kind") or info["type"]
        measured_align = info["loudest"] if kind in PEAK_KINDS else info["onset"]
        if "align" not in cue:
            notes.append(f"«{cue['name']}»: точки выравнивания нет — по замеру {measured_align:.3f} с ({'пик' if kind in PEAK_KINDS else 'атака'})")
            if args.apply:
                cue["align"] = round(measured_align, 3)
                changed = True
        elif abs(cue["align"] - measured_align) > 0.04:
            notes.append(f"«{cue['name']}»: точка выравнивания {cue['align']} с, по замеру {measured_align:.3f} с "
                         f"({'пик' if kind in PEAK_KINDS else 'атака'}) — звук сдвинут на {cue['align'] - measured_align:+.2f} с; "
                         "если не нарочно — поправить")
        align = cue.get("align", measured_align)
        start = cue["moment"] - align
        base = cue_audio(path, {**cue, "volume": 1.0})
        # Куски файла: проблемы, которые слышны в ролике.
        for p in info["problems"]:
            if p.startswith("тишина в начале"):
                continue
            if p.startswith("обрывается") and cue.get("fadeOutSeconds"):
                continue
            if p.startswith("тишина в конце") and cue.get("maxSeconds"):
                continue
            if "дубл" in p:
                if cue.get("series"):
                    continue
                p += " — если серия не нарочно (тогда \"series\": true)"
            notes.append(f"«{cue['name']}»: {p}")
        if start < 0:
            notes.append(f"«{cue['name']}»: начинается до начала ролика ({start:.2f} с)")
        if cue["moment"] > duration:
            notes.append(f"«{cue['name']}»: момент {cue['moment']} с — после конца ролика ({duration} с)")
        # Голос рядом — как в sfx_level.py: ±1 с вокруг слышимой части эффекта.
        ref = None
        base_db = frame_db(base, WIN50)
        if vdb is not None:
            heard = np.nonzero(base_db > base_db.max() - 30)[0]
            lo = max(0, int((start + heard[0] * STEP - 1.0) / STEP))
            hi = min(len(vdb), int((start + (heard[-1] + 1) * STEP + 1.0) / STEP))
            near = vdb[lo:hi][vdb[lo:hi] > -45]
            ref = float(np.percentile(near, 90)) if near.size >= 4 else voice_ref
        takes = info.get("takes", []) if cue.get("series") else []
        placed.append({"start": start, "base": base, "cue": cue, "path": path, "vol": float(cue.get("volume", 1.0)),
                       "ref": ref, "takes": takes})

    # Дорожка всех эффектов: одновременные звуки складываются — громкость меряется по тому, что слышно в ролике.
    n_total = int((duration + 5) * RATE)

    def build_track() -> np.ndarray:
        track = np.zeros(n_total, np.float32)
        for p in placed:
            i = int(round(p["start"] * RATE))
            lo, hi = max(0, i), min(n_total, i + len(p["base"]))
            if hi > lo:
                track[lo:hi] += p["base"][lo - i:hi - i] * p["vol"]
        return track

    def measure(p: dict, track: np.ndarray) -> tuple[float, float]:
        """Громкость самого звука и того, что слышно вместе с соседями. Серия дублей — по среднему дублю."""
        i0 = max(0, int(round(p["start"] * RATE)))
        x = p["base"] * p["vol"]
        seg = track[i0:i0 + len(x)]
        if len(p["takes"]) > 1:
            bounds = [int(t * RATE) for t in p["takes"]] + [len(x)]
            alone_t = [float(sliding_db(x[a:b]).max()) for a, b in zip(bounds, bounds[1:]) if b - a > 480]
            heard_t = [float(sliding_db(seg[a:b]).max()) for a, b in zip(bounds, bounds[1:]) if b - a > 480 and b <= len(seg)]
            if alone_t and heard_t:
                return float(np.median(alone_t)), float(np.median(heard_t))
        alone = float(sliding_db(x).max())
        return alone, (float(sliding_db(seg).max()) if seg.size else alone)

    if args.apply and vdb is not None:
        # Сведение в несколько проходов: каждый звук — к своему уровню, с учётом звуков, которые звучат одновременно.
        for _ in range(6):
            track = build_track()
            moved = False
            for p in placed:
                if p["ref"] is None:
                    continue
                alone, level = measure(p, track)
                err = (p["ref"] - level) - target_db(p["cue"])
                if abs(err) > 0.7:
                    p["vol"] *= 10 ** (err * (1.0 if level - alone < 0.5 else 0.6) / 20)
                    moved = True
            if not moved:
                break
        for p in placed:
            cue = p["cue"]
            if abs(p["vol"] - float(cue.get("volume", 1.0))) < 0.01:
                continue
            vol = p["vol"]
            if vol > 1.0:
                stem = p["path"].stem
                m = re.match(r"(.*)\+(\d+)dB$", stem)
                source, have = p["path"], 0.0
                if m and (p["path"].with_name(m.group(1) + p["path"].suffix)).exists():
                    source, have = p["path"].with_name(m.group(1) + p["path"].suffix), float(m.group(2))
                louder = make_louder(source, have + 20 * math.log10(vol))
                boost = float(louder.stem.rsplit("+", 1)[1][:-2])
                cue["file"] = louder.name
                cue["volume"] = round(vol * 10 ** ((have - boost) / 20), 2)
                notes.append(f"«{cue['name']}»: громкая копия `{louder.name}`")
            else:
                cue["volume"] = round(vol, 2)
            changed = True

    track = build_track()
    for p in placed:
        cue, start, ref = p["cue"], p["start"], p["ref"]
        x = p["base"] * p["vol"]
        fx_db = frame_db(x, WIN50)
        alone, level = measure(p, track)
        if level - alone > 1.0:
            others = [q["cue"]["name"] for q in placed if q is not p and q["start"] < start + len(x) / RATE
                      and start < q["start"] + len(q["base"]) / RATE]
            notes.append(f"«{cue['name']}» звучит одновременно с {', '.join('«' + o + '»' for o in others)} — вместе громче на "
                         f"{level - alone:.0f} дБ")
        verdict, under = "—", None
        if vdb is not None:
            if ref is None:
                verdict = "голоса нет"
            else:
                under = ref - level
                want = target_db(cue)
                verdict = ("норма" if 6 <= under <= 12 else
                           f"ТИХО — поднять на {under - want:.0f} дБ" if under > 12 else
                           f"ГРОМКО — убавить на {want - under:.0f} дБ")
                # Вровень с речью: где звучит речь, эффект не тише голоса на 6 дБ дольше 0,3 с.
                s0 = int(start / STEP)
                clash = 0
                for k, e in enumerate(fx_db):
                    j = s0 + k
                    if 0 <= j < len(vdb) and vdb[j] > ref - 12 and e > vdb[j] - 6:
                        clash += 1
                if clash * STEP >= 0.3:
                    notes.append(f"«{cue['name']}»: {clash * STEP:.1f} с звучит вровень с речью — мешает словам "
                                 "(убавить, укоротить или сдвинуть в паузу)")
        rows.append((cue, under, verdict))

    # Между звуками.
    ordered = sorted((c for c in effects), key=lambda c: c["moment"])
    for prev, cur in zip(ordered, ordered[1:]):
        if cur["moment"] - prev["moment"] < 0.5 and not cur.get("layer"):
            notes.append(f"«{prev['name']}» и «{cur['name']}» ближе 0,5 с ({cur['moment'] - prev['moment']:.2f} с) — "
                         "оставить более важный (или пометить layer, если это один звук из двух слоёв)")
        same = lambda c: (c.get("origin") or c["file"], c.get("trim") or 0)  # noqa: E731
        if same(prev) == same(cur):
            notes.append(f"«{prev['name']}» и «{cur['name']}»: один и тот же звук подряд — взять другой файл или вариант")
    uses: dict = {}
    for c in effects:
        uses.setdefault((c.get("origin") or c["file"], c.get("trim") or 0), []).append(c["name"])
    for key, names in uses.items():
        if len(names) >= 3:
            notes.append(f"`{Path(key[0]).name}` звучит {len(names)} раза ({', '.join(names)}) — разнообразить")
    for i in range(len(ordered)):
        window = [c for c in ordered[i:] if c["moment"] - ordered[i]["moment"] < 3.0]
        if len(window) > 3:
            notes.append(f"густо: {plural(len(window), 'звук', 'звука', 'звуков')} за 3 с начиная с {ordered[i]['moment']:.2f} с "
                         "— оставить главные (если вставка не держится на них)")
            break

    if changed:
        sheet_path.write_text(json.dumps(sheet, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Отчёт.
    per_min = len(effects) / duration * 60 if duration else 0
    bad = sum(1 for _, _, v in rows if v not in ("норма", "—", "голоса нет"))
    lines = [f"# Звуки: {sheet.get('name', sheet_path.parent.name)}", "",
             f"Карта: `{rel(sheet_path)}`. Проверено `tools/sfx_check.py`. Эффектов {len(effects)} "
             f"({per_min:.0f} в минуту), вне нормы громкости: {bad}.", "",
             "| № | Момент | Что на экране | Звук | Откуда | Лицензия | Тише голоса | Вывод |",
             "|---|---|---|---|---|---|---|---|"]
    credits = []
    for k, (cue, under, verdict) in enumerate(sorted(rows, key=lambda r: r[0]["moment"]), 1):
        lib = library_info(cue.get("origin"))
        origin = cue.get("origin") or "—"
        lic = cue.get("license") or lib.get("license") or ("пак Kenyset" if "Kenyset" in origin else "своя библиотека")
        if lic.startswith("CC BY"):
            credits.append(f"«{Path(origin).stem}» — {cue.get('author') or lib.get('author', '?')}, {lic} "
                           f"({cue.get('source') or lib.get('source', '')})")
        u = f"{under:.1f} дБ" if under is not None else "—"
        lines.append(f"| {k} | {cue['moment']:.2f} | {cue['name']} | `{cue['file']}` | `{origin}` | {lic} | {u} | {verdict} |")
    skipped = sheet.get("skipped", [])
    lines += ["", f"## Пропущенные моменты ({len(skipped)})", ""]
    if skipped:
        lines += ["| Момент | Что | Почему без звука |", "|---|---|---|"]
        lines += [f"| {s['moment']:.2f} | {s['what']} | {s['why']} |" for s in sorted(skipped, key=lambda s: s["moment"])]
    else:
        lines.append("Не записаны. Каждый момент, который мог бы звучать, но остался тихим, — строкой в `skipped` с причиной.")
    if credits:
        lines += ["", "## Указание авторов (в описание ролика)", ""] + [f"- {c}" for c in sorted(set(credits))]
    lines += ["", f"## Замечания ({len(notes)})", ""] + ([f"- {n}" for n in notes] or ["- нет"])
    report = export / "звуки.md"
    report.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[4:]))
    print(f"\n{rel(report)}" + (f"\nКарта обновлена: {rel(sheet_path)}" if changed else ""))

    if args.mix or args.mux:
        # Микс в стерео: голос как есть (Л/П), эффекты — поровну в оба канала. Замеры выше — в «моно-шкале» ffmpeg
        # (0,707·(Л+П)), поэтому на канал эффект = дорожка / √2.
        n = int(duration * RATE)
        mix = np.zeros((n, 2), np.float32)
        if voice is not None:
            v2 = decode_stereo(project_path(sheet["voice"]), float(sheet.get("voice_offset") or 0), duration)[:n]
            mix[:len(v2)] += v2
        fx = track[:n].copy()
        for cue in (c for c in cues if c.get("kind") == "музыка"):
            m = cue_audio(sfx_dir / cue["file"], cue)
            i = int(round((cue["moment"] - cue.get("align", 0)) * RATE))
            lo, hi = max(0, i), min(n, i + len(m))
            if hi > lo:
                fx[lo:hi] += m[lo - i:hi - i]
        vpeak = float(np.abs(mix).max())
        mix += (fx / np.sqrt(2))[:, None]
        peak = float(np.abs(mix).max())
        if peak > 1.0 and peak > vpeak * 1.06:
            print(f"Перегруз микса: пик {20 * math.log10(peak):+.1f} дБ (голос сам по себе {20 * math.log10(max(vpeak, 1e-9)):+.1f} дБ)"
                  " — эффекты его добавляют; убавить громкие звуки.")
        mix = np.clip(mix, -1, 1).astype(np.float32)
        out = export / "звук-черновик.m4a"
        subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-",
                        "-c:a", "aac", "-aac_coder", "fast", "-b:a", "192k", str(out)], input=mix.tobytes(), check=True)
        print(f"Микс без видео: {rel(out)} ({plural(len(placed), 'звук', 'звука', 'звуков')} на голосе)")
        if args.mux:
            video = project_path(args.mux)
            muxed = video.with_name(f"{video.stem}-звук.mp4")
            subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(video), "-i", str(out), "-map", "0:v:0", "-map", "1:a:0",
                            "-c:v", "copy", "-c:a", "copy", "-shortest", str(muxed)], check=True)
            print(f"Видео с новым звуком: {rel(muxed)}")


if __name__ == "__main__":
    main()
