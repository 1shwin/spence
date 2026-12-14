# Self-hosting

Spence is one program with one database file. It needs HTTPS, because browsers only allow encryption and offline use over a secure connection.

## With Docker

You need a server, a domain pointing to it, and ports 80 and 443 open.

```sh
git clone https://github.com/1shwin/spence.git
cd spence
echo "SPENCE_DOMAIN=spence.example.com" > .env
docker compose up -d --build
```

Caddy gets the HTTPS certificate by itself. Open `https://spence.example.com`.

**Already have a reverse proxy?** Remove the `caddy` service, add `ports: ["127.0.0.1:8080:8080"]` to `spence`, and point your proxy there. The proxy must add the visitor's address to `X-Forwarded-For`. If nothing is in front of Spence that does this, remove `SPENCE_TRUST_PROXY`, or visitors can get around the limits by faking it.

## Without Docker

Build it as the [README](../README.md#run-it) describes, with `go build ./cmd/spence`. The result is a single file with the app inside. Run it behind an HTTPS proxy, without `SPENCE_INSECURE_COOKIES`. The README lists every setting.

## Backups

Stop Spence while copying, so that the file is complete:

```sh
docker compose stop spence
docker compose cp spence:/data ./backup
docker compose start spence
```

A backup is encrypted like the live database, so it cannot be read without each party's link. It does keep parties and entries that people have since deleted, so delete old backups.

To restore one, which replaces everything that is there now:

```sh
docker compose stop spence
docker run --rm --volumes-from "$(docker compose ps -aq spence)" -v "$PWD/backup:/backup:ro" alpine \
  sh -c 'rm -f /data/* && cp /backup/* /data/ && chown 65532:65532 /data/*'
docker compose start spence
```

## Updates

Back up first, then:

```sh
git pull
docker compose up -d --build
```

The database is updated when Spence starts. An older version will not open it afterwards, so going back means restoring the backup.

## What you can and cannot see

Names, amounts and notes are encrypted before they reach you. You can see IP addresses while people are connected, and the number, size and timing of entries. Spence does not log IP addresses or party IDs. Your proxy may, so check its settings. Caddy as set up here keeps no access log.

You cannot recover a party for someone who has lost its link.
