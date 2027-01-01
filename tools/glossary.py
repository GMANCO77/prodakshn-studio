"""Словарь клиента: имена, термины и названия, которые расшифровка путает (`Клиенты/<клиент>/словарь.md`).

Работает само, руками запускать не обязательно:
  - tools/transcribe.py для файла из Клиенты/<клиент>/ подсказывает модели слова из таблицы «Как писать» (hotwords);
  - tools/cutlib.py (render_cut.py, export_nle.py) исправляет в субтитрах варианты из второго столбца
    (свои `replacements` в cut.json главнее словаря).

Проверка расшифровки перед субтитрами (шаг 1 монтажа), запуск из корня проекта:
    tools/venv/bin/python tools/glossary.py <cut.json | transcript.json | cut-words.json> [--client <slug>]
Печатает: что исправит словарь; слова, похожие на слово из словаря, но не совпавшие (кандидаты в варианты);
слова, которые модель расслышала неуверенно (вероятность ниже 0,5) — имена и термины среди них проверить.
"""
import argparse
import difflib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIENTS = ROOT / "Клиенты"
HOTWORDS_MAX = 60   # подсказка модели — не длиннее ~60 слов (у Whisper на неё половина окна контекста)


def find_client(path: Path | str) -> Path | None:
    """Папка клиента, внутри которой лежит файл (Клиенты/<клиент>/…), или None."""
    p = Path(path)
    p = (p if p.is_absolute() else Path.cwd() / p).resolve()
    try:
        rel = p.relative_to(CLIENTS.resolve())
    except ValueError:
        return None
    if not rel.parts or rel.parts[0].startswith("_"):
        return None
    return CLIENTS / rel.parts[0]


def _cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def load(client_dir: Path | None) -> dict:
    """{'terms': [как писать…], 'fixes': {вариант: как писать}} из таблицы «Как писать» словаря клиента."""
    out = {"terms": [], "fixes": {}}
    if not client_dir:
        return out
    md = Path(client_dir) / "словарь.md"
    if not md.exists():
        return out
    in_table = False
    for line in md.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            in_table = line[3:].strip().lower().startswith("как писать")
            continue
        if not in_table or not line.strip().startswith("|"):
            continue
        cells = _cells(line)
        if len(cells) < 2 or set(cells[0]) <= set("-: ") or cells[0].lower().startswith("как писать"):
            continue
        term = cells[0].strip("`*« »")
        if not term or "…" in term or "<" in term:
            continue
        out["terms"].append(term)
        for v in re.split(r"[,;]", cells[1]):
            v = v.strip().strip("`*« »")
            if v and "…" not in v and v.lower() != term.lower() and " " not in v:
                out["fixes"][v] = term if " " not in term else v   # вариант — одно слово; многословный термин не подставляем
    out["fixes"] = {k: v for k, v in out["fixes"].items() if k != v}
    return out


def hotwords(client_dir: Path | None) -> str | None:
    terms = load(client_dir)["terms"]
    if not terms:
        return None
    words: list[str] = []
    for t in terms:
        words += t.split()
        if len(words) >= HOTWORDS_MAX:
            break
    return " ".join(words[:HOTWORDS_MAX])


def _words(path: Path) -> list[dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict) and "segments" in data and "words" not in data:   # cut.json → его расшифровка
        tr = data.get("transcript")
        if not tr:
            sys.exit("В cut.json нет поля transcript — передай transcript.json или cut-words.json")
        return _words(ROOT / tr if not Path(tr).is_absolute() else Path(tr))
    return data["words"] if isinstance(data, dict) else data


def main() -> None:
    ap = argparse.ArgumentParser(description="Проверка расшифровки по словарю клиента")
    ap.add_argument("file")
    ap.add_argument("--client", help="slug клиента, если файл лежит не в его папке")
    a = ap.parse_args()
    path = Path(a.file)
    client = CLIENTS / a.client if a.client else find_client(path)
    if not client:
        sys.exit("Не понял, чей это файл: укажи --client <slug>")
    g = load(client)
    md = client / "словарь.md"
    print(f"Словарь: {md.relative_to(ROOT) if md.exists() else 'нет (' + str(md.relative_to(ROOT)) + ')'} — "
          f"терминов {len(g['terms'])}, вариантов {len(g['fixes'])}")
    words = _words(path)
    low = {f.lower(): t for f, t in g["fixes"].items()}
    terms_l = {t.lower(): t for t in g["terms"] if " " not in t}
    fixed, similar, unsure = {}, {}, []
    for w in words:
        core = re.sub(r"^[«\"(]+|[.,!?…:;»\")]+$", "", w["word"]).strip()
        lc = core.lower()
        if not lc:
            continue
        if lc in low:
            fixed.setdefault(f"{core} → {low[lc]}", []).append(w["start"])
            continue
        if lc not in terms_l:
            for tl, t in terms_l.items():
                if len(lc) >= 4 and difflib.SequenceMatcher(None, lc, tl).ratio() >= 0.75 and not lc.startswith(tl[:-2]):
                    similar.setdefault(f"«{core}» — похоже на «{t}»", []).append(w["start"])
                    break
        if w.get("probability", 1) < 0.5 and len(lc) >= 3:
            unsure.append(f"«{core}» {w['start']:.2f} с ({w['probability']:.2f})")

    def show(title: str, d: dict) -> None:
        print(f"\n{title}: {len(d)}")
        for k, ts in d.items():
            print(f"  {k}  ({', '.join(f'{t:.2f}' for t in ts[:5])}{' …' if len(ts) > 5 else ''} с)")

    show("Исправит словарь (в субтитрах, через cutlib)", fixed)
    show("Похоже на слово из словаря, но не совпало — проверить, добавить вариантом", similar)
    print(f"\nРасслышано неуверенно (вероятность < 0,5): {len(unsure)}")
    for u in unsure[:40]:
        print("  " + u)
    if len(unsure) > 40:
        print(f"  … и ещё {len(unsure) - 40}")


if __name__ == "__main__":
    main()
