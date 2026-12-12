# Spence

A privacy-first, mobile-first way to split expenses. No login, and easy to self-host.

Spence is in early development. You can create a party, share its link, split expenses equally, by shares, by amount or item by item, and settle up. Offline reading, export and the activity log are still to come. Data is not encrypted yet, so whoever runs the server can read it. See [SPEC.md](SPEC.md) for the plan.

## Run it

Needs Go 1.26 or later and Node 22 or later.

```sh
(cd web && npm ci && npm run build)
SPENCE_INSECURE_COOKIES=true go run ./cmd/spence
```

Then open http://127.0.0.1:8080. To try it on a phone on the same network, add `SPENCE_ADDR=0.0.0.0:8080` and open `http://<your computer's IP>:8080`. Without HTTPS anyone on that network can read the traffic, so use this for testing only.

## Development

### Server

The built client is embedded in the server, so build the client first.

```sh
go test ./...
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

```sh
cd web
npm ci
npm run dev    # needs the server running too
npm test
npm run check
```

| Folder in `web/src` | Contents |
|---|---|
| `lib/money` | Splits, debts and the settling plan |
| `lib/form` | Reading amounts and the rules of the expense form |
| `lib/party` | Saving, loading and checking party data |
| `lib/graph` | The marbles and arrows |
| `components` | Screens |

## Licence

MIT
