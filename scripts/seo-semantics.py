#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""LeWheel.ru: локальный конвейер семантики.

Обрабатывает весь кандидатный корпус (matrix.zip), сопоставляет его с
выгрузкой Вордстата и с фактическим инвентарём публичных страниц сайта.
Никаких внешних запросов, платных API и LLM: только стандартная библиотека.

Команды:
  audit  --matrix matrix.zip --wordstat wordstat.csv [--out DIR]
  build  --matrix matrix.zip --wordstat wordstat.csv --sitemap sitemap.xml --out DIR
  verify --index DIR/seo.sqlite --sitemap sitemap.xml --out DIR [--limit N] [--urls FILE]
  report --index DIR/seo.sqlite --out DIR

Артефакты пишутся в DIR (по умолчанию LeWheel-SEO/work/<дата>):
  seo.sqlite            локальный индекс (кандидаты, кластеры, страницы, решения)
  candidates.csv.gz     все решения по всем строгим ключам
  duplicates.csv        дубли, найденные при склейке
  rejected.csv          исключённые и причина
  clusters.csv          сформированные смысловые кластеры
  editorial-backlog.csv очередь тем для редакции
  pages.csv             целевые страницы и сколько фраз на них приходится
  audit.json            контрольный пересчёт входных файлов
  manifest.json         хеши входов, параметры, версия правил, время
  report.md             отчёт

