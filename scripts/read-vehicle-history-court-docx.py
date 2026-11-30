"""Read bounded text paragraphs from a court DOCX without extracting files."""

import io
import json
import re
import sys
import xml.etree.ElementTree as xml
from zipfile import ZipFile

archive_limit = 384 * 1024
xml_limit = 2 * 1024 * 1024
word = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def paragraph_text(paragraph):
    parts = []
    pending = list(reversed(paragraph))
    while pending:
        node = pending.pop()
        if node.tag in (f"{word}p", f"{word}del", f"{word}moveFrom"):
            continue
        if node.tag == f"{word}r":
            properties = node.find(f"{word}rPr")
            if properties is not None and any(properties.find(f"{word}{style}") is not None for style in ("vanish", "webHidden")):
                continue
        if node.tag == f"{word}t":
            parts.append(node.text or "")
        elif node.tag in (f"{word}tab", f"{word}br", f"{word}cr"):
            parts.append(" ")
        else:
            pending.extend(reversed(node))
    return " ".join("".join(parts).split())


def read_paragraphs(data):
    if len(data) > archive_limit or not data.startswith(b"PK\x03\x04"):
        raise ValueError("Invalid document")
    with ZipFile(io.BytesIO(data)) as archive:
        matches = [item for item in archive.infolist() if item.filename == "word/document.xml"]
        if len(matches) != 1 or matches[0].file_size > xml_limit:
            raise ValueError("Invalid document part")
        with archive.open(matches[0]) as part:
            content = part.read(xml_limit + 1).decode("utf-8-sig")
    if len(content) > xml_limit or "\x00" in content or re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", content, re.I):
        raise ValueError("Invalid document XML")
    body = xml.fromstring(content).find(f"{word}body")
    if body is None:
        raise ValueError("Missing document body")
    return [text for paragraph in body.iter(f"{word}p") if (text := paragraph_text(paragraph))]


if __name__ == "__main__":
    sys.stdout.buffer.write(json.dumps(read_paragraphs(sys.stdin.buffer.read(archive_limit + 1)), ensure_ascii=False).encode("utf-8"))
