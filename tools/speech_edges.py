"""Точные границы слов по звуку.

Модель расшифровки растягивает слова на соседние паузы: «let's» длится 1,4 с, хотя произносится 0,5 с. Из-за этого пауз
как будто нет — их не вырезать и субтитр по ним не разделить. Здесь тишина находится по громкости, и края слов встают на неё.
"""

import numpy as np

STEP = 0.01  # с


def quiet_spans(samples, rate: int, shortest: float = 0.18) -> list[tuple[float, float]]:
    """Участки тишины, с. Порог — на 27 дБ тише громкой речи этой же записи; под музыкой тишины нет, и слова не меняются."""
    size = int(rate * STEP)
    count = len(samples) // size
    if not count:
        return []
    frames = np.asarray(samples[:count * size], dtype=np.float64).reshape(count, size)
    level = 20 * np.log10(np.sqrt((frames ** 2).mean(axis=1)) + 1e-9)
    # Короткий всплеск внутри паузы (вдох, щелчок) её не рвёт.
    quiet = np.convolve(level, np.ones(3) / 3, mode="same") < np.percentile(level, 95) - 27
    edges = np.flatnonzero(np.diff(np.concatenate(([0], quiet.astype(np.int8), [0]))))
    return [(round(float(a) * STEP, 3), round(float(b) * STEP, 3)) for a, b in zip(edges[::2], edges[1::2]) if (b - a) * STEP >= shortest]


def tighten(words: list[dict], spans: list[tuple[float, float]]) -> list[dict]:
    """Сдвигает края слов с пауз. Слову остаётся время, за которое его можно произнести, поэтому глухие согласные внутри
    длинного слова за паузу не считаются. Порядок слов не меняется."""
    result = [dict(word) for word in words]
    for start, end in sorted(spans, key=lambda span: span[0] - span[1]):
        middle = (start + end) / 2
        index = next((i for i, word in enumerate(result) if word["start"] <= middle < word["end"]), None)
        if index is None:
            continue
        word = result[index]
        needs = max(0.08, 0.044 * sum(char.isalnum() for char in word["word"]))
        before = start - word["start"]
        after = word["end"] - end
        if before >= after and before >= needs:  # слово сказано до паузы
            following = result[index + 1] if index + 1 < len(result) else None
            # Остаток после паузы — начало следующего слова, модель отдала его этому.
            if following and after > 0:
                following["start"] = round(end, 3)
            word["end"] = round(start, 3)
        elif after >= needs:  # слово сказано после паузы
            if index and before > 0 and result[index - 1]["end"] >= word["start"] - 0.05:
                result[index - 1]["end"] = round(start, 3)
            word["start"] = round(end, 3)
    # Между словами остаётся только сама тишина: звук, который не достался ни одному слову, нельзя вырезать как паузу.
    for word, following in zip(result, result[1:]):
        gap = (word["end"], following["start"])
        inside = [(max(a, gap[0]), min(b, gap[1])) for a, b in spans if min(b, gap[1]) - max(a, gap[0]) > 0.05]
        if inside:
            word["end"], following["start"] = max(inside, key=lambda span: span[1] - span[0])
    return result
