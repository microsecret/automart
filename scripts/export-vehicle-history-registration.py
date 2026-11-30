"""Export registration periods or odometer readings from public auction attachments."""

import argparse
from datetime import date
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote

import pymupdf

URL = re.compile(
    r"https://(?:atctrade\.ru/files/download/\d{1,15}/(?:[A-Za-z0-9_.-]|%[A-Fa-f0-9]{2})+"
    r"|nistp\.ru/files/\d{1,15}/\d{1,15}"
    r"|bankrupt\.centerr\.ru/(?:login|public)/attachments/file/\d{1,15}/(?:[A-Za-z0-9_.-]|%[A-Fa-f0-9]{2})+)\.pdf"
)
VIN = re.compile(r"[A-HJ-NPR-Z0-9]{17}")
NIS_INSPECTION_URL = re.compile(r"https://nistp\.ru/files/com/PH/upload/\d{1,4}/\d{1,4}/\d{1,15}\.pdf")
PLATE = r"[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}\d{2,3}"
DAMAGE_PARTS = {
    "Бампер пер": "front-bumper", "Бампер зад": "rear-bumper", "Капот": "hood",
    "Крыло пер лев": "front-left-fender", "Крыло пер прав": "front-right-fender",
    "Крыло зад лев": "rear-left-fender", "Крыло зад прав": "rear-right-fender",
    "Дверь пер лев": "front-left-door", "Дверь пер прав": "front-right-door",
    "Дверь зад лев": "rear-left-door", "Дверь зад прав": "rear-right-door",
}
HEADING = "Периоды владения транспортным средством"
MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()
PERIOD = re.compile(r"[сc]\s+(\d{2}\.\d{2}\.\d{4})\s+по\s+(\d{2}\.\d{2}\.\d{4}|настоящее время)\s*:\s*(физическое лицо|юридическое лицо)", re.I)
MAX_BYTES = 12 * 1024 * 1024


def download_attachment(href, proxy):
    config = f"url = {json.dumps(href)}\nproxy = {json.dumps(proxy)}\n"
    result = subprocess.run(
        ["curl.exe" if os.name == "nt" else "curl", "--disable", "--config", "-", "--silent", "--fail",
         "--proto", "=https", "--noproxy", "", "--max-time", "15", "--connect-timeout", "5",
         "--max-filesize", str(MAX_BYTES), "--header", "Accept: application/pdf",
         "--write-out", "\n%{http_code}"],
        input=config.encode(), capture_output=True, timeout=16,
    )
    body, separator, status = result.stdout.rpartition(b"\n")
    if result.returncode or not separator or not re.fullmatch(rb"2\d\d", status):
        raise ValueError("Could not read the public PDF through the configured proxy")
    return body


def iso_russian(value):
    day, month, year = map(int, value.split("."))
    return date(year, month, day).isoformat()


def snapshot(raw, href):
    with pymupdf.open(stream=raw, filetype="pdf") as document:
        if document.needs_pass or document.page_count > 120:
            raise ValueError("PDF is encrypted or exceeds page limit")
        text = "\n".join(page.get_text(sort=True) for page in document)
    lines = [" ".join(line.split()) for line in text.splitlines() if line.strip()]
    results = []
    for heading, line in enumerate(lines):
        if line != HEADING:
            continue
        start = max(0, heading - 8)
        timestamp = next((
            re.search(r"Проверка проведена (\d{1,2}) ([а-я]+) (\d{4})\s*г\.", candidate, re.I)
            for candidate in reversed(lines[start:heading])
            if "Проверка проведена" in candidate
        ), None)
        if not timestamp or timestamp[2].lower() not in MONTHS:
            continue
        observed = date(int(timestamp[3]), MONTHS.index(timestamp[2].lower()) + 1, int(timestamp[1])).isoformat()
        end = next((i for i in range(heading + 1, min(len(lines), heading + 170))
                    if lines[i].startswith("Проверка на участие в дорожно-транспортных происшествиях")), None)
        if end is None:
            continue
        section = lines[heading + 1:end]
        values = {}
        for index, row in enumerate(section[:-1]):
            if ":" in row and len(row) <= 100:
                label, remainder = row.split(":", 1)
                values.setdefault(label.strip(), remainder.strip() or section[index + 1])
        heading_text = " ".join(lines[max(0, heading - 30):heading])
        report_vin = re.search(r"Результаты проверок по ([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])", heading_text)
        vin = values.get("Идентификационный номер (VIN)", "")
        if not report_vin or not VIN.fullmatch(vin) or report_vin[1] != vin:
            continue
        periods = []
        for match in PERIOD.finditer(" ".join(section)):
            from_date = iso_russian(match[1])
            to_date = None if match[2].lower() == "настоящее время" else iso_russian(match[2])
            if from_date <= observed and (to_date is None or from_date <= to_date <= observed):
                periods.append({"from": from_date, "to": to_date, "personType": match[3].capitalize()})
        if not periods:
            continue
        fields = ("Марка и(или) модель", "Год выпуска", "Цвет кузова (кабины)", "Рабочий объем (см³)")
        vehicle = {key: values[name] for key, name in zip(("model", "year", "color", "engineVolume"), fields) if name in values}
        power = values.get("Мощность (кВт/л.с.)", "").partition("/")[2].strip()
        if power:
            vehicle["powerHp"] = power
        if values.get("Статус записи", "").lower() == "действующая":
            vehicle["recordStatus"] = "действующая"
        results.append({"vin": vin, "href": href, "observedOn": observed, "vehicle": vehicle, "periods": periods})
    if len(results) != 1:
        raise ValueError("Registration section does not identify exactly one car")
    return results[0]


