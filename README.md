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
Aktualisieren: `git pull && sudo docker compose up -d --build`

## Umzug auf simada.click

Wenn alles passt: A-Eintrag von `simada.click` auf den VPS zeigen lassen, dann
`SITE_HOST=simada.click` in `.env` setzen und `sudo docker compose up -d`.

## Spiele

Alle Kategorien und Spiele stehen in `games/games.json`. `"deactivated": true` blendet ein Spiel aus.

Eigene HTML-Spiele: Datei nach `games/originals/` legen und in `games.json` bei `embed`
`"/games/originals/name.html"` eintragen. Danach auf dem VPS
`git pull && sudo docker compose up -d --build`.

## Passwort

Ändern: auf der Seite unter Einstellungen. Vergessen (setzt es neu und hebt auch eine Login-Sperre auf):

```bash
sudo docker compose stop app
sudo docker compose run --rm --no-deps app node src/admin-cli.js NAME
sudo docker compose up -d
```

## Zugriffsregeln

- **Gäste:** können nur die freigegebenen Seiten ansteuern. Was diese Seiten selbst nachladen
  (CDNs usw.), ist frei. Die Navigationssperre läuft im Browser und ist mit technischem Wissen
  umgehbar. Serverseitig filtert für Gäste Cloudflare 1.1.1.3 Schadsoftware- und Erwachsenenseiten,
  direkte IP-Adressen sind gesperrt.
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
