"""Which of a player's Wikidata names is shown, and which are only for search.

The label is the common name ("Virat Kohli", "Rashid Khan"). altLabel mixes written-out
names ("Mahendra Singh Dhoni") with nicknames ("Thala", "Old Child", "Lala"). Search
keeps the nicknames, so typing one still finds the player. Nothing on the site uses a
nickname as the name it prints.
"""
import re
import unicodedata

# How many names search.json keeps per player. The one to print is always first.
KEEP = 6
# Long enough for "Abraham Benjamin de Villiers", short of a formal string such as
# "Sahibzada Mohammad Shahid Khan Afridi".
MAX_DISPLAY = 32


def _fold(name):
    s = unicodedata.normalize("NFD", name.lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _tokens(name):
    return [t for t in _fold(name).split() if t]


def _surname(name):
    t = _tokens(name)
    return t[-1] if t else ""


def _initials(register):
    """True when the scorecard leads with initials ("V Kohli", "MS Dhoni") or is a single word."""
    parts = register.split()
    if len(parts) < 2:
        return True
    return bool(re.fullmatch(r"[A-Z]{1,4}", parts[0].replace(".", "")))


def _qid(value):
    return len(value) > 1 and value[0] == "Q" and value[1:].isdigit()


def add_names(lst, *values):
    """Append names. Wikidata ids ("Q470774") are skipped; a real name starting with Q is kept."""
    for value in values:
        v = (value or "").strip()
        if v and v not in lst and len(v) <= 60 and not _qid(v):
            lst.append(v)


def remember_names(lst, label, alt):
    """Record one SPARQL row. The label is the common name and always leads, whichever row arrives first."""
    label = (label or "").strip()
    if label and len(label) <= 60 and not _qid(label):
        if label in lst:
            lst.remove(label)
        lst.insert(0, label)
    add_names(lst, alt)


def _plain(alias, register):
    return bool(alias) and "(" not in alias and " " in alias and len(alias) <= 40 and _fold(alias) != _fold(register)


def display_name(register, names):
    """The name to print instead of the scorecard name, or '' when the scorecard name is already right.

    `names` is the Wikidata label first, then aliases, on a fresh fetch. Older search rows lead with a
    nickname ("Thala|MSD|Mahendra Singh Dhoni"); those still resolve to the written-out name.
    A nickname fails the test: it is one word, or it does not share the scorecard's surname.
    """
    names = [n.strip() for n in names if n and str(n).strip()]
    if not names or not register:
        return ""
    # "V Kohli" -> the label "Virat Kohli", and "AC Jayangani" -> "Chamari Atapattu" even when the
    # surname is spelled differently. A one-word nickname in front ("Thala") does not qualify.
    if _initials(register) and _plain(names[0], register):
        return names[0]
    reg = register.strip()
    for n in names:
        if not _plain(n, register) or len(n) > MAX_DISPLAY:
            continue
        if _surname(n) != _surname(register):
            continue
        # same length or shorter is a spelling fragment or a copy, not a fuller name
        if len(n) <= len(reg):
            continue
        return n
    return ""


def search_aliases(register, names, limit=KEEP):
    """Pipe-joined names for search. The name to print leads; nicknames follow so they still match."""
    names = [n.strip() for n in names if n and str(n).strip()]
    if not names:
        return ""
    shown = display_name(register, names)
    # No better name than the scorecard: still lead with the Wikidata label, which is that name.
    # Dropping it (it duplicates the scorecard) used to leave "Thala" or "Old Child" in front.
    head = shown or names[0]
    out = [head]
    for n in names:
        if len(out) >= limit:
            break
        if n.lower() == head.lower():
            continue
        # the scorecard itself adds nothing to search once a fuller name is in front
        if shown and n.lower() == register.lower():
            continue
        if n not in out:
            out.append(n)
    return "|".join(out[:limit])


def photo_query_name(register, names):
    """A name worth searching Wikimedia for. Nicknames ("Mr. Cool", "Old Child") are not."""
    shown = display_name(register, names)
    if shown:
        return shown
    for n in names:
        n = (n or "").strip()
        if "(" in n or " " not in n or re.match(r"^[A-Z]{1,4} ", n):
            continue
        if register and (_surname(n) == _surname(register) or _fold(n) == _fold(register)):
            return n
    return ""