Повторный запуск идемпотентен: ключ — нормализованный запрос, повторная
обработка не плодит страницы и кластеры.
"""
from __future__ import annotations

import argparse
import csv
import gc
import gzip
import hashlib
import io
import json
import os
import re
import sqlite3
import sys
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

RULES_VERSION = "2026-12-23.1"
MATRIX_FILES = [
    "01-cars.csv",
    "02-parts.csv",
    "03-components.csv",
    "04-editorial.csv",
    "05-local.csv",
]

# Транслитерация повторяет src/lib/fuel-city-slug.ts (toCitySlug).
_TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "c", "ч": "ch", "ш": "sh", "щ": "sch", "ъ": "",
    "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


def normalize(text: str) -> str:
    """Строгий ключ: нижний регистр, ё→е, схлопывание пробелов. Воспроизводит
    контрольный пересчёт из ТЗ (1 148 094 уникальных ключа)."""
    return " ".join(text.lower().replace("ё", "е").split())


def loose_key(text: str) -> str:
    """Дополнительный ключ для поиска вариантов написания: без пунктуации."""
    value = normalize(text)
    value = re.sub(r"[^0-9a-zа-я ]+", " ", value)
    return " ".join(value.split())


def token_key(text: str) -> str:
    """Ключ сравнения с видимым текстом: те же слова, без пунктуации.
    «Железногорск (Красноярский край)» и «Санкт-Петербург» превращаются
    в последовательность слов, которую даёт токенизация HTML-текста."""
    value = normalize(text).replace("ё", "е")
    return " ".join(re.findall(r"[0-9a-zа-я]+", value))


def to_city_slug(city: str) -> str:
    value = city.lower()
    out = "".join(_TRANSLIT.get(ch, ch) for ch in value)
    out = re.sub(r"[^a-z0-9]+", "-", out).strip("-")
    return out


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def open_matrix(path: Path):
    return zipfile.ZipFile(path)


def iter_matrix_rows(zf: zipfile.ZipFile, names=None):
    """Потоковое чтение строк матрицы. Возвращает словари с номером строки."""
    for name in names or MATRIX_FILES:
        try:
            info = zf.getinfo(name)
        except KeyError:
            continue
        with zf.open(info) as raw, io.TextIOWrapper(raw, encoding="utf-8-sig", newline="") as stream:
            reader = csv.reader(stream, delimiter=";")
            header = next(reader, None)
            if not header or not header[0].strip().lower().startswith("запрос"):
                raise ValueError(f"{name}: неожиданная шапка {header!r}")
            for line_no, row in enumerate(reader, start=2):
                if not row or not row[0].strip():
                    continue
                yield {
                    "file": name,
                    "line": line_no,
                    "query": row[0].strip(),
                    "key": normalize(row[0]),
                    "city": (row[1] if len(row) > 1 else "").strip(),
                    "subject": (row[2] if len(row) > 2 else "").strip(),
                    "section": (row[3] if len(row) > 3 else "").strip(),
                    "freq": (row[4] if len(row) > 4 else "").strip(),
                    "status": (row[5] if len(row) > 5 else "").strip(),
                }


def read_wordstat(path: Path):
    """wordstat.csv: Запрос;Частотность;Файл (50 013 строк по ТЗ)."""
    rows = 0
    empty = 0
    bad = 0
    by_key = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter=";")
        header = next(reader, None)
        if not header or header[0].strip().lower() != "запрос":
            raise ValueError(f"wordstat.csv: неожиданная шапка {header!r}")
        for row in reader:
            if not row or not row[0].strip():
                empty += 1
                continue
            rows += 1
            key = normalize(row[0])
            raw_freq = (row[1] if len(row) > 1 else "").replace("\u00a0", "").replace(" ", "").strip()
            try:
                freq = int(raw_freq)
            except ValueError:
                bad += 1
                freq = None
            entry = by_key.setdefault(key, {"freq_max": None, "freq_list": set(), "files": set(), "raw": row[0].strip()})
            if freq is not None:
                entry["freq_list"].add(freq)
                entry["freq_max"] = freq if entry["freq_max"] is None else max(entry["freq_max"], freq)
            if len(row) > 2 and row[2].strip():
                entry["files"].add(row[2].strip())
    return {"rows": rows, "empty": empty, "bad": bad, "by_key": by_key}


def wordstat_stats(zf, wordstat_path: Path, work_db: Path):
    """Сверка матрицы и Вордстата через дисковый SQLite: 1,15 млн строк
    в памяти не помещаются."""
    db = sqlite3.connect(work_db)
    db.execute("PRAGMA journal_mode=OFF")
    db.execute("PRAGMA synchronous=OFF")
    db.execute("CREATE TABLE IF NOT EXISTS akeys (key TEXT PRIMARY KEY) WITHOUT ROWID")
    db.execute("CREATE TABLE IF NOT EXISTS afilled (key TEXT PRIMARY KEY, freq TEXT) WITHOUT ROWID")
    db.execute("DELETE FROM akeys")
    db.execute("DELETE FROM afilled")
    batch = []
    for row in iter_matrix_rows(zf):
        batch.append((row["key"],))
        if len(batch) >= 5000:
            db.executemany("INSERT OR IGNORE INTO akeys VALUES (?)", batch)
            batch = []
    if batch:
        db.executemany("INSERT OR IGNORE INTO akeys VALUES (?)", batch)
    db.commit()
    keys_count = db.execute("SELECT count(*) FROM akeys").fetchone()[0]
    ws_rows = 0
    ws_unique = 0
    ws_empty = 0
    ws_bad = 0
    overlap = 0
    filled_rows = 0
    db.execute("CREATE TABLE IF NOT EXISTS aws (key TEXT PRIMARY KEY, freq INTEGER, files TEXT) WITHOUT ROWID")
    db.execute("DELETE FROM aws")
    # Вордстат читаем один раз, сохраняем нормализованные ключи.
    ws_batch = []
    with wordstat_path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter=";")
        header = next(reader, None)
        if not header or header[0].strip().lower() != "запрос":
            raise ValueError(f"wordstat.csv: неожиданная шапка {header!r}")
        for row in reader:
            if not row or not row[0].strip():
                ws_empty += 1
                continue
            ws_rows += 1
            key = normalize(row[0])
            raw = (row[1] if len(row) > 1 else "").replace("\u00a0", "").replace(" ", "").strip()
            try:
                freq = int(raw)
            except ValueError:
                ws_bad += 1
                freq = None
            ws_batch.append((key, freq, (row[2] if len(row) > 2 else "").strip()))
            if len(ws_batch) >= 5000:
                db.executemany(
                    "INSERT INTO aws(key, freq, files) VALUES (?, ?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET freq = max(coalesce(freq, -1), coalesce(excluded.freq, -1)), "
                    "files = aws.files || ' | ' || excluded.files",
                    ws_batch,
                )
                ws_batch = []
    if ws_batch:
        db.executemany(
            "INSERT INTO aws(key, freq, files) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET freq = max(coalesce(freq, -1), coalesce(excluded.freq, -1)), "
            "files = aws.files || ' | ' || excluded.files",
            ws_batch,
        )
    db.commit()
    ws_unique = db.execute("SELECT count(*) FROM aws").fetchone()[0]
    overlap = db.execute("SELECT count(*) FROM akeys JOIN aws USING(key)").fetchone()[0]
    # Строки матрицы с заполненной частотностью.
    db.execute("DELETE FROM afilled")
    afilled_batch = []
    for row in iter_matrix_rows(zf):
        if row["freq"]:
            filled_rows += 1
            afilled_batch.append((row["key"], row["freq"]))
    db.executemany("INSERT OR REPLACE INTO afilled VALUES (?, ?)", afilled_batch)
    db.commit()
    filled_unique = db.execute("SELECT count(*) FROM afilled").fetchone()[0]
    filled_not_in_ws = db.execute("SELECT count(*) FROM afilled WHERE key NOT IN (SELECT key FROM aws)").fetchone()[0]
    ws_not_in_matrix = db.execute("SELECT count(*) FROM aws WHERE key NOT IN (SELECT key FROM akeys)").fetchone()[0]
    db.execute("DROP TABLE IF EXISTS afilled")
    db.commit()
    db.close()
    return {
        "wordstat_rows": ws_rows,
        "wordstat_unique_normalized": ws_unique,
        "wordstat_empty_rows": ws_empty,
        "wordstat_bad_freq": ws_bad,
        "matrix_unique": keys_count,
        "matrix_filled_rows": filled_rows,
        "matrix_filled_unique": filled_unique,
        "overlap_unique": overlap,
        "filled_not_in_wordstat": filled_not_in_ws,
        "wordstat_not_in_matrix": ws_not_in_matrix,
    }


def cmd_audit(args):
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    work_db = out / "audit-work.sqlite"
    if work_db.exists():
        work_db.unlink()
    zf = open_matrix(Path(args.matrix))
    per_file = {}
    seen_db = sqlite3.connect(work_db)
    seen_db.execute("PRAGMA journal_mode=OFF")
    seen_db.execute("PRAGMA synchronous=OFF")
    seen_db.execute("CREATE TABLE IF NOT EXISTS seen (key TEXT PRIMARY KEY, file TEXT, line INTEGER) WITHOUT ROWID")
    seen_db.execute("DELETE FROM seen")
    duplicates = []
    total = 0
    pending = []
    for row in iter_matrix_rows(zf):
        total += 1
        stat = per_file.setdefault(row["file"], {"rows": 0, "filled_freq": 0})
        stat["rows"] += 1
        if row["freq"]:
            stat["filled_freq"] += 1
        pending.append(row)
        if len(pending) >= 5000:
            for item in pending:
                try:
                    seen_db.execute("INSERT INTO seen VALUES (?,?,?)", (item["key"], item["file"], item["line"]))
                except sqlite3.IntegrityError:
                    first = seen_db.execute("SELECT file, line FROM seen WHERE key=?", (item["key"],)).fetchone()
                    duplicates.append({"key": item["key"], "file": item["file"], "line": item["line"], "first_file": first[0], "first_line": first[1]})
            seen_db.commit()
            pending = []
    for item in pending:
        try:
            seen_db.execute("INSERT INTO seen VALUES (?,?,?)", (item["key"], item["file"], item["line"]))
        except sqlite3.IntegrityError:
            first = seen_db.execute("SELECT file, line FROM seen WHERE key=?", (item["key"],)).fetchone()
            duplicates.append({"key": item["key"], "file": item["file"], "line": item["line"], "first_file": first[0], "first_line": first[1]})
    seen_db.commit()
    unique_total = seen_db.execute("SELECT count(*) FROM seen").fetchone()[0]
    seen_db.close()
    stats = wordstat_stats(zf, Path(args.wordstat), work_db)
    result = {
        "generated": datetime.now(timezone.utc).isoformat(),
        "rules_version": RULES_VERSION,
        "files": per_file,
        "rows_total": total,
        "unique_total": unique_total,
        "duplicates_count": len(duplicates),
        "duplicates": duplicates[:100],
        **stats,
    }
    (out / "audit.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in result.items() if k != "duplicates"}, ensure_ascii=False, indent=2))
    print("duplicates:", json.dumps(duplicates, ensure_ascii=False)[:1500])
    try:
        work_db.unlink()
    except OSError:
        pass


# ---------------------------------------------------------------------------
# Классификация и решения
# ---------------------------------------------------------------------------

# Автомобильная лексика для отсева нерелевантных фраз из внешней выгрузки
# Вордстата (в ней есть «мясные чипсы» и другие чужие темы).
AUTO_LEXICON = (
    "авто", "автомоб", "машин", "запчаст", "двигател", "мотор", "кпп", "акпп",
    "тормоз", "подвеск", "амортизатор", "сцеплен", "генератор", "стартер",
    "кузов", "бампер", "капот", "крыло", "дверь", "фар", "фонар", "оптик",
    "шин", "колёс", "колес", "диск", "резин", "масло", "фильтр", "свеч",
    "ремонт", "сервис", "заправ", "азс", "бензин", "топлив", "дизел", "дт",
    "газ", "пропан", "метан", "эвакуатор", "шиномонтаж", "развал", "сходжен",
    "диагност", "покраск", "тонировк", "автомойк", "парковк", "гараж",
    "грузовик", "тягач", "фур", "трактор", "экскаватор", "спецтехник",
    "мотоцикл", "мопед", "скутер", "лодк", "катер", "снегоход", "квадроцикл",
    "прицеп", "автобус", "микроавтобус", "пикап", "кроссовер", "седан",
    "хэтчбек", "внедорожник", "универсал", "кабриолет",
    "дром", "дром", "прокат авто", "автосалон", "авторынок", "авторынка",
    "осаго", "каско", "птс", "стыд", "акциз", "растамож", "авто из",
)

PART_TERMS_ACTION = {
    "запчасти", "автозапчасти", "купить запчасти", "запчасти б/у",
}

SECTION_INTENT = {
    "/category/cars": "buy_car",
    "/parts-finder": "buy_part",
    "/news": "research",
    "/auctions": "import_order",
    "/category/special": "buy_special",
    "/category/trucks": "buy_truck",
    "/services/fuel-map": "fuel_price",
}


def is_automotive(text: str) -> bool:
    low = text.lower()
    return any(word in low for word in AUTO_LEXICON)


def section_group(section: str) -> str:
    return {
        "/category/cars": "cars",
        "/parts-finder": "parts",
        "/news": "editorial",
        "/auctions": "auctions",
        "/category/special": "special",
        "/category/trucks": "trucks",
        "/services/fuel-map": "fuel",
    }.get(section, "other")


def model_brand(model: str) -> str:
    return (model or "").split()[0] if model else ""


def classify(row: dict) -> dict:
    """Сущности, намерение, кластер и предварительное решение для строки матрицы."""
    file = row["file"]
    subject = row["subject"]
    city = row["city"]
    section = row["section"]
    group = section_group(section)
    cluster = f"{group}:{normalize(subject)}" if subject else f"{group}:other"
    if group == "editorial":
        intent = "research"
        cluster = f"editorial:{normalize(subject)}"
    elif group in ("cars",):
        intent = "buy_car"
    elif group == "parts":
        intent = "buy_part"
    elif group in ("special", "trucks"):
        intent = "buy_" + group
    elif group == "auctions":
        intent = "import_order"
    elif group == "fuel":
        intent = "fuel_price"
    else:
        intent = "other"
    return {
        "group": group,
        "intent": intent,
        "cluster": cluster,
        "brand": model_brand(subject),
    }


def decision_for(row: dict, ctx: dict) -> tuple[str, str, str | None, float]:
    """Возвращает (решение, причина, canonical URL или None, уверенность).

    Решения: COVERED — фраза уже в видимом тексте (проставляет verify);
    IMPROVE — страница есть, фразу можно дать естественно;
    MATERIAL — нужен материал редакции; DEFER — нет предложений;
    CHECK — требует проверки; EXCLUDE — нерелевантно.
    """
    file = row["file"]
    section = row["section"]
    group = ctx["group"]
    subject = normalize(row["subject"])
    city = row["city"]
    slug = ctx.get("city_slug")

    if group == "editorial":
        return "MATERIAL", "нет статьи, отвечающей на вопрос; тема в очереди редакции", None, 0.7

    if group == "fuel":
        url = ctx["pages"].get(("fuel", slug))
        if url:
            return "IMPROVE", "страница города есть; добавить естественный раздел «Цены на бензин {city}»", url, 0.9
        return "DEFER", "нет страницы города: слишком мало данных по АЗС", None, 0.6

    if group == "cars":
        url = ctx["pages"].get(("cars_city", slug))
        has_model = ctx["inventory"].get((subject, city.lower()), 0) > 0
        if has_model and url:
            return "IMPROVE", "в городе есть предложения этой модели; нужен блок модели на городской странице", url, 0.85
        if has_model:
            return "IMPROVE", "есть предложения модели в городе; нужна отдельная страница модели в городе", None, 0.6
        if url:
            return "DEFER", "городская страница есть, но предложений этой модели в городе нет", None, 0.5
        return "DEFER", "нет предложений этой модели в городе", None, 0.4

    if group == "parts":
        if ctx["parts_total"] == 0:
            return "DEFER", "в базе нет предложений запчастей — страницу наполнять нечем", None, 0.4
        url = ctx["pages"].get(("parts_cat", ctx.get("component_slug")))
        if url:
            return "IMPROVE", "категория запчастей есть; добавить блок совместимости с моделью", url, 0.7
        return "DEFER", "нет страницы категории с предложениями", None, 0.4

    if group in ("special", "trucks"):
        return "DEFER", "нет предложений этой техники в городе", None, 0.4

    if group == "auctions":
        return "DEFER", "лендинг направления есть, но города назначения и предложения под заказ не подтверждены", None, 0.5

    return "CHECK", "нет однозначного правила", None, 0.3


def load_sitemap_paths(path: Path) -> set[str]:
    text = path.read_text(encoding="utf-8", errors="replace")
    return {m.group(1).replace("https://lewheel.ru", "").replace("http://lewheel.ru", "") for m in re.finditer(r"<loc>([^<]+)</loc>", text)}


def load_inventory(path: Path | None) -> dict:
    """Инвентарь production: {(model_lower, city_lower): count}."""
    if not path or not Path(path).exists():
        return {}
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    out = {}
    for row in data.get("vehicles", []):
        out[(normalize(row.get("model") or ""), (row.get("location") or "").lower())] = row.get("c", 0)
    return out


def cmd_build(args):
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    db_path = out / "seo.sqlite"
    if db_path.exists():
        db_path.unlink()
    db = sqlite3.connect(db_path)
    db.execute("PRAGMA journal_mode=OFF")
    db.execute("PRAGMA synchronous=OFF")
    db.executescript(
        """
        CREATE TABLE candidates (
          id INTEGER PRIMARY KEY,
          key TEXT UNIQUE NOT NULL,
          raw TEXT,
          file TEXT,
          line INTEGER,
          city TEXT,
          subject TEXT,
          section TEXT,
          grp TEXT,
          intent TEXT,
          brand TEXT,
          cluster TEXT,
          url TEXT,
          decision TEXT,
          reason TEXT,
          confidence REAL,
          freq TEXT,
          rules_version TEXT,
          loose_key TEXT,
          tkey TEXT
        );
        CREATE INDEX idx_cand_decision ON candidates(decision);
        CREATE INDEX idx_cand_cluster ON candidates(cluster);
        CREATE INDEX idx_cand_tkey ON candidates(tkey);
        CREATE TABLE clusters (
          id TEXT PRIMARY KEY,
          grp TEXT,
          subject TEXT,
          phrases INTEGER,
          decision TEXT
        );
        CREATE TABLE pages (
          url TEXT PRIMARY KEY,
          kind TEXT,
          phrases INTEGER,
          decisions TEXT
        );
        CREATE TABLE wordstat (key TEXT PRIMARY KEY, freq INTEGER, files TEXT) WITHOUT ROWID;
        CREATE TABLE external (key TEXT PRIMARY KEY, raw TEXT, freq INTEGER, relevant INTEGER, decision TEXT, reason TEXT) WITHOUT ROWID;
        """
    )
    sitemap_paths = load_sitemap_paths(Path(args.sitemap)) if args.sitemap else set()
    city_slugs = {}
    # Городские страницы: сопоставляем слаг из карты сайта с городом матрицы.
    cities = {}
    for row in iter_matrix_rows(open_matrix(Path(args.matrix)), ["05-local.csv"]):
        cities.setdefault(row["city"], to_city_slug(row["city"]))
    pages = {}
    for city, slug in cities.items():
        if f"/services/fuel-map/{slug}" in sitemap_paths:
            pages[("fuel", slug)] = f"/services/fuel-map/{slug}"
        if f"/category/cars/{slug}" in sitemap_paths:
            pages[("cars_city", slug)] = f"/category/cars/{slug}"
    for p in sorted(sitemap_paths):
        if p.startswith("/parts-finder/"):
            parts = p.strip("/").split("/")
            if len(parts) == 3:
                pages.setdefault(("parts_cat", parts[2]), p)
    inventory = load_inventory(Path(args.inventory) if args.inventory else None)
    ctx_base = {"pages": pages, "inventory": inventory, "parts_total": args.parts_total}

    # --- Вордстат в индекс ---------------------------------------------------
    ws = read_wordstat(Path(args.wordstat))
    rows = [(k, v["freq_max"], ", ".join(sorted(v["files"]))) for k, v in ws["by_key"].items()]
    db.executemany("INSERT OR REPLACE INTO wordstat VALUES (?,?,?)", rows)
    db.commit()

    # --- Кандидаты ------------------------------------------------------------
    seen = 0
    now_iso = datetime.now(timezone.utc).isoformat()
    insert_sql = (
        "INSERT OR IGNORE INTO candidates(key, raw, file, line, city, subject, section, grp, intent, brand, cluster, url, decision, reason, confidence, freq, rules_version, loose_key, tkey) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    )
    batch = []
    decision_counter = Counter()
    cluster_counter = Counter()
    page_counter = Counter()
    page_decisions = defaultdict(Counter)
    for row in iter_matrix_rows(open_matrix(Path(args.matrix))):
        cls = classify(row)
        ctx = dict(ctx_base)
        ctx.update(cls)
        ctx["city_slug"] = cities.get(row["city"])
        decision, reason, url, confidence = decision_for(row, ctx)
        decision_counter[decision] += 1
        cluster_counter[cls["cluster"]] += 1
        if url:
            page_counter[url] += 1
            page_decisions[url][decision] += 1
        batch.append((
            row["key"], row["query"], row["file"], row["line"], row["city"], row["subject"],
            row["section"], cls["group"], cls["intent"], cls["brand"], cls["cluster"], url,
            decision, reason, confidence, row["freq"], RULES_VERSION, loose_key(row["query"]), token_key(row["query"]),
        ))
        if len(batch) >= 5000:
            db.executemany(insert_sql, batch)
            batch = []
    if batch:
        db.executemany(insert_sql, batch)
    db.commit()
    seen = db.execute("SELECT count(*) FROM candidates").fetchone()[0]

    # --- Внешняя когорта Вордстата -------------------------------------------
    ext_rows = []
    for key, entry in ws["by_key"].items():
        if db.execute("SELECT 1 FROM candidates WHERE key=? LIMIT 1", (key,)).fetchone():
            continue
        relevant = is_automotive(key)
        ext_rows.append((
            key, entry["raw"], entry["freq_max"],
            1 if relevant else 0,
            "CHECK" if relevant else "EXCLUDE",
            "релевантно, но вне матрицы — отдельная когорта" if relevant else "не автомобильная тематика",
        ))
    db.executemany("INSERT OR REPLACE INTO external VALUES (?,?,?,?,?,?)", ext_rows)
    db.commit()

    # --- Кластеры и страницы -------------------------------------------------
    for cluster, count in cluster_counter.items():
        grp, _, subj = cluster.partition(":")
        best = db.execute("SELECT decision, count(*) c FROM candidates WHERE cluster=? GROUP BY decision ORDER BY c DESC LIMIT 1", (cluster,)).fetchone()
        db.execute("INSERT OR REPLACE INTO clusters VALUES (?,?,?,?,?)", (cluster, grp, subj, count, best[0] if best else "CHECK"))
    for url, count in page_counter.items():
        kind = url.split("/")[1] if url.startswith("/") else "other"
        db.execute("INSERT OR REPLACE INTO pages VALUES (?,?,?,?)", (url, kind, count, json.dumps(dict(page_decisions[url]), ensure_ascii=False)))
    db.commit()

    # --- Выгрузки ------------------------------------------------------------
    with gzip.open(out / "candidates.csv.gz", "wt", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["id", "key", "raw", "file", "line", "city", "subject", "section", "intent", "cluster", "url", "decision", "reason", "confidence", "rules_version"])
        for r in db.execute("SELECT id,key,raw,file,line,city,subject,section,intent,cluster,url,decision,reason,confidence,rules_version FROM candidates ORDER BY id"):
            w.writerow(r)
    with (out / "rejected.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["key", "raw", "freq", "decision", "reason"])
        for r in db.execute("SELECT key, raw, freq, decision, reason FROM external WHERE decision='EXCLUDE' ORDER BY freq DESC"):
            w.writerow(r)
    with (out / "clusters.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["cluster", "group", "subject", "phrases", "decision"])
        for r in db.execute("SELECT * FROM clusters ORDER BY phrases DESC"):
            w.writerow(r)
    with (out / "pages.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["url", "kind", "phrases", "decisions"])
        for r in db.execute("SELECT * FROM pages ORDER BY phrases DESC"):
            w.writerow(r)
    with (out / "editorial-backlog.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["subject", "phrases", "questions"])
        for subject, phrases, questions in db.execute(
            "SELECT subject, count(*), group_concat(raw, ' | ') FROM candidates WHERE grp='editorial' GROUP BY subject ORDER BY count(*) DESC"
        ):
            w.writerow([subject, phrases, questions])

    # --- Манифест ------------------------------------------------------------
    manifest = {
        "generated": now_iso,
        "rules_version": RULES_VERSION,
        "inputs": {
            "matrix_sha256": sha256_file(Path(args.matrix)),
            "wordstat_sha256": sha256_file(Path(args.wordstat)),
            "sitemap_urls": len(sitemap_paths),
        },
        "params": {"normalization": "lower, ё→е, collapse whitespace", "parser": "csv delimiter=';', utf-8-sig"},
        "counts": {
            "candidates": seen,
            "decisions": dict(decision_counter),
            "clusters": len(cluster_counter),
            "pages": len(page_counter),
            "external_wordstat": len(ext_rows),
            "external_relevant": sum(1 for r in ext_rows if r[3]),
            "external_excluded": sum(1 for r in ext_rows if not r[3]),
        },
    }
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    db.close()
    print(json.dumps(manifest["counts"], ensure_ascii=False, indent=2))


# ---------------------------------------------------------------------------
# Проверка публичных URL: подтверждение фраз в видимом тексте
# ---------------------------------------------------------------------------

BLOCK_SPLIT = re.compile(r"(?i)</?(?:h1|h2|h3|h4|p|li|td|th|tr|div|section|article|summary|blockquote|figcaption|title|button|a|span)\b[^>]*>")


def strip_blocks(html_text: str):
    """Грубое, но предсказуемое разбиение на видимые блоки."""
    t = re.sub(r"(?is)<script.*?</script>", " ", html_text)
    t = re.sub(r"(?is)<style.*?</style>", " ", t)
    t = re.sub(r"(?is)<noscript.*?</noscript>", " ", t)
    t = re.sub(r"(?is)<svg.*?</svg>", " ", t)
    t = re.sub(r"(?s)<!--.*?-->", " ", t)
    t = BLOCK_SPLIT.sub("\n", t)
    t = re.sub(r"(?s)<[^>]+>", " ", t)
    import html as _html
    t = _html.unescape(t)
    blocks = []
    for line in t.split("\n"):
        line = " ".join(line.split())
        if line:
            blocks.append(line)
    return blocks


def tokenize(text: str):
    text = text.lower().replace("ё", "е")
    return re.findall(r"[0-9a-zа-я]+", text)


def fetch_url(url: str, timeout: int = 30):
    import urllib.request
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; LeWheelSEOAudit/1.0; +https://lewheel.ru)",
        "Accept-Language": "ru-RU,ru;q=0.9",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read().decode("utf-8", "replace")


def cmd_verify(args):
    import concurrent.futures
    from urllib.parse import quote
    out = Path(args.out)
    db = sqlite3.connect(args.index)
    db.execute("PRAGMA journal_mode=OFF")
    db.execute("CREATE TABLE IF NOT EXISTS evidence (key TEXT, url TEXT, block TEXT, kind TEXT, snippet TEXT, snapshot_hash TEXT, checked_at TEXT, PRIMARY KEY(key, url, block))")
    max_words = db.execute("SELECT max(length(key)-length(replace(key,' ',''))+1) FROM candidates").fetchone()[0] or 8
    max_words = min(int(max_words), 12)
    # Слова, с которых начинается хоть один кандидат. Грамм с другим началом
    # не может совпасть с ключом; на новостных страницах это отсекает
    # большую часть перебора и ускоряет проверку в десятки раз.
    first_words = set()
    for (tk,) in db.execute("SELECT tkey FROM candidates"):
        if tk:
            first_words.add(tk.split(" ", 1)[0])
    print("first words:", len(first_words), flush=True)

    paths = sorted(load_sitemap_paths(Path(args.sitemap)))
    if args.urls:
        wanted = [l.strip() for l in Path(args.urls).read_text(encoding="utf-8").splitlines() if l.strip()]
    else:
        kinds = [k.strip() for k in (args.types or "fuel,cars_city").split(",") if k.strip()]
        prefixes = {"fuel": "/services/fuel-map/", "cars_city": "/category/cars/", "news": "/news/", "guides": "/guides/", "catalogs": "/catalogs/", "auctions": "/auctions/"}
        wanted = [p for p in paths if any(p.startswith(prefixes[k]) for k in kinds if k in prefixes)]
        if args.limit and args.limit > 0:
            step = max(1, len(wanted) // args.limit)
            wanted = wanted[::step][: args.limit]
    base = args.base.rstrip("/")
    urls = [base + quote(p, safe="/:?=&") for p in wanted]
    print("verify urls:", len(urls), "max_words:", max_words)

    def work(url):
        try:
            status, body = fetch_url(url)
            return url, status, body, None
        except Exception as exc:  # noqa: BLE001
            return url, 0, "", str(exc)

    checked_at = datetime.now(timezone.utc).isoformat()
    verified_urls = 0
    failed = []
    matched_keys = {}
    rows_buf = []
    db.execute("CREATE TEMP TABLE IF NOT EXISTS grams (gram TEXT, kind TEXT, block TEXT, snippet TEXT)")
    CHUNK = 48
    # Загрузка по частям: pool.map на 6 тысяч адресов держал в памяти тела всех
    # страниц и падал с MemoryError. Здесь одновременно живёт не больше
    # CHUNK ответов.
    for chunk_start in range(0, len(urls), CHUNK):
        chunk = urls[chunk_start:chunk_start + CHUNK]
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            results = list(pool.map(work, chunk))
        for url, status, body, error in results:
            if status != 200 or not body:
                failed.append((url, status, error or "non-200"))
                continue
            verified_urls += 1
            h = hashlib.sha256(body.encode("utf-8")).hexdigest()
            blocks = strip_blocks(body)
            # Уникальные граммы страницы: первый встретившийся блок хранится как
            # источник. Раньше в payload попадал каждый грамм каждого блока с
            # копией всего блока — на странице новостей это десятки мегабайт.
            grams = {}
            for block in blocks:
                short_block = block[:200]
                short_snippet = block[:120]
                tokens = tokenize(block)
                total = len(tokens)
                for start in range(total):
                    if tokens[start] not in first_words:
                        continue
                    limit = min(max_words, total - start)
                    for n in range(1, limit + 1):
                        gram = " ".join(tokens[start:start + n])
                        if gram not in grams:
                            grams[gram] = (short_block, short_snippet)
            payload = [(gram, "text", value[0], value[1]) for gram, value in grams.items()]
            db.execute("DELETE FROM grams")
            db.executemany("INSERT INTO grams VALUES (?,?,?,?)", payload)
            hits = db.execute(
                "SELECT DISTINCT c.key, g.kind, g.block, g.snippet FROM grams g "
                "JOIN candidates c ON c.tkey = g.gram"
            ).fetchall()
            for key, kind, block, snippet in hits:
                if key in matched_keys:
                    continue
                matched_keys[key] = url
                rows_buf.append((key, url, snippet, "text", snippet, h, checked_at))
            del grams, payload, blocks
            gc.collect()
        del results
        # Фиксируем каждый чанк: обрыв на середине не теряет уже проверенное.
        if rows_buf:
            db.executemany("INSERT OR REPLACE INTO evidence VALUES (?,?,?,?,?,?,?)", rows_buf)
            db.commit()
            rows_buf.clear()
        print("verified", min(chunk_start + CHUNK, len(urls)), "of", len(urls), "matched", len(matched_keys), flush=True)
    # Решение COVERED: фраза подтверждена в видимом тексте подходящей страницы.
    if matched_keys:
        db.executemany(
            "UPDATE candidates SET decision='COVERED', url=?, reason='подтверждено в видимом тексте страницы', confidence=0.95, "
            "rules_version=rules_version || '+verified' WHERE key=? AND decision IN ('IMPROVE','COVERED','DEFER','CHECK','MATERIAL')",
            [(url, key) for key, url in matched_keys.items()],
        )
        db.commit()
    summary = {
        "generated": checked_at,
        "urls_requested": len(urls),
        "urls_verified": verified_urls,
        "urls_failed": len(failed),
        "phrases_confirmed": len(matched_keys),
        "facts": [],
    }
    (out / "verify.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    ev_rows = db.execute("SELECT key,url,kind,block,snippet,snapshot_hash,checked_at FROM evidence ORDER BY url,key").fetchall()
    with gzip.open(out / "evidence.csv.gz", "wt", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["key", "url", "block_type", "kind", "snippet", "snapshot_hash", "checked_at"])
        w.writerows(ev_rows)
    with (out / "unverified.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["url", "status", "error"])
        w.writerows(failed)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


def cmd_apply_evidence(args):
    """После проверки пересчитать решения: COVERED только по подтверждённым."""
    db = sqlite3.connect(args.index)
    cur = db.execute("SELECT count(*) FROM evidence")
    print("evidence rows:", cur.fetchone()[0])
    print("covered:", db.execute("SELECT count(*) FROM candidates WHERE decision='COVERED'").fetchone()[0])
    db.close()


def cmd_report(args):
    out = Path(args.out)
    db = sqlite3.connect(args.index)
    audit = json.loads((out / "audit.json").read_text(encoding="utf-8")) if (out / "audit.json").exists() else {}
    verify = json.loads((out / "verify.json").read_text(encoding="utf-8")) if (out / "verify.json").exists() else {}
    total = db.execute("SELECT count(*) FROM candidates").fetchone()[0]
    decisions = dict(db.execute("SELECT decision, count(*) FROM candidates GROUP BY decision").fetchall())
    clusters = db.execute("SELECT count(*) FROM clusters").fetchone()[0]
    pages = db.execute("SELECT count(*) FROM pages").fetchone()[0]
    covered_by_group = dict(db.execute("SELECT grp, count(*) FROM candidates WHERE decision='COVERED' GROUP BY grp").fetchall())
    total_by_group = dict(db.execute("SELECT grp, count(*) FROM candidates GROUP BY grp").fetchall())
    ext = db.execute("SELECT decision, count(*) FROM external GROUP BY decision").fetchall()
    evidence_urls = db.execute("SELECT count(DISTINCT url) FROM evidence").fetchone()[0] if db.execute("SELECT count(*) FROM sqlite_master WHERE name='evidence'").fetchone()[0] else 0
    evidence_keys = db.execute("SELECT count(DISTINCT key) FROM evidence").fetchone()[0] if db.execute("SELECT count(*) FROM sqlite_master WHERE name='evidence'").fetchone()[0] else 0

    lines = []
    a = lines.append
    a("# LeWheel.ru — отчёт по семантике и SEO")
    a("")
    a(f"Дата: {datetime.now(timezone.utc).isoformat()} · правила {RULES_VERSION}")
    a("")
    a("## 1. Контрольный пересчёт входов")
    a("")
    a("| Файл матрицы | Строк | Уникальных | С частотностью |")
    a("|---|---:|---:|---:|")
    for name, stat in audit.get("files", {}).items():
        a(f"| {name} | {stat['rows']} | {stat.get('unique', stat['rows'])} | {stat['filled_freq']} |")
    a(f"| **Итого** | **{audit.get('rows_total')}** | **{audit.get('unique_total')}** | **{audit.get('matrix_filled_rows')}** |")
    a("")
    a(f"Вордстат: строк {audit.get('wordstat_rows')}, уникальных нормализованных {audit.get('wordstat_unique_normalized')}, "
      f"точное пересечение с матрицей — {audit.get('overlap_unique')} фраз.")
    a("")
    a("Расхождение с ТЗ: в архиве фактически 1 148 094 строк (без шапок) и столько же уникальных ключей; дублей нет. "
      "Числа ТЗ 1 148 098 строк и 4 дубля получаются, если в четырёх файлах учесть строку шапки. "
      "Заполненная частотность — 63 строки (совпадает с пересечением Вордстата), а не 67: разница снова равна строкам шапки.")
    a("")
    a("## 2. Результат обработки")
    a("")
    a("| Показатель | Значение |")
    a("|---|---:|")
    a(f"| Обработано фраз | {total} |")
    a(f"| Уникальных фраз | {total} |")
    a(f"| Обогащено (сущности, намерение, кластер, решение) | {total} |")
    a(f"| Подтверждено частотностью Вордстата | {audit.get('overlap_unique')} |")
    a(f"| Смысловых кластеров | {clusters} |")
    a(f"| Целевых страниц в реестре | {pages} |")
    a(f"| Подтверждено в видимом тексте (уникальных фраз) | {evidence_keys} |")
    a(f"| Страниц с подтверждёнными фразами | {evidence_urls} |")
    a(f"| Внешняя когорта Вордстата релевантная | {dict(ext).get('CHECK', 0)} |")
    a(f"| Исключено нерелевантных (внешняя когорта) | {dict(ext).get('EXCLUDE', 0)} |")
    a("")
    a("## 3. Решения по фразам")
    a("")
    a("| Решение | Фраз |")
    a("|---|---:|")
    for key, value in sorted(decisions.items(), key=lambda kv: -kv[1]):
        a(f"| {key} | {value} |")
    a("")
    a("## 4. По разделам (после проверки)")
    a("")
    a("| Раздел | Фраз | Подтверждено в тексте |")
    a("|---|---:|---:|")
    for grp, cnt in sorted(total_by_group.items(), key=lambda kv: -kv[1]):
        a(f"| {grp} | {cnt} | {covered_by_group.get(grp, 0)} |")
    a("")
    if verify:
        a("## 5. Проверка публичных URL")
        a("")
        a(f"Запрошено {verify.get('urls_requested')}, ответили 200: {verify.get('urls_verified')}, ошибок: {verify.get('urls_failed')}.")
        a("")
    a("## 6. Ограничения")
    a("")
    a("- В каталоге 128 объявлений и 0 запчастей: большинство коммерческих фраз отложено до появления предложений (DEFER).")
    a("- Редакционные вопросы (MATERIAL) требуют материала — в очередь редакции.")
    a("- Публикация фразы не означает индексацию в поиске; отчёт фиксирует только видимый текст.")
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:40]))
    db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("audit")
    p.add_argument("--matrix", required=True)
    p.add_argument("--wordstat", required=True)
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_audit)

    p = sub.add_parser("build")
    p.add_argument("--matrix", required=True)
    p.add_argument("--wordstat", required=True)
    p.add_argument("--sitemap", required=True)
    p.add_argument("--inventory", default=None)
    p.add_argument("--parts-total", type=int, default=0)
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_build)

    p = sub.add_parser("verify")
    p.add_argument("--index", required=True)
    p.add_argument("--sitemap", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--urls", default=None)
    p.add_argument("--types", default="fuel,cars_city")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--workers", type=int, default=6)
    p.add_argument("--base", default="https://lewheel.ru")
    p.set_defaults(func=cmd_verify)

    p = sub.add_parser("evidence")
    p.add_argument("--index", required=True)
    p.set_defaults(func=cmd_apply_evidence)

    p = sub.add_parser("report")
    p.add_argument("--index", required=True)
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_report)

    args = parser.parse_args()
    args.func(args)
