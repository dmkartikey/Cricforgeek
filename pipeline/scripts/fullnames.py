"""Nightly: full names for search.

Cricsheet's register only has short names ("V Kohli"). Wikidata links each ESPNcricinfo player id (P2697) to the
player's full name and common aliases ("Virat Kohli"). This adds them to search.json as a 10th field per player:
"Virat Kohli|<alias>|...". The name to print is first; nicknames stay afterwards so they still match a search.
Names are cached, so a Wikidata outage keeps the last good set.
Usage: python fullnames.py <people.csv> <out data dir> <cache dir>
"""
import csv, json, os, sys, time, urllib.parse, urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from cricforgeek.fullnames import display_name, remember_names, search_aliases

people_csv, out, cache = sys.argv[1:4]
os.makedirs(cache, exist_ok=True)
cache_file = f"{cache}/names.json"
UA = {"User-Agent": "cricforgeek-names/1.0 (https://cricforgeek.site)"}

ci = {}
for p in csv.DictReader(open(people_csv, encoding="utf-8")):
    for k in ("key_cricinfo", "key_cricinfo_2", "key_cricinfo_3"):
        if p.get(k):
            ci[p[k]] = p["identifier"]

names = json.load(open(cache_file)) if os.path.exists(cache_file) else {}
# Ask Wikidata in batches of 300 ESPNcricinfo ids. One query for every cricketer is too big: Wikidata cuts it off and
# thousands of players (Tendulkar and Dhoni among them) came back with no name. Names found on earlier nights are kept.
want = sorted(ci)
fresh, failed = {}, 0
for i in range(0, len(want), 300):
    vals = " ".join('"' + k.replace('"', "") + '"' for k in want[i:i + 300])
    # English names, or Wikidata's newer "mul" (all languages) names, which have replaced English ones on many
    # famous players (Tendulkar, Dhoni); English first when both exist
    q = f"""SELECT ?ci ?label ?alt WHERE {{ VALUES ?ci {{ {vals} }} ?p wdt:P2697 ?ci .
           OPTIONAL {{ ?p rdfs:label ?en . FILTER(lang(?en) = "en") }} OPTIONAL {{ ?p rdfs:label ?mul . FILTER(lang(?mul) = "mul") }}
           BIND(COALESCE(?en, ?mul) AS ?label) FILTER(BOUND(?label))
           OPTIONAL {{ ?p skos:altLabel ?alt . FILTER(lang(?alt) IN ("en", "mul")) }} }}"""
    try:
        req = urllib.request.Request("https://query.wikidata.org/sparql", data=urllib.parse.urlencode({"query": q, "format": "json"}).encode(),
                                     headers={**UA, "Content-Type": "application/x-www-form-urlencoded"})
        rows = json.loads(urllib.request.urlopen(req, timeout=90).read())["results"]["bindings"]
    except Exception as e:
        failed += 1
        if failed >= 8:
            print(f"wikidata keeps failing ({type(e).__name__}); stopping early, keeping cached names")
            break
        continue
    for bnd in rows:
        pid = ci.get(bnd["ci"]["value"])
        if not pid:
            continue
        lst = fresh.setdefault(pid, [])
        remember_names(lst, bnd.get("label", {}).get("value", ""), bnd.get("alt", {}).get("value", ""))
    time.sleep(0.5)
names.update(fresh)  # the full list: trimming to six before picking a display name used to drop "Mahendra Singh Dhoni"
print(f"wikidata: {len(fresh)} players with names tonight ({failed} batches failed); {len(names)} with names in all")
# Keep tonight's fetch even if writing search.json fails. Six names, label first; the ordered set replaces this below.
json.dump({k: [x for x in v if x][:6] for k, v in names.items()}, open(cache_file, "w"))

path = f"{out}/search.json"
idx = json.load(open(path))
n = 0
disp = {}
used = set()
for p in idx["players"]:
    raw = names.get(p[0], [])
    # Chosen from the full alias list, not the first six SPARQL rows: a nickname used to sort ahead of the real name.
    shown = display_name(p[1], raw)
    if shown:
        disp[p[0]] = shown
    field = search_aliases(p[1], raw)
    while len(p) < 9:
        p.append(None)
    p[9:] = [field]
    n += bool(field)
    if field:
        names[p[0]] = field.split("|")
    used.add(p[0])
for pid, lst in list(names.items()):
    if pid not in used:
        names[pid] = [x for x in lst if x][:6]
json.dump(names, open(cache_file, "w"))
json.dump(idx, open(path, "w"), separators=(",", ":"), ensure_ascii=False)
print(f"full names added for {n} of {len(idx['players'])} players")

# Everyday names for profile pages, titles and prerender ("Virat Kohli" for "V Kohli"). Same choice as search.
json.dump(disp, open(f"{out}/names.json", "w"), separators=(",", ":"), ensure_ascii=False)
# 16 small pieces by the first character of the id, so a page fetches only the names it shows (about 5 KB each)
os.makedirs(f"{out}/names", exist_ok=True)
for h in "0123456789abcdef":
    json.dump({k: v for k, v in disp.items() if k[0] == h}, open(f"{out}/names/{h}.json", "w"), separators=(",", ":"), ensure_ascii=False)
print(f"display names: {len(disp)} players shown by full name")
