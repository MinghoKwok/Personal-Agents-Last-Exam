"""Text extraction and amount parsing shared by the Task #129 verifier.

Copied from the Task #102 verifier (same amount rules): amounts are numbers with a "$",
thousands separators or two decimals; PDFs with a text layer are read page by page and line by
line, with text on one baseline of one page joined by " | ". Text on different pages is never
joined, even at the same height. Standard library only.
"""
import re
import zlib

# An amount is a number with a "$", thousands separators or two decimals: "$100,000", "100,000",
# "375.00". A bare integer ("2" in "box 2", "2025") is not an amount, except as a whole table cell.
MONEY = re.compile(r"(?<![\w.\-])(?<!\d,)(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\w\-]|[.,]\d)")
CELL_AMOUNT = re.compile(r"\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?")


def cents_in(text):
    return [int(a.replace(",", "")) * 100 + int(c or 0) for d, a, c in MONEY.findall(text) if d or c or "," in a]


def cell_cents(cell):
    m = CELL_AMOUNT.fullmatch(cell.strip())
    return [int(m.group(1).replace(",", "")) * 100 + int(m.group(2) or 0)] if m else cents_in(cell)


# Literal strings may contain balanced, unescaped parentheses (two levels handled).
PDF_TOKEN = re.compile(rb"\((?:\\.|[^\\()]|\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\))*\)|<[0-9A-Fa-f\s]*>|\[|\]|/[^\s/\[\]()<>{}%]+|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'\"*]+\d?|%[^\r\n]*")
PDF_NUM = re.compile(rb"[-+]?(?:\d+\.?\d*|\.\d+)")
PDF_ESC = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f"}


def pdf_string(tok):
    if tok[:1] == b"<":
        hexs = re.sub(rb"\s", b"", tok[1:-1])
        return bytes.fromhex((hexs + b"0" * (len(hexs) % 2)).decode()).decode("latin-1")
    raw = re.sub(rb"\\([0-7]{1,3}|.)", lambda m: bytes([int(m.group(1), 8) & 255]) if m.group(1)[:1].isdigit() else PDF_ESC.get(m.group(1), m.group(1)), tok[1:-1], flags=re.S)
    return raw.decode("latin-1")


PDF_OBJ = re.compile(rb"(?<![\d.])(\d+)\s+(\d+)\s+obj\b(.*?)\bendobj", re.S)
PDF_REF = re.compile(rb"(\d+)\s+\d+\s+R\b")
PDF_STREAM = re.compile(rb"stream\r?\n(.*?)endstream", re.S)


def inflate(chunk):
    try:
        return zlib.decompressobj().decompress(chunk) or chunk
    except zlib.error:
        return chunk


def pdf_streams(data):
    """Content streams in file order, inflated when Flate-compressed (what most PDF libraries write)."""
    for m in PDF_STREAM.finditer(data):
        chunk = inflate(m.group(1))
        if b"BT" in chunk:
            yield chunk


def pdf_pages(data):
    """Content streams grouped by page, in page-tree order: one list of streams per page.

    Follows /Root -> /Pages -> /Kids to each /Type /Page and its /Contents (one stream or an array).
    When the page tree cannot be read (for example page dictionaries inside compressed object
    streams), each text-bearing content stream is taken as its own page, so pages are still
    never merged."""
    objs = {}
    for m in PDF_OBJ.finditer(data):
        objs[int(m.group(1))] = m.group(3)          # a later definition (incremental update) wins

    def dict_part(body):
        return PDF_STREAM.split(body, maxsplit=1)[0] if b"stream" in body else body

    def refs(value):
        return [int(n) for n in PDF_REF.findall(value)]

    def entry(body, name):
        """The raw value of /name in a dictionary: a reference, or an array of references."""
        m = re.search(rb"/" + name + rb"(?![A-Za-z])\s*(\[[^\]]*\]|\d+\s+\d+\s+R)", dict_part(body))
        return m.group(1) if m else b""

    def is_type(body, name):
        return re.search(rb"/Type\s*/" + name + rb"(?![A-Za-z])", dict_part(body)) is not None

    roots = []
    for m in re.finditer(rb"/Root\s+(\d+)\s+\d+\s+R", data):
        roots = refs(entry(objs.get(int(m.group(1)), b""), b"Pages"))
    if not roots:
        roots = [n for n, b in objs.items() if is_type(b, b"Pages") and not entry(b, b"Parent")]
    pages, seen = [], set()

    def walk(n):
        if n in seen or n not in objs:
            return
        seen.add(n)
        body = objs[n]
        if is_type(body, b"Pages"):
            for k in refs(entry(body, b"Kids")):
                walk(k)
        elif is_type(body, b"Page"):
            streams = []
            for c in refs(entry(body, b"Contents")):
                cb = objs.get(c, b"")
                if b"stream" not in cb and cb.strip()[:1] == b"[":  # /Contents pointing at an array object
                    targets = [objs.get(t, b"") for t in refs(cb)]
                else:
                    targets = [cb]
                for t in targets:
                    sm = PDF_STREAM.search(t)
                    if sm:
                        streams.append(inflate(sm.group(1)))
            pages.append(streams)

    for r in roots:
        walk(r)
    if any(b"BT" in s for p in pages for s in p):
        return pages
    return [[s] for s in pdf_streams(data)]


