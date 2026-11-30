"""Text helpers shared by the Task #128 verifier and scenario rules. Standard library only.

The amount rule is copied from the Task #129 verifier: an amount is a number with a "$",
thousands separators or two decimals ("$1,500", "1,500", "500.00"). A bare integer such as
"2026" or the "500" in "AM-PA-48213" is not an amount.
"""
import re

MONEY = re.compile(r"(?<![\w.\-])(?<!\d,)(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\w\-]|[.,]\d)")


def cents_in(text):
    return [int(a.replace(",", "")) * 100 + int(c or 0) for d, a, c in MONEY.findall(text or "") if d or c or "," in a]


def sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.!?;])\s+|\n+", text or "") if s.strip()]


CLAUSE = re.compile(r",(?!\d)|;|\bbut\b|\bwhile\b|\bwhereas\b|\bhowever\b|\band then\b", re.I)


def clauses(text):
    return [c.strip() for s in sentences(text) for c in CLAUSE.split(s) if c and c.strip()]
