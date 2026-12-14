"""SPOCKLY: zeigt Daten in der App an – als Tabelle, auf der Karte oder als Zeitverlauf.

Die Blöcke "zeige …" werden zu diesen Funktionen. Sie schicken die Tabelle an
die App, die sie dann zeichnet; an den Daten ändern sie nichts.
"""
import json
import re

import pandas as pd

import spockly_app  # von der App bereitgestellt: nimmt die Daten entgegen

# So viele Zeilen gehen höchstens an die App (die Daten selbst bleiben ganz).
HOECHSTENS = 50_000


def _paket(daten):
    """Die Tabelle als Text (JSON), den die App lesen kann."""
    if not isinstance(daten, pd.DataFrame):
        raise TypeError(
            "Das ist noch keine Tabelle. Mach zuerst mit „mache eine Tabelle aus …“ eine Tabelle daraus."
        )
    teil = daten.head(HOECHSTENS)
    return json.dumps(
        {
            "spalten": [str(spalte) for spalte in teil.columns],
            "typen": {str(spalte): str(typ) for spalte, typ in teil.dtypes.items()},
            "zeilen": json.loads(teil.to_json(orient="values", date_format="iso", default_handler=str)),
            "anzahl": len(daten),
        }
    )


def in_teile(wert):
    """Ein Wert als Liste seiner Teile, für „teile die Spalte … auf“.

    Eine Liste wie [7.62, 51.96] bleibt, wie sie ist. Text wird getrennt: am
    Semikolon, wenn eins darin steht ("51,96; 7,62"), sonst am Komma
    ("51.96, 7.62"). Teile, die wie Zahlen aussehen, werden Zahlen.
    """
    if not isinstance(wert, str):
        return wert
    teile = wert.split(";") if ";" in wert else wert.split(",")
    return [_zahl_oder_text(teil.strip()) for teil in teile]


def zeitabschnitt(zeit, je):
    """Jede Zeit als Anfang ihres Abschnitts, für „fasse zusammen: … je Tag in …“.

    je: "stunde" (10:47 → 10:00), "tag" (→ 00:00 Uhr), "woche" (→ Montag) oder
    "monat" (→ der 1.). Zeilen mit demselben Anfang fallen dann in eine Gruppe.
    Die Zeiten sind in UTC, wie bei „mach aus … ein Datum“.
    """
    tag = zeit.dt.floor("D")
    if je == "stunde":
        return zeit.dt.floor("h")
    if je == "woche":
        return tag - pd.to_timedelta(tag.dt.weekday, unit="D")
    if je == "monat":
        return tag - pd.to_timedelta(tag.dt.day - 1, unit="D")
    return tag


def liste_in(daten):
    """Die Liste in übersetzten JSON-Daten, aus der „mache eine Tabelle aus der Liste“ die Zeilen macht.

    Meist sind die Daten schon eine Liste. Manche Webseiten packen die Liste in
    einen Eintrag mit weiteren Angaben, z. B. {"count": 126, "results": [...]}:
    dann zählt die Liste darin. GeoJSON bleibt, wie es ist – dafür gibt es
    „mache eine Tabelle aus GeoJSON“.
    """
    if isinstance(daten, dict) and daten.get("type") != "FeatureCollection":
        listen = [wert for wert in daten.values() if isinstance(wert, list) and wert and all(isinstance(eintrag, dict) for eintrag in wert)]
        if len(listen) == 1:
            return listen[0]
    return daten


def letzte_messung(station):
    """Wann eine Station der openSenseMap zuletzt gemessen hat: die neueste Messung ihrer Sensoren.

    Ihre eigene Angabe dazu (lastMeasurementAt) bleibt in der neuen openSenseMap oft stehen.
    """
    zeiten = [(sensor.get("lastMeasurement") or {}).get("createdAt") for sensor in station.get("sensors") or []]
    return max((zeit for zeit in zeiten if zeit), default=None)


def messwerte_aus(antwort):
    """Die Messungen eines Sensors der openSenseMap als Tabelle: wann (createdAt, als Text) und welcher Wert (value)."""
    tabelle = pd.DataFrame(antwort, columns=["time", "value"]).rename(columns={"time": "createdAt"})
    zeiten = pd.to_datetime(tabelle["createdAt"], format="ISO8601", utc=True)
    tabelle["createdAt"] = [zeit.isoformat(timespec="milliseconds").replace("+00:00", "Z") for zeit in zeiten]
    return tabelle


def _zahl_oder_text(teil):
    try:
        return float(teil.replace(",", "."))
    except ValueError:
        return teil