def inspection(raw, href):
    results = []
    with pymupdf.open(stream=raw, filetype="pdf") as document:
        if document.needs_pass or document.page_count > 120:
            raise ValueError("PDF is encrypted or exceeds page limit")
        for page in document:
            raw_lines = page.get_text(sort=True).splitlines()
            lines = [" ".join(line.split()) for line in raw_lines]
            if sum(line.startswith("Акт осмотра транспортного средства №") for line in lines) != 1:
                continue
            dates = [m[1] for line in lines if (m := re.fullmatch(
                r"Дата осмотра \(составления акта осмотра\) (\d{2}\.\d{2}\.\d{4})\.?", line
            ))]
            plates = [m[1] for line in lines if (m := re.match(
                rf"Гос\. регистрационный знак: ({PLATE})(?=\s|$)", line
            ))]
            vins = [m[1] for line in lines if (m := re.fullmatch(
                rf"VIN ({VIN.pattern}) Соответствует регистрационным документам", line
            ))]
            readings = [int(m[1].replace(" ", "")) for line in lines if (m := re.fullmatch(
                r"Пробег ТС по одометру: ([\d ]{1,10}) км", line
            ))]
            if len(dates) != 1 or len(plates) != 1 or len(vins) != 1 or len(readings) != 1:
                continue
            observed = iso_russian(dates[0])
            if observed <= date.today().isoformat() and 0 <= readings[0] <= 9_999_999:
                parts = set()
                table = next((i for i, line in enumerate(lines) if "Характеристика повреждений" in line), None)
                if table is not None:
                    for line in raw_lines[table + 1:]:
                        match = re.match(
                            r"^\s*\d{1,2}\s+([^\d]+?)\s{2,}(?:глубок|скол|царапин|задир|небольшая вмятин|неоригинальная деталь[^\n]*коррози)",
                            line, re.I)
                        if match and match[1] in DAMAGE_PARTS:
                            parts.add(DAMAGE_PARTS[match[1]])
                results.append({"source": "nis_inspection", "vin": vins[0], "plate": plates[0],
                                "url": href + f"#page={page.number + 1}", "indexedOn": date.today().isoformat(),
                                "inspectedOn": observed, "vehicle": {"mileage": readings[0]},
                                **({"damagedParts": sorted(parts)} if parts else {})})
    if len(results) != 1:
        raise ValueError("Attachment does not contain exactly one supported vehicle inspection")
    return results[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inspection", action="store_true")
    parser.add_argument("output", type=Path)
    parser.add_argument("urls", nargs="+")
    paths = parser.parse_args()
    entries = []
    proxy = os.getenv("VEHICLE_HISTORY_IMPORT_PROXY", "").strip()
    if not re.fullmatch(r"(?:https?|socks5h?)://[^\s/?#]+:\d+/?", proxy):
        parser.error("Set VEHICLE_HISTORY_IMPORT_PROXY to an HTTP CONNECT or SOCKS5 proxy")
    for href in dict.fromkeys(paths.urls):
        url_pattern = NIS_INSPECTION_URL if paths.inspection else URL
        if not url_pattern.fullmatch(href) or any(c in unquote(href.rsplit("/", 1)[1]) for c in "/\\"):
            raise ValueError("Use a supported public auction attachment URL")
        raw = download_attachment(href, proxy)
        if len(raw) > MAX_BYTES or not raw.startswith(b"%PDF-"):
            raise ValueError("Attachment is not a supported PDF")
        entries.append(inspection(raw, href) if paths.inspection else snapshot(raw, href))
    with paths.output.open("x", encoding="utf-8") as output:
        json.dump(entries, output, ensure_ascii=False, separators=(",", ":"))
    print(f"Exported {len(entries)} public vehicle documents")


if __name__ == "__main__":
    main()
