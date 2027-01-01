"""Общее для звуковых инструментов (sfx_listen, sfx_find, sfx_make, sfx_check, sfx_moments): «слух» и листы.

Я не слышу звук, поэтому «слушаю» замерами и картинкой:
- describe(путь) — длина, где начинается и кончается звук, атака, хвост, тишина в конце, клиппинг, шум до конца
  файла, несколько ударов (дубли), яркость, шумовой или тональный, низкий гул; описание словами и список проблем;
- picture(путь, png, окно) — волна + спектрограмма в одном масштабе времени, жёлтая черта — точка выравнивания;
- sheet(картинки, лист) — лист с номерами через mactool (≈1,5 тыс. токенов на лист).
Цифры — оценки. Звук, который пойдёт в ролик, в конце всё равно слушает человек (на превью).
"""
import json
import re
import shutil
import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"
MACTOOL = ROOT / "tools" / "token-saver" / "bin" / "mactool"
RATE = 48000
HOP = 480            # 10 мс — для формы звука
WIN50 = 2400         # 50 мс — так же меряют catalog_audio.py и sfx_level.py
VOICE_TARGET_DB = -20.0   # пик эффекта (RMS 50 мс) на ~9 дБ тише пиков голоса на −14 LUFS
AUDIO = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".aif", ".aiff", ".opus"}

# Целевая громкость эффекта: на сколько дБ тише голоса рядом. Норма стилей — 6–12 дБ.
LEVELS = {"тихо": 11.0, "норма": 9.0, "акцент": 7.0}


def project_path(value: str | Path) -> Path:
    path = Path(value)
    return path if path.is_absolute() else ROOT / path


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT))
    except ValueError:
        return str(path)


def decode(path: Path | str, rate: int = RATE, start: float = 0.0, duration: float | None = None) -> np.ndarray:
    cmd = [FFMPEG, "-v", "error"]
    if start:
        cmd += ["-ss", f"{start:.4f}"]
    cmd += ["-i", str(path)]
    if duration:
        cmd += ["-t", f"{duration:.4f}"]
    cmd += ["-vn", "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"]
    out = subprocess.run(cmd, capture_output=True, check=True).stdout
    x = np.frombuffer(out, np.float32).copy()
    # Одна шкала для всех: стерео ffmpeg сводит в моно как 0,707·(Л+П), а моно-файл Remotion играет в обоих каналах
    # в полную силу — в готовом ролике он на 3 дБ громче, чем «сам по себе». Поэтому моно × √2.
    return x * np.float32(np.sqrt(2)) if channels(path) == 1 else x


