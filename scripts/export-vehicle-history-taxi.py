"""Extract vehicle fields from public regional taxi workbooks."""

import argparse
import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
HEADERS = {
    "B": "Номер записи", "C": "Дата внесения записи", "D": "ГРЗ",
    "E": "VIN или номер кузова", "K": "Статус записи",
}
LETTERS = str.maketrans("ABEKMHOPCTYX", "АВЕКМНОРСТУХ")
NUMBER = r"(?:\d{1,3}[_-])?\d{1,12}(?:\.\d{1,6})?"
PLATE = r"[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}\d{2,3}"
VEHICLE_LABEL = r"[A-Za-zА-Яа-яЁё0-9][A-Za-zА-Яа-яЁё0-9 .()/-]{0,55}"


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


def regional_date(value):
    if re.fullmatch(r"\d{5}(?:\.\d+)?", value):
        return date(1899, 12, 30) + timedelta(days=int(float(value)))
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:[T ].*)?", value):
        return date.fromisoformat(value[:10])
    return datetime.strptime(value, "%d.%m.%Y").date()


def workbook_row(row, strings, selected=None):
    values = {}
    for index, cell in enumerate(row.findall("x:c", NS)):
        reference = cell.get("r", "").rstrip("0123456789")
        column = 0
        for letter in reference:
            column = column * 26 + ord(letter) - ord("A") + 1
        position = column - 1 if reference else index
        if selected is not None and position not in selected:
            continue
        value = cell.findtext("x:v", namespaces=NS)
        if cell.get("t") == "s" and value:
            value = strings[int(value)]
        if value is None:
            value = "".join(item.text or "" for item in cell.findall(".//x:is//x:t", NS))
        values[position] = value.strip()
    return values


def crimea_entries(rows, strings, snapshot):
    columns = {0, 1, 2}
    headers = workbook_row(rows[0], strings, columns)
    expected = {
        0: "Номер записи в региональном реестре легковых такси, содержащей сведения о легковом такси",
        1: "Дата внесения указанной записи в региональный реестр легковых такси",
        2: "Марка, модель и государственный регистрационный номер транспортного средства,",
    }
    if any(not " ".join(headers.get(index, "").split()).startswith(label) for index, label in expected.items()):
        raise ValueError("Unexpected Crimea taxi workbook headers")
    tag = r"[АВЕКМНОРСТУХABEKMHOPCTYX]\d{3}[АВЕКМНОРСТУХABEKMHOPCTYX]{2}\d{2,3}"
    vehicle = re.compile(rf"(?P<label>[^\r\n]{{1,90}}?)\s+(?P<plate>{tag})(?:\s+(?P<vin>[A-HJ-NPR-Z0-9]{{17}}))?", re.I)
    records = []
    for raw in rows[1:]:
        row = workbook_row(raw, strings, columns)
        match = vehicle.fullmatch(" ".join(row.get(2, "").split()))
        number = re.sub(r"\.0$", "", row.get(0, ""))
        if not match or not re.fullmatch(NUMBER, number):
            continue
        try:
            added = regional_date(row.get(1, ""))
        except (ValueError, OverflowError):
            continue
        if added > snapshot:
            continue
        plate = match["plate"].upper().translate(LETTERS)
        entry = {"number": number, "plate": plate, "addedOn": added.isoformat()}
        vin = (match["vin"] or "").upper()
        if re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", vin) and re.search(r"[A-Z]", vin) and re.search(r"\d", vin):
            entry["vin"] = vin
        if re.fullmatch(VEHICLE_LABEL, match["label"]):
            entry["vehicleName"] = match["label"]
        records.append(entry)
    if not records:
        raise ValueError("No vehicle records in taxi workbook")
    return records


def extract_regional(workbook_path, snapshot, region):
    with ZipFile(workbook_path) as workbook:
        strings = []
        if "xl/sharedStrings.xml" in workbook.namelist():
            strings = ["".join(node.text or "" for node in item.findall(".//x:t", NS))
                       for item in read_xml(workbook, "xl/sharedStrings.xml").findall("x:si", NS)]
        rows = read_xml(workbook, "xl/worksheets/sheet1.xml").findall(".//x:row", NS)
    if not rows:
        raise ValueError("Empty taxi workbook")
    if region == "crimea":
        return crimea_entries(rows, strings, snapshot)
    headers = {name: column for column, name in workbook_row(rows[0], strings).items()}
    keys = {
        "number": "Номер записи", "date": "Дата внесения записи", "make": "Марка", "model": "Модель", "year": "Год выпуска",
        "plate": "ГРЗ" if region == "bashkiria" else "Государственный регистрационный номер",
        "vin": "VIN или номер кузова" if region == "bashkiria" else "VIN",
    }
    if region == "tatarstan":
        keys = {
            "number": "Номер разрешения", "date": "Дата выдачи разрешения",
            "plate": "Регистрационный номер ТС", "make": "Марка и модель ТС", "year": "Год выпуска ТС",
        }
    if any(name not in headers for name in keys.values()):
        raise ValueError("Unexpected taxi workbook headers")
    records = []
    for raw in rows[1:]:
        row = workbook_row(raw, strings)
        get = {key: row.get(headers[name], "") for key, name in keys.items()}
        number = re.sub(r"\.0$", "", get["number"])
        plate = re.sub(r"\s+", "", get["plate"].upper()).translate(LETTERS)
        if not re.fullmatch(NUMBER, number) or not re.fullmatch(PLATE, plate):
            continue
        try:
            added = regional_date(get["date"])
        except (ValueError, OverflowError):
            continue
        if added > snapshot:
            continue
        entry = {"number": number, "plate": plate, "addedOn": added.isoformat()}
        vin = get.get("vin", "").upper()
        if re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", vin) and re.search(r"[A-Z]", vin) and re.search(r"\d", vin):
            entry["vin"] = vin
        label = " ".join(f"{get['make']} {get.get('model', '')}".split())
        if re.fullmatch(VEHICLE_LABEL, label):
            entry["vehicleName"] = label
            if re.fullmatch(r"(?:19|20)\d{2}", get["year"]):
                entry["vehicleName"] += " · " + get["year"]
        records.append(entry)
    if not records:
        raise ValueError("No vehicle records in taxi workbook")
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("snapshot", type=date.fromisoformat)
    parser.add_argument("output", type=Path)
    parser.add_argument("--region", choices=("lipetsk", "spb", "bashkiria", "tatarstan", "crimea"), default="lipetsk")
    args = parser.parse_args()
    records = extract(args.workbook, args.snapshot) if args.region == "lipetsk" else extract_regional(args.workbook, args.snapshot, args.region)
    payload = {"snapshotOn": args.snapshot.isoformat(), "region": args.region, "records": records}
    with args.output.open("x", encoding="utf-8", newline="\n") as output:
        json.dump(payload, output, ensure_ascii=False, separators=(",", ":"))
    print(f"Taxi registry cards: {len(records)}")


if __name__ == "__main__":
    main()
