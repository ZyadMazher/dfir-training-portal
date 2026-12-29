# DFIR Training Portal

An invite-only, multi-tenant portal for running digital forensics and incident response (DFIR) training.

A DFIR team publishes incident **cases** to client organizations. Each case has evidence and **deliverables** (for example, "upload your incident report"). Analysts work the case and upload their files, the DFIR team reviews and scores each submission, and accepted work feeds a team leaderboard with tiers and awards. Support **tickets** run alongside.

## Features

- Multi-tenant isolation: every record is scoped by `organization_id`; users only ever see their own organization.
- Three roles: `platform_admin` (DFIR reviewers), `org_admin` (client team lead, read-only dashboard) and `analyst`.
- Case path: cases unlock in order once every deliverable on the previous case has been submitted.
- File uploads stored per tenant, checked by type and scanned with ClamAV, never served by direct link.
- Review flow: accept, score or request a revision; scores feed a leaderboard, tiers and awards.
- Two-step sign-in (email or SMS code), invite-only accounts, forced password change on first login.
- Hardened Express API: validated config, security headers, rate limits, request IDs and an audit log.

## Stack

- `web/`: React, Vite, TypeScript
- `api/`: Node, Express, TypeScript, PostgreSQL
- `docker/`, `docker-compose.yml`: full local stack (nginx, API, Postgres)
- `deploy/`: production compose file with Caddy (automatic HTTPS), ClamAV, and backup and restore scripts

Architecture notes and diagrams: [`docs/app/ARCHITECTURE-APP.md`](docs/app/ARCHITECTURE-APP.md)

## Quick start with Docker

Requires Docker with Compose.

```bash
docker compose up --build
```

- Portal: http://localhost:8080
- API health: http://localhost:8080/api/health

The first boot runs migrations and loads demo data if the database is empty. Data stays in Docker volumes until `docker compose down -v`.

```bash
npm run docker:up      # same as docker compose up --build
npm run docker:reset   # wipe the database and upload volumes
```

## Local development

Requires Node 22 and Docker (for Postgres).

```bash
cp .env.example api/.env
docker compose up -d postgres
npm install
npm run db:migrate
npm run db:seed
npm run dev:api       # http://localhost:4000
npm run dev:web       # http://localhost:5173
```

- API health: http://localhost:4000/api/health
- Readiness (database and storage): http://localhost:4000/api/ready

Run the tests and a full build with `npm test` and `npm run build`.

### Demo accounts

These exist only in the local demo seed. All organizations are fictional.

| Role | Email | Password |
|------|-------|----------|
| Platform admin (DFIR) | `admin@dfir.local` | `Admin123!` |
| Analyst, Acme | `analyst@acme.local` | `Customer123!` |
| Analyst, Globex | `analyst@globex.local` | `Customer123!` |
| Analyst, Initech | `analyst@initech.local` | `Customer123!` |
| Analyst, Umbrella | `analyst@umbrella.local` | `Customer123!` |
| Analyst, Stark | `analyst@stark.local` | `Customer123!` |

`npm run db:seed` wipes the demo data and recreates it.

## Production

1. Copy `deploy/.env.example` to `deploy/.env` and fill it in (never commit it).
2. `docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build`

Production checklist:

- Use a unique random `JWT_SECRET` of at least 32 characters.
- Set `NODE_ENV=production`, the exact `CORS_ORIGIN` and an absolute `STORAGE_DIR`.
- Configure an SMTP relay: sign-in is two-step in production.
- Set `TRUST_PROXY=true` only behind a trusted reverse proxy.
- Run `npm run db:migrate` before starting a new version; migrations are non-destructive.
- Schedule `deploy/scripts/backup.sh` (see the comments at the top of the script).

## Roadmap

- [ ] Email notifications
- [ ] File retention job
- [ ] Self-service password reset

## License

[MIT](LICENSE)
