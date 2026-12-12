# Spence

A privacy-first, mobile-first way to split expenses. No login, and easy to self-host.

Spence is in early development and is not usable yet. See [SPEC.md](SPEC.md) for the plan.

## Development

### Server

Needs Go 1.26 or later. The server has no web client yet, only the API.

```sh
go test ./...
SPENCE_INSECURE_COOKIES=true go run ./cmd/spence
```

| Variable | Default | Purpose |
|---|---|---|
| `SPENCE_ADDR` | `127.0.0.1:8080` | Address to listen on |
| `SPENCE_DB` | `spence.db` | Database file |
| `SPENCE_DEVICE_DAYS` | `90` | Days of inactivity before a device is signed out |
| `SPENCE_TRUST_PROXY` | `false` | Take the client IP from the last `X-Forwarded-For` entry. Turn on only behind a reverse proxy that sets it |
| `SPENCE_INSECURE_COOKIES` | `false` | Allow cookies over plain HTTP, for local development |
| `SPENCE_LIMIT_PARTIES` | `10` | New parties per hour per IP |
| `SPENCE_LIMIT_JOINS` | `30` | Joins per hour per IP |
| `SPENCE_LIMIT_FAILURES` | `20` | Failed access attempts per hour per IP |
| `SPENCE_LIMIT_WRITES` | `60` | Writes per minute per device |

Behind a reverse proxy without `SPENCE_TRUST_PROXY`, everyone shares one IP's limits. Use HTTPS in production.

### Client

The money calculations live in `web/src/lib/money`.

```sh
cd web
npm install
npm test
npm run check
```

## Licence

MIT