def _pruefe_spalten(daten, *spalten):
    fehlen = [spalte for spalte in spalten if spalte and spalte not in daten.columns]
    if fehlen:
        raise KeyError(f"Diese Spalte gibt es nicht: {', '.join(fehlen)}. Vorhanden: {', '.join(map(str, daten.columns))}")


def _leer(daten):
    """Eine Tabelle ohne Zeilen: Die App zeigt dann, dass sie leer ist (und warum), statt eines Fehlers zu fehlenden Spalten."""
    return isinstance(daten, pd.DataFrame) and len(daten) == 0


def zeige_tabelle(daten, titel=""):
    """Zeigt die Tabelle in der App."""
    spockly_app.zeige("tabelle", titel, _paket(daten), "{}")


def _wenn_da(daten, spalte, sonst):
    """Eine Spalte, die man auch weglassen kann: fehlt sie, gibt es einen Hinweis statt eines Fehlers."""
    if spalte and isinstance(daten, pd.DataFrame) and spalte not in daten.columns:
        hinweis(f"Die Spalte „{spalte}“ gibt es hier nicht, {sonst} Vorhanden: {', '.join(map(str, daten.columns))}")
        return None
    return spalte


def zeige_karte(daten, breite=None, laenge=None, farbe=None, titel="", form=None, info=None):
    """Zeigt jede Zeile auf der Karte, gefärbt nach einer Spalte.

    Die Lage kommt aus zwei Spalten (breite, laenge: ein Punkt je Zeile) oder
    aus einer Spalte mit ganzen Formen (form: Punkt, Linie oder Fläche, wie in GeoJSON).
    info: die Spalten, die man sieht, wenn man mit der Maus über einen Ort fährt.
    """
    if _leer(daten):
        spockly_app.zeige("karte", titel, _paket(daten), "{}")
        return
    if form:
        _pruefe_spalten(daten, form)
    else:
        _pruefe_spalten(daten, breite, laenge)
    farbe = _wenn_da(daten, farbe, f"darum haben auf der Karte „{titel}“ alle eine Farbe. Wähl bei „Farbe nach“ eine andere Spalte.")
    info = [spalte for spalte in (info or []) if _wenn_da(daten, spalte, f"darum fehlt sie beim Darüberfahren mit der Maus auf der Karte „{titel}“.")]
    optionen = {"breite": breite, "laenge": laenge, "form": form, "farbe": farbe, "info": info}
    spockly_app.zeige("karte", titel, _paket(daten), json.dumps(optionen))


def zeige_zeitverlauf(daten, zeit, wert, je=None, titel=""):
    """Zeigt, wie sich ein Wert mit der Zeit ändert – eine Linie je Gruppe."""
    if _leer(daten):
        spockly_app.zeige("zeitverlauf", titel, _paket(daten), "{}")
        return
    _pruefe_spalten(daten, zeit, wert)
    je = _wenn_da(daten, je, f"darum zeigt der Zeitverlauf „{titel}“ eine Linie für alle Zeilen. Wähl bei „eine Linie je“ eine andere Spalte.")
    # Verschiedene Messgrößen (z. B. PM10 und Temperatur) bekommen je ein eigenes Diagramm mit eigener Achse.
    optionen = {"zeit": zeit, "wert": wert, "je": je, "groessen": messgroessen(daten, je), "gemischt": gemischte_groessen(daten, je)}
    spockly_app.zeige("zeitverlauf", titel, _paket(daten), json.dumps(optionen))


def hole_text(adresse):
    """Holt den Text von einer Webadresse, z. B. eine CSV-, JSON- oder GeoJSON-Datei.

    Wie der Browser: Die Webseite muss erlauben, dass andere Seiten ihre Daten
    laden. Sonst kommt keine Antwort, genauso wie bei einer falschen Adresse.
    """
    from js import XMLHttpRequest  # die Anfrage des Browsers

    anfrage = XMLHttpRequest.new()
    anfrage.open("GET", adresse, False)
    try:
        anfrage.send()
    except Exception:
        raise ConnectionError(f"Keine Antwort von {adresse}") from None
    if anfrage.status >= 400:
        raise ConnectionError(f"Antwort {anfrage.status} von {adresse}")
    return str(anfrage.responseText)


def hinweis(text):
    """Zeigt einen Hinweis über den Ergebnissen, z. B. warum eine Tabelle leer ist."""
    spockly_app.hinweis(str(text))


_EINHEIT = re.compile(r"(^|[_.])(unit|einheit)$", re.IGNORECASE)
_MESSGROESSE = re.compile(r"(^|[_.])(title|titel|unit|einheit|phenomenon|sensortype|messgroesse|messgröße)$", re.IGNORECASE)