def channels(path) -> int:
    out = subprocess.run([FFPROBE, "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels",
                          "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout.strip()
    m = re.match(r"\d+", out)
    return int(m.group()) if m else 2


def frame_db(x: np.ndarray, hop: int) -> np.ndarray:
    if x.size < hop:
        x = np.pad(x, (0, hop - x.size))
    n = x.size // hop
    return 20 * np.log10(np.sqrt((x[: n * hop].reshape(n, hop) ** 2).mean(1)) + 1e-9)


def sliding_db(x: np.ndarray, win: int = WIN50, hop: int = HOP) -> np.ndarray:
    """RMS в окне win с шагом hop (дБ): пик короткого щелчка не зависит от того, как он лёг на сетку 50 мс."""
    if x.size < win:
        x = np.pad(x, (0, win - x.size))
    c = np.concatenate(([0.0], np.cumsum(x.astype(np.float64) ** 2)))
    idx = np.arange(0, x.size - win + 1, hop)
    return 10 * np.log10((c[idx + win] - c[idx]) / win + 1e-18)


def spectrum(x: np.ndarray, rate: int) -> tuple[np.ndarray, np.ndarray]:
    """Средний спектр мощности громких кусков (окна 2048)."""
    n = 2048
    if x.size < n:
        x = np.pad(x, (0, n - x.size))
    frames = np.lib.stride_tricks.sliding_window_view(x, n)[:: n // 2] * np.hanning(n)
    power = np.abs(np.fft.rfft(frames, axis=1)) ** 2 + 1e-12
    weights = power.sum(1)
    loud = weights > weights.max() * 0.05
    return np.fft.rfftfreq(n, 1 / rate), power[loud]


def plural(n: int, one: str, few: str, many: str) -> str:
    word = one if n % 10 == 1 and n % 100 != 11 else few if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14 else many
    return f"{n} {word}"


def clip_runs(x: np.ndarray) -> int:
    """Сколько раз волна упёрлась в потолок: 3+ отсчёта подряд на максимуме (настоящий клиппинг, а не нормализация)."""
    hot = np.abs(x) >= 0.999
    if not hot.any():
        return 0
    edges = np.diff(np.concatenate(([0], hot.astype(np.int8), [0])))
    starts, ends = np.nonzero(edges == 1)[0], np.nonzero(edges == -1)[0]
    return int(((ends - starts) >= 3).sum())


def takes(db: np.ndarray, peak: float) -> list[float]:
    """Отдельные дубли: куски громче (пик − 30 дБ), между которыми ≥0,2 с тише этого порога. Начала в секундах."""
    loud = db > peak - 30
    starts: list[int] = []
    last_loud = -10**9
    gap = int(0.2 * RATE / HOP)
    for i, on in enumerate(loud):
        if on:
            if i - last_loud > gap:
                starts.append(i)
            last_loud = i
    return [round(i * HOP / RATE, 2) for i in starts]


def tonality(freqs: np.ndarray, power: np.ndarray) -> tuple[float, float]:
    """Насколько выделяется самый сильный тон над соседними частотами (дБ) и его частота.
    Шум (вжух, шорох, щелчок) — до ~10 дБ, тон (звон, бип, нота) — от ~18 дБ."""
    band = (freqs > 150) & (freqs < 12000)
    mean = power.mean(0)[band]
    w = 15
    med = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(mean, w, mode="edge"), 2 * w + 1), axis=1)
    ratio = 10 * np.log10(mean / med)
    strong = np.nonzero(ratio >= 18)[0]
    k = int(strong[np.argmax(mean[strong])]) if strong.size else int(np.argmax(ratio))   # самый громкий из явных тонов
    return float(ratio.max()), float(freqs[band][k])


def describe(path: Path | str, trim: float = 0.0, max_seconds: float | None = None, kind: str | None = None) -> dict:
    """Замеры и описание звука словами. trim/max_seconds — какой кусок файла пойдёт в ролик."""
    x = decode(path, start=trim, duration=max_seconds)
    duration = x.size / RATE
    if x.size == 0 or np.abs(x).max() < 1e-6:
        return {"duration": round(duration, 2), "silent": True, "words": "тишина", "problems": ["файл пустой или тихий"],
                "align": 0.0, "align_on": "атака", "type": "прочее"}
    db = frame_db(x, HOP)
    peak_rms = float(db.max())
    # Начало — как в catalog_audio.py (пик − 30 дБ: слышимое начало), конец — по (пик − 40 дБ), чтобы не резать хвост.
    onset = np.nonzero(db > max(peak_rms - 30, -70))[0][0] * HOP / RATE
    end = (np.nonzero(db > max(peak_rms - 40, -75))[0][-1] + 1) * HOP / RATE
    loudest_i = int(np.argmax(db))
    loudest = loudest_i * HOP / RATE
    active = max(end - onset, HOP / RATE)
    attack = loudest - onset
    ring_i = np.nonzero(db[loudest_i:] > peak_rms - 30)[0]
    ring = (ring_i[-1] if ring_i.size else 0) * HOP / RATE
    # Клиппинг и пик — по отсчётам самого файла (без поправки √2 для моно, она только для сравнения с голосом).
    raw = x / np.float32(np.sqrt(2)) if channels(path) == 1 else x
    sample_peak = float(np.abs(raw).max())
    clipped = clip_runs(raw)
    rms50 = float(sliding_db(x).max())

    seg = x[int(onset * RATE):int(end * RATE)]
    freqs, power = spectrum(seg, RATE)
    centroid = float(((power * freqs).sum(1) / power.sum(1)).mean())
    mean_power = power.mean(0)
    low_share = float(mean_power[freqs < 70].sum() / mean_power.sum())
    tone_db, tone_hz = tonality(freqs, power)
    noisy, tonal = tone_db <= 10, tone_db >= 18
    take_times = takes(db, peak_rms)

    # Тип по звуку (если не задан) — догадка; решают описание и картинка.
    if kind:
        guess = kind
    elif len(take_times) >= 3 and active > 1.5:
        guess = "дубли"
    elif active > 3:
        guess = "длинный"
    elif active < 0.4:
        guess = "удар" if centroid < 500 and attack < 0.02 else "щелчок" if centroid > 3000 and not tonal else "поп"
    elif noisy and len(take_times) >= 2:
        guess = "шорох"
    elif noisy and active <= 2.5:
        guess = "вжух"
    elif centroid < 600 and attack < 0.05:
        guess = "удар"
    elif tonal and ring > 0.3:
        guess = "звон"
    elif active > 1.0 and attack > 0.6 * active:
        guess = "нарастание"
    else:
        guess = "прочее"
    align_on = "пик" if guess in ("вжух", "нарастание") else "атака"
    align = loudest if align_on == "пик" else onset

    # Описание словами.
    length = ("очень короткий" if active < 0.12 else "короткий" if active < 0.4 else "средний" if active < 1.2
              else "длинный" if active < 3 else "очень длинный")
    bright = ("низкий, глухой" if centroid < 700 else "средний по высоте" if centroid < 2500
              else "яркий" if centroid < 5000 else "очень яркий, шипящий")
    texture = "шумовой" if noisy else f"тональный (~{tone_hz:.0f} Гц)" if tonal else "смешанный"
    env = []
    if attack < 0.015:
        env.append("резкая атака")
    elif attack > 0.3 * active and attack > 0.08:
        env.append(f"нарастает {attack:.2f} с")
    if ring > 0.6:
        env.append(f"хвост {ring:.1f} с")
    words = f"{length} ({active:.2f} с) {bright}, {texture}" + (", " + ", ".join(env) if env else "")

    problems = []
    if clipped >= 2:
        problems.append(f"клиппинг (срезанных вершин: {clipped}) — может хрипеть")
    if onset > 0.05:
        problems.append(f"тишина в начале {onset:.2f} с — учесть в точке выравнивания")
    tail = duration - end
    if tail > 0.3:
        problems.append(f"тишина в конце {tail:.1f} с — обрезать (maxSeconds)")
    last = db[-max(1, int(0.02 * RATE / HOP)):]
    if float(last.max()) > peak_rms - 25 and duration > 0.15:
        problems.append("обрывается на конце — нужен фейд (fadeOutSeconds)")
    floor = float(np.percentile(db[db > -100], 10))
    if active > 0.5 and floor > peak_rms - 35 and floor > -65 and float(np.median(db[-10:])) > floor - 3:
        problems.append(f"шум или гул до конца файла (−{-floor:.0f} дБ) — грязный")
    if low_share > 0.35 and guess in ("поп", "щелчок", "звон", "шорох", "прочее"):
        problems.append(f"много низа ниже 70 Гц ({low_share:.0%}) — гул, срезать (highpass)")
    if len(take_times) >= 2:
        problems.append(f"{plural(len(take_times), 'дубль', 'дубля', 'дублей')}: " + ", ".join(f"{t:.2f}" for t in take_times[:10]) +
                        " с — брать один (trim + maxSeconds)")
    if sample_peak < 10 ** (-30 / 20):
        problems.append("очень тихий файл — нужна громкая копия")
    gain = 10 ** ((VOICE_TARGET_DB - rms50) / 20)
    return {
        "duration": round(duration, 2),
        "onset": round(onset, 3), "end": round(end, 3), "loudest": round(loudest, 3),
        "active": round(active, 2), "attack": round(attack, 3), "ring": round(ring, 2), "tail": round(tail, 2),
        "peak_db": round(20 * np.log10(sample_peak), 1), "rms50_db": round(rms50, 1),
        "centroid_hz": round(centroid), "tone_db": round(tone_db, 1), "low_share": round(low_share, 2),
        "takes": take_times, "type": guess, "align": round(align, 3), "align_on": align_on,
        "volume_under_voice": round(min(1.0, gain), 2), "boost_db": round(20 * np.log10(gain), 1) if gain > 1 else 0.0,
        "words": words, "problems": problems,
    }


def picture(path: Path | str, png: Path, window: float, mark: float | None = None,
            trim: float = 0.0, width: int = 600) -> Path:
    """Волна (сверху) + спектрограмма (низ — басы, верх — высокие) в окне window секунд; жёлтая черта — mark."""
    ticks = "".join(f",drawbox=x={int(width * t / window)}:y=0:w=1:h=6:color=gray:t=fill"
                    for t in np.arange(0.5, window, 0.5))
    chain = (f"[0:a]aformat=channel_layouts=mono:sample_rates={RATE},apad=whole_dur={window},atrim=0:{window},asplit[a][b];"
             f"[a]showwavespic=s={width}x70:colors=0xDDDDDD:scale=sqrt,format=rgb24{ticks},pad=iw:ih+26:0:26[w];"
             f"[b]showspectrumpic=s={width}x150:legend=0:fscale=log:color=intensity:scale=log,format=rgb24[s];"
             f"[w][s]vstack")
    if mark is not None and 0 <= mark < window:
        chain += f",drawbox=x={int(width * mark / window)}:y=0:w=2:h=ih:color=yellow@0.9:t=fill"
    cmd = [FFMPEG, "-v", "error", "-y"]
    if trim:
        cmd += ["-ss", f"{trim:.4f}"]
    cmd += ["-i", str(path), "-filter_complex", chain, "-frames:v", "1", str(png)]
    subprocess.run(cmd, check=True)
    return png


def sheet(items: list[tuple[Path, str]], out: Path, cols: int | None = None) -> Path:
    """Лист картинок с подписями (mactool). items: [(картинка, подпись)]."""
    if not MACTOOL.exists():
        raise SystemExit(f"Нет {rel(MACTOOL)} — собрать: swiftc -O tools/token-saver/mactool.swift -o {rel(MACTOOL)}")
    cmd = [str(MACTOOL), "sheet", "--out", str(out)]
    if cols:
        cmd += ["--cols", str(cols)]
    cmd += [f"{p}::{label}" for p, label in items]
    subprocess.run(cmd, check=True, capture_output=True)
    return out


def window_for(infos: list[dict], window: float | None = None) -> float:
    if window:
        return window
    longest = max((i.get("end", 0) for i in infos), default=1.0)
    return float(min(3.0, max(0.6, np.ceil(longest * 4) / 4 + 0.1)))


def listen_files(files: list[Path], out_dir: Path, window: float | None = None,
                 names: list[str] | None = None, kind: str | None = None) -> tuple[list[dict], Path | None]:
    """describe + лист «слух.jpg» для набора файлов. Возвращает замеры и путь к листу."""
    out_dir.mkdir(parents=True, exist_ok=True)
    infos = [describe(f, kind=kind) for f in files]
    win = window_for(infos, window)
    items = []
    pics = out_dir / "_картинки"
    pics.mkdir(exist_ok=True)
    for k, (f, info) in enumerate(zip(files, infos), 1):
        png = picture(f, pics / f"{k:02d}.png", win, info.get("align"))
        label = f"{k} · {info['active']:.2f} с · {info['type']}"
        if names:
            label += f" · {names[k - 1][:28]}"
        items.append((png, label))
    lst = sheet(items, out_dir / "слух.jpg", cols=2 if len(items) > 3 else 1) if items else None
    return infos, lst


def fmt_problems(info: dict) -> str:
    return "; ".join(info.get("problems", [])) or "чисто"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))
