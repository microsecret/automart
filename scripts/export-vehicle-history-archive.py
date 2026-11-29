"""Export identifiers and public lot links from the vehicle-check project."""

import argparse
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit


PUBLIC_LINKS = {
    "auction_house": ("auction-house.ru", r"/catalog/dvizhimoe/transport/[a-z-]+/[a-zA-Z0-9_-]+/?"),
    "sberbank_ast": ("utp.sberbank-ast.ru", r"/Catalog/NBT/GoodsView/(?:[a-zA-Z0-9_-]+/){3}[a-zA-Z0-9_-]+"),
    "torgi_gov": ("torgi.gov.ru", r"/new/public/lots/lot/\d{10,32}_\d{1,10}"),
    "alfaleasing": ("alfaleasing.ru", r"/rasprodazha-avto-s-probegom/[a-z-]+/"),
    "avilon": ("avilon.ru", r"/catalog/cars/used/[a-zA-Z0-9_-]+/?"),
    "rolf": ("www.rolf.ru", r"/cars/used/[a-zA-Z0-9_-]+/?"),
}
VIN = re.compile(r"(?=.*[A-Z])(?=.*\d)[A-HJ-NPR-Z0-9]{17}")
PLATE = re.compile(r"[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}\d{2,3}")
PLATE_TRANSLATION = str.maketrans("ABEKMHOPCTYX", "АВЕКМНОРСТУХ")


def public_url(source, value):
    if source not in PUBLIC_LINKS or not isinstance(value, str) or len(value) > 240:
        return None
    host, path = PUBLIC_LINKS[source]
    try:
        parsed = urlsplit(value)
    except ValueError:
        return None
    suffix = parsed.path + ("?" + parsed.query if parsed.query else "")
    if parsed.scheme == "https" and parsed.netloc == host and not parsed.fragment and re.fullmatch(path, suffix):
        return f"https://{host}{suffix}"
    return None


def records(db_path, query):
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        for source, vin, plate, url, indexed in db.execute(query):
            vin = (vin or "").strip().upper()
            plate = re.sub(r"\s+", "", (plate or "").upper()).translate(PLATE_TRANSLATION)
            vin = vin if VIN.fullmatch(vin) else None
            plate = plate if PLATE.fullmatch(plate) else None
            url = public_url(source, url)
            if url and (vin or plate) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", (indexed or "")[:10]):
                yield {"source": source, "vin": vin, "plate": plate, "url": url, "indexedOn": indexed[:10]}


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("data_dir", type=Path)
    args.add_argument("output", type=Path)
    paths = args.parse_args()
    rows = [
        *records(paths.data_dir / "lots.db", "SELECT source, vin, plate, url, updated_at FROM lots ORDER BY updated_at DESC"),
        *records(paths.data_dir / "leasing.db", "SELECT source, vin, NULL, url, updated_at FROM leasing_lots ORDER BY updated_at DESC"),
    ]
    with paths.output.open("x", encoding="utf-8") as output:
        json.dump(rows, output, ensure_ascii=False, separators=(",", ":"))
    print(f"Exported {len(rows)} public records from {len({row['source'] for row in rows})} sources")


if __name__ == "__main__":
    main()