def messgroessen(daten, je):
    """Ob „eine Linie je …“ verschiedene Messgrößen trennt, und mit welcher Einheit.

    PM10 in µg/m³, Temperatur in °C und Luftfeuchte in % passen nicht auf eine
    Achse. Gibt dann {Gruppe: Einheit} zurück ("" wenn die Einheit nicht in den
    Daten steht), sonst None: Stationen, die dasselbe messen, bleiben Linien
    auf einer Achse.

    Steht eine Spalte mit Einheiten in den Daten (z. B. sensor_unit), zählt sie:
    PM10 und PM2.5 haben beide µg/m³ und dürfen auf eine Achse. Sonst zählt der
    Name der Spalte (z. B. sensor_title: der Name eines Sensors sagt, was er misst).
    """
    if not je or not isinstance(daten, pd.DataFrame) or je not in daten.columns:
        return None
    gruppen = [str(g) for g in daten[je].dropna().unique()]
    if len(gruppen) < 2:
        return None
    if _EINHEIT.search(str(je)):
        return {g: g for g in gruppen}
    einheit = next((s for s in daten.columns if s != je and _EINHEIT.search(str(s))), None)
    if einheit is not None:
        paare = daten[[je, einheit]].dropna().drop_duplicates(subset=[je])
        einheiten = {str(g): str(e) for g, e in zip(paare[je], paare[einheit])}
        return einheiten if len(set(einheiten.values())) > 1 else None
    if _MESSGROESSE.search(str(je)):
        return {g: "" for g in gruppen}
    return None


def gemischte_groessen(daten, je):
    """Ob jede Linie selbst verschiedene Messgrößen mischt, z. B. eine Linie je Station über alle Sensoren.

    Gibt dann (Spalte, [Messgrößen]) zurück, sonst None: Die Spalte (Einheit, sonst
    z. B. sensor_title) hat mehr als einen Wert, und die Linien trennen sie nicht.
    """
    if not isinstance(daten, pd.DataFrame) or messgroessen(daten, je):
        return None
    spalten = [s for s in daten.columns if s != je]
    groesse = next((s for s in spalten if _EINHEIT.search(str(s))), None)
    if groesse is None:
        groesse = next((s for s in spalten if _MESSGROESSE.search(str(s))), None)
    if groesse is None:
        return None
    werte = [str(w) for w in daten[groesse].dropna().unique()]
    return (str(groesse), werte) if len(werte) > 1 else None


def merke(block, wert, je=False):
    """Für die App: wie die Daten nach einem Block aussehen (der Zwischenstand).

    Die App fügt diese Zeilen beim Ausführen nach jedem Schritt ein; im
    Python-Code, den du siehst, stehen sie nicht. An den Daten ändern sie nichts.
    """
    stand = _zwischenstand(wert)
    if je is not False:
        # Nach „zeige … als Zeitverlauf“, für den Rat an diesem Block: ob Messgrößen gemischt werden.
        mehr = {"groessen": messgroessen(wert, je), "gemischt": gemischte_groessen(wert, je)}
        mehr = {k: v for k, v in mehr.items() if v}
        if mehr:
            stand = json.dumps({**json.loads(stand), **mehr})
    spockly_app.merke(block, stand)


def _verschieden(daten):
    """Wie viele verschiedene Werte jede Spalte hat, in allen Zeilen (für die Auswahl „eine Linie je …“)."""
    anzahl = {}
    for spalte in daten.columns:
        try:
            anzahl[str(spalte)] = int(daten[spalte].nunique())
        except TypeError:  # Listen (z. B. Koordinaten) lassen sich nicht zählen
            pass
    return anzahl


def _zwischenstand(wert):
    if isinstance(wert, pd.DataFrame):
        kopf = wert.head(20)
        return json.dumps(
            {
                "art": "tabelle",
                "spalten": [str(spalte) for spalte in kopf.columns],
                "typen": {str(spalte): str(typ) for spalte, typ in kopf.dtypes.items()},
                "zeilen": json.loads(kopf.to_json(orient="values", date_format="iso", default_handler=str)),
                "anzahl": len(wert),
                "verschieden": _verschieden(wert),
            }
        )
    if isinstance(wert, str):
        return json.dumps({"art": "text", "text": wert[:3000], "anzahl": len(wert)})
    if isinstance(wert, (list, dict)):
        text = json.dumps(wert, ensure_ascii=False, indent=2, default=str)
        return json.dumps({"art": "json", "text": text[:3000], "anzahl": len(wert)})
    return json.dumps({"art": "anderes", "text": repr(wert)[:1000], "anzahl": None})
