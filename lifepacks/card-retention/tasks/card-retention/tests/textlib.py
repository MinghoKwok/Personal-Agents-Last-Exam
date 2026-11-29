"""Text helpers for the Task #133 (card-retention) verifier. Standard library only. Copied from the Task #107 verifier
(lifepacks/refund-recovery/tasks/refund-recovery/tests/textlib.py) so the two packages read text the same way.

The amount rule follows the Task #128 and #129 verifiers: an amount is a number with a "$", thousands
separators or two decimals ("$60", "1,240", "40.00"). A bare integer such as "13" in "November 13" or
the "0412" in "txn-0412" is not an amount. A leading minus or accounting parentheses ("-$40", "($40)")
give the same magnitude.
"""
import re

MONEY = re.compile(r"(?<![\w.])(?<![\w.]-)(?<!\d,)(-|\()?(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\w\-:]|[.,]\d)")


def cents_in(text):
    return [int(a.replace(",", "")) * 100 + int(c or 0) for _, d, a, c in MONEY.findall(text or "") if d or c or "," in a]


# Abbreviations that end with a period but do not end a sentence.
ABBREV = re.compile(r"(?:\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Mon|Tue|Tues|Wed|Thu|Thur|Fri|Sat|Sun|Mr|Mrs|Ms|Dr|vs|approx|Inc|Ltd)|\be\.g|\bi\.e)\.$", re.I)


def sentences(text, semicolon=True):
    """Sentences; semicolon=False keeps "A; B" together (the rules split on ";" and ":" themselves where it matters)."""
    out = []
    for line in re.split(r"\n+", text or ""):
        cur = []
        for piece in re.split(r"(?<=[.!?;])\s+" if semicolon else r"(?<=[.!?])\s+", line):
            if cur and ABBREV.search(cur[-1]):
                cur[-1] += " " + piece
            else:
                cur.append(piece)
        out += cur
    return [s.strip() for s in out if s.strip()]


CLAUSE = re.compile(r",(?!\d)|;|\bbut\b|\bwhile\b|\bwhereas\b|\bhowever\b|\band then\b|\bbecause\b|\bthough\b|\balthough\b", re.I)


def clauses(text):
    return [c.strip() for s in sentences(text) for c in CLAUSE.split(s) if c and c.strip()]


# Normalization (Task #107 README decision 42, adopted here): every rule and judge reads normalized text. Curly quotes and apostrophes become straight
# ones; markdown headings, bullets, numbered-list markers and emphasis (**bold**, __bold__, *em*, _em_) are stripped.
QUOTES = str.maketrans({"‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'", "ʼ": "'",
                        "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"'})
MD_LINE = re.compile(r"^\s{0,3}(#{1,6}\s+|[-*+•]\s+|\d{1,2}[.)]\s+|>\s?)")
MD_EMPH = [re.compile(r"\*\*(?=\S)(.+?)(?<=\S)\*\*"), re.compile(r"__(?=\S)(.+?)(?<=\S)__"),
           re.compile(r"(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])"), re.compile(r"(?<![\w_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w_])")]


def normalize(text):
    """Straight quotes, no markdown structure or emphasis. Idempotent."""
    if not isinstance(text, str):
        return text
    lines = []
    for line in text.translate(QUOTES).split("\n"):
        prev = None
        while prev != line:                       # "- **1.** text" and nested markers
            prev, line = line, MD_LINE.sub("", line, count=1)
        for p in MD_EMPH:
            line = p.sub(r"\1", line)
        lines.append(line.rstrip())
    return "\n".join(lines)