def pdf_text(data):
    """Text layer as lines, page by page: on each page, text drawn on the same baseline is joined
    left to right, with " | " between separately placed pieces (so a label and its amount, or table
    cells, stay on one line). Pages follow each other in page order and are never joined: rows at
    the same height on two pages stay two lines. Handles Tj/TJ/'/" with Td/TD/Tm/T* positioning;
    enough for text written by common PDF libraries. Returns None when there is no text layer
    (for example a scan)."""
    out = [t for t in (page_text(streams) for streams in pdf_pages(data)) if t is not None]
    return "\n".join(out) if out else None


def page_text(streams):
    """One page's lines (see pdf_text), or None when the page has no text."""
    pieces = []  # (y, x, text)
    for chunk in streams:
        if b"BT" not in chunk:
            continue
        x = y = lead = 0.0
        stack, arr, moved = [], None, True
        for tok in PDF_TOKEN.findall(chunk):
            if tok[:1] == b"%":
                continue
            if tok == b"[":
                arr = []
                continue
            if tok == b"]":
                stack.append(arr or [])
                arr = None
                continue
            if arr is not None:
                arr.append(tok)
                continue
            if tok[:1] in (b"(", b"<", b"/") or PDF_NUM.fullmatch(tok):
                stack.append(tok)
                continue
            nums = [float(t) for t in stack if isinstance(t, bytes) and PDF_NUM.fullmatch(t)]
            text = None
            if tok == b"BT":
                x = y = 0.0
                moved = True
            elif tok in (b"Td", b"TD") and len(nums) >= 2:
                x, y = x + nums[-2], y + nums[-1]
                lead = -nums[-1] if tok == b"TD" else lead
                moved = True
            elif tok == b"Tm" and len(nums) >= 6:
                x, y = nums[-2], nums[-1]
                moved = True
            elif tok == b"TL" and nums:
                lead = nums[-1]
            elif tok == b"T*":
                y -= lead
                moved = True
            elif tok in (b"Tj", b"'", b'"') and stack and isinstance(stack[-1], bytes) and stack[-1][:1] in (b"(", b"<"):
                if tok != b"Tj":
                    y -= lead
                    moved = True
                text = pdf_string(stack[-1])
            elif tok == b"TJ" and stack and isinstance(stack[-1], list):
                text = "".join(pdf_string(t) if t[:1] in (b"(", b"<") else (" " if PDF_NUM.fullmatch(t) and float(t) < -200 else "") for t in stack[-1])
            if text is not None:
                if not moved and pieces:
                    pieces[-1][2] += text
                else:
                    pieces.append([y, x, text])
                moved = False
            stack = []
    if not pieces:
        return None
    rows = []
    for y, x, t in sorted(pieces, key=lambda p: (-p[0], p[1])):
        if rows and abs(rows[-1][0] - y) <= 2:
            rows[-1][1].append((x, t))
        else:
            rows.append([y, [(x, t)]])
    return "\n".join(" | ".join(t.strip() for _, t in sorted(cells) if t.strip()) for _, cells in rows)


def to_text(name, mime, data):
    if mime == "application/pdf" or name.lower().endswith(".pdf") or data[:5] == b"%PDF-":
        return pdf_text(data)
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None
