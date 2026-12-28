"""Compare fixed glossary title pairs in a Search Console comparison export."""
import argparse
import csv
import io
import json
import zipfile
from pathlib import Path

PAIRS = Path(__file__).resolve().parents[1] / "lib/glossary/title-pairs.json"


def pages_csv(path):
    if not zipfile.is_zipfile(path):
        return path.read_text(encoding="utf-8-sig")
    with zipfile.ZipFile(path) as archive:
        for name in archive.namelist():
            if Path(name).name.lower() in {"pages.csv", "seiten.csv"}:
                return archive.read(name).decode("utf-8-sig")
    raise SystemExit("Im ZIP fehlt Pages.csv oder Seiten.csv.")


def read_pages(path, lang):
    raw = pages_csv(path)
    delimiter = ";" if raw.splitlines()[0].count(";") == 8 else ","
    header, *rows = csv.reader(io.StringIO(raw), delimiter=delimiter)
    if len(header) != 9 or not all("position" in col.lower() for col in header[7:]):
        raise SystemExit("Bitte den Zeitvergleich mit Klicks, Impressionen, CTR und Position exportieren.")
    prefix = f"https://www.synthszr.com/{lang}/glossary/"
    pages = {}
    for row in rows:
        if not row or not row[0].startswith(prefix):
            continue
        # GSC puts the selected period first and its baseline second.
        pages[row[0][len(prefix):]] = [
            (int(row[1+i]), int(row[3+i]), float(row[7+i].replace(",", ".") or 0))
            for i in [1, 0]
        ]
    print(f"{lang.upper()}  {header[2]}  →  {header[1]}")
    return pages


def compare(path, lang):
    pairs = json.loads(PAIRS.read_text())[lang]
    pages = read_pages(path, lang)
    # Missing/zero-impression rows cannot supply a CTR. Drop the whole pair.
    complete = [pair for pair in pairs if all(
        slug in pages and all(impressions for _, impressions, _ in pages[slug])
        for slug in pair
    )]
    if not complete:
        raise SystemExit("Keine vollständigen Paare. Beide Titelgruppen derselben Sprache exportieren.")
    print(f"{len(complete)} von {len(pairs)} Paaren mit Impressionen in beiden Zeiträumen")
    changes = []
    for arm, name in enumerate(["Aktuell", "Früher"]):
        ctr = []
        for period in [0, 1]:
            values = [pages[pair[arm]][period] for pair in complete]
            clicks = sum(c for c, _, _ in values)
            impressions = sum(i for _, i, _ in values)
            pos = sum(i * p for _, i, p in values) / impressions
            ctr.append(100 * clicks / impressions)
            label = "Basis" if not period else "Test "
            print(f"{name:8} {label}  {clicks:5} Klicks  {impressions:8} Impr.  "
                  f"CTR {ctr[-1]:.3f} %  Position {pos:.2f}")
        changes.append(ctr[1] - ctr[0])
    print(f"CTR-Änderung früheres Muster abzüglich Kontrollgruppe  "
          f"{changes[1] - changes[0]:+.3f} Prozentpunkte")
    if len(complete) < len(pairs):
        print("Unvollständige Paare ausgeschlossen. Fehlende URLs und Exportgrenze prüfen.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lang", choices=["de", "en"])
    parser.add_argument("export", type=Path)
    args = parser.parse_args()
    compare(args.export, args.lang)
