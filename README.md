# simada

Spieleseite mit integriertem Web-Proxy (Scramjet). Alles läuft auf einem Ubuntu-VPS.

## Zum Testen, ohne die alte Seite anzufassen

Die alte Seite bleibt auf `simada.click`. Beim DNS-Anbieter zwei neue Einträge anlegen:

| Typ | Name  | Wert             |
|-----|-------|------------------|
| A   | `neu` | IPv4 des VPS     |
| A   | `p`   | IPv4 des VPS     |

Kein Zugriff aufs DNS? Dann gehen auch `<IP-mit-Bindestrichen>.sslip.io` und
`p.<IP-mit-Bindestrichen>.sslip.io` (z. B. `203-0-113-5.sslip.io`).

HTTPS ist Pflicht (ohne läuft der Proxy nicht). Die Zertifikate holt Caddy selbst;
dafür müssen die Ports 80 und 443 offen sein.

## Installation

```bash
git clone https://github.com/geiselarbeiter/cautious-spoon simada
cd simada
sudo ./deploy/setup.sh neu.simada.click p.simada.click DEINNAME
```

Das Skript zeigt am Ende das Passwort für dein Admin-Konto an (nur einmal).
Weiteres Admin-Konto per Konsole: `sudo docker compose stop app`, dann
`sudo docker compose run --rm --no-deps app node src/admin-cli.js NAME`, dann `sudo docker compose up -d`.

Aktualisieren: `git pull && sudo docker compose up -d --build`

## Umzug auf simada.click

Wenn alles passt: A-Eintrag von `simada.click` auf den VPS zeigen lassen, dann
`SITE_HOST=simada.click` in `.env` setzen und `sudo docker compose up -d`.

## Alte Spiele übernehmen

1. Jeden Spielordner (mit `index.html`) nach `data/games/<ordner>/` kopieren.
2. Als Admin anmelden → Admin → Spiele → Titel, Kategorie, Ordner eintragen.

Kategorien stehen in `data/db.json` (vor dem ersten Start: `src/seed.json`).

## Zugriffsregeln

- **Gäste:** nur Domains der geprüften Seiten. Das prüft der Server bei jeder Verbindung.
  Lädt eine freigegebene Seite unvollständig, fehlt meist eine CDN-Domain (im Admin-Bereich ergänzen).
- **Angemeldet:** alle öffentlichen Adressen, Ports 80 und 443. Interne Netze sind gesperrt.
- **Konten:** legen nur Admins an.

Proxy und Spiele laufen auf einer eigenen Adresse (`p.`), damit fremder Code nicht an
das Login herankommt.

## Lokal entwickeln

```bash
npm install
npm run admin -- test
npm start        # http://localhost:8080
npm test
```

## Lizenzen

Scramjet und libcurl-transport stehen unter AGPL-3.0: Wer die Seite öffentlich betreibt,
muss den Quellcode zugänglich machen (z. B. öffentliche Repo verlinken).
