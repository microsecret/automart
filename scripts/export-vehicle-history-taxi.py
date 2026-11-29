"""Extract vehicle fields from the Lipetsk transport department's public taxi workbook."""

import argparse
import json
import re
from datetime import date, datetime
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
HEADERS = {
    "B": "Номер записи", "C": "Дата внесения записи", "D": "ГРЗ",
    "E": "VIN или номер кузова", "K": "Статус записи",
}
LETTERS = str.maketrans("ABEKMHOPCTYX", "АВЕКМНОРСТУХ")


def read_xml(workbook, member):
    if workbook.getinfo(member).file_size > 24 * 1024 * 1024:
        raise ValueError("Unexpected workbook size")
    return ET.fromstring(workbook.read(member))


def extract(workbook_path, snapshot):
    with ZipFile(workbook_path) as workbook:
        strings = ["".join(t.text or "" for t in item.findall(".//x:t", NS))
                   for item in read_xml(workbook, "xl/sharedStrings.xml").findall("x:si", NS)]
        rows = read_xml(workbook, "xl/worksheets/sheet1.xml").findall(".//x:row", NS)
    columns = []
    for row in rows:
        selected = {}
        for cell in row.findall("x:c", NS):
            column = cell.get("r", "").rstrip("0123456789")
            value = cell.findtext("x:v", namespaces=NS)
            if column in HEADERS and value is not None:
                selected[column] = (strings[int(value)] if cell.get("t") == "s" else value).strip()
        if selected:
            columns.append(selected)
    if not columns or columns[0] != HEADERS:
        raise ValueError("Unexpected taxi registry columns")

    records = []
    for row in columns[1:]:
        if row.get("K") != "Действующее":
            raise ValueError("Unexpected taxi registry status")
        number = row.get("B", "")
        plate = re.sub(r"\s+", "", row.get("D", "").upper()).translate(LETTERS)
        vin = row.get("E", "").upper()
        if not re.fullmatch(r"(?:\d{2}_)?\d{1,8}", number):
            raise ValueError("Unexpected registry record number")
        if not re.fullmatch(r"[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}\d{2,3}", plate):
            continue
        added_on = datetime.strptime(row["C"], "%d.%m.%Y").date()
        if added_on > snapshot:
            raise ValueError("Record date exceeds the snapshot date")
        record = {"number": number, "plate": plate, "addedOn": added_on.isoformat()}
        if re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", vin) and re.search(r"[A-Z]", vin) and re.search(r"\d", vin):
            record["vin"] = vin
        records.append(record)
    if not records:
        raise ValueError("No vehicle records in taxi registry")
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("snapshot", type=date.fromisoformat)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    records = extract(args.workbook, args.snapshot)
    payload = {"snapshotOn": args.snapshot.isoformat(), "records": records}
    with args.output.open("x", encoding="utf-8", newline="\n") as output:
        json.dump(payload, output, ensure_ascii=False, separators=(",", ":"))
    print(f"Taxi registry cards: {len(records)}")


if __name__ == "__main__":
    main()
