# DFIR Training Portal: Application Architecture

This document describes how the software is built: components, API pipeline, data model and the main flows. Deployment files are in [`deploy/`](../../deploy).

## 1. What it is

DFIR Training Portal is an invite-only training portal. DFIR staff publish incident **cases** for one client organization. Each case has evidence and **deliverables** (for example, "upload your incident report"). Client analysts request access to a case, work it, and upload files. DFIR reviews and scores each submission, and accepted scores feed a team board, tiers and awards. Client team leads follow their team's progress. Support **tickets** run alongside.

## 2. Building blocks

![Components](diagrams/1-components.png)

| Block | Technology | Job |
|---|---|---|
| Web app | React, TypeScript, Vite, React Router | Every screen. Talks only to `/api`. Keeps the sign-in token in browser storage and returns to the login page when it expires |
| API | Node, Express 5, TypeScript, zod | All rules: sign-in, roles, organization checks, uploads, review, scoring, audit |
| Database | PostgreSQL 16 | Users, organizations, cases, submissions, access requests, tickets, awards, audit log |
| File storage | Server disk, one folder tree per client | Evidence and submitted files, never reachable by direct link |
| Virus scanner | ClamAV | Scans client uploads before they are saved |
| Mail relay / Twilio | SMTP, optional Twilio | Sends the 6-digit sign-in code |

## 3. The web app

One single-page app with a top navigation bar for everyone except DFIR admin pages. Screens depend on the role.

| Role | Screens |
|---|---|
| Analyst | Cases (request access, open case, upload), My results (scores and reviewer notes), Tickets, Team board (own tier and points only) |
| Org lead (`org_admin`) | Team dashboard (who submitted, marks, ranks), Cases (read only), Tickets |
| DFIR (`platform_admin`) | Dashboard (clickable tiles), Cases admin (create, evidence, deliverables, publish), Reviews, Access requests, Users, Tickets |
| Everyone | Login with sign-in code, Change password (forced for temporary passwords) |

Routing guards send people without a token to the login page, people who must change their password to the change-password page, and block pages their role does not own. The server enforces the same rules again; the guards are only for convenience.

## 4. The API

![API pipeline](diagrams/2-api-pipeline.png)

Every request passes the same pipeline. Authentication re-reads the user from the database, so a removed user, a changed role or a password change takes effect at once. Handlers validate input with zod, check the organization and the case access rules, run parameterized SQL, and write audit events. Errors reach the client as a generic message with a request ID.

| Router | Purpose | Who |
|---|---|---|
| `/api/auth` | Login, sign-in code, resend, change password, current user | Public for login steps, signed-in for the rest |
| `/api/cases` | List, detail, access status, access request, evidence download | Analyst, org lead |
| `/api/deliverables` | Upload a submission | Analyst |
| `/api/me`, `/api/leaderboard` | Own results, own tier and points | Analyst |
| `/api/org` | Team dashboard | Org lead |
| `/api/tickets` | Create and follow support tickets | Signed-in, own organization |
| `/api/admin` | Organizations, cases, evidence, deliverables, reviews, users, access requests, audit log, dashboards | DFIR only |

Shared logic lives in `api/src/lib`: case unlock order (`casePath`), access status (`caseAccess`), awards and tiers (`awards`), sign-in codes (`mfa`), upload checks (`uploadGuard`, `uploadChecks`, `virusScan`), password rule, audit writer and storage paths.

## 5. Data model

![Data model](diagrams/3-data-model.png)

- Every client row carries `organization_id`; that is how clients stay apart.
- A **case** has an `order` (`sort_order`) that drives unlocking. Its status is draft, published or closed.
- A **submission** is one analyst's answer to one deliverable (one per pair) and moves through draft, submitted, under review, accepted or revision requested.
- **Case access requests** record each analyst's request and DFIR's decision.
- **Login challenges** hold hashed sign-in codes with attempt and send counters.
- **Audit logs** are append-only records of who did what, with result, address and request ID.

## 6. Key flows

### 6.1 Signing in

![Sign-in](diagrams/4-signin.png)

The password is checked first. In production a 6-digit code is then sent by email (or text message) and must be entered within 5 minutes, with 5 tries. The token lasts 8 hours. A password change ends all older sessions.

### 6.2 How a case opens

![Case access](diagrams/6-case-access.png)

Cases unlock in order: the next case stays locked until every deliverable of the previous one is submitted. An unlocked case still stays closed until DFIR approves the analyst's request. The org lead sees a case as open once it is open for at least one analyst in their organization, and can only read it.

### 6.3 Submitting and reviewing

![Submission and review](diagrams/5-submission.png)

Uploads are checked for role, organization, case state and access, then for allowed type and size, then the content check and virus scan. Only clean files reach storage. DFIR then accepts with a score, or asks for a revision with a note, which the analyst sees on the case itself.

### 6.4 Points, tiers and awards

Accepted scores add up to an analyst's points. Tiers: Bronze from 1 point, Silver 100, Gold 250, Platinum 500. Awards are granted automatically: first accepted deliverable, 3 and 5 accepted, a perfect score, 100 / 250 / 500 points, and team top 3 or first place. Analysts see only their own tier and points; the org lead and DFIR see the full ranking.

## 7. Cross-cutting rules

- **Organization isolation:** every query is scoped by organization; a request for another client's record returns "not found" and is logged.
- **Audit:** sign-ins, denials, downloads, uploads, reviews, access decisions and account changes are recorded.
- **Configuration:** all settings come from environment variables, validated at start-up. The server refuses to start in production without a long JWT secret, the virus scanner address and a mail relay.
- **Files:** stored under `tenants/{organization}/cases/{case}/`, served only through the API with a permission check.
- **Tests:** automated tests cover storage paths, upload content checks and the virus scan protocol. Features are also checked by running the app against a scratch database.

## 8. Where things live

| Area | Location |
|---|---|
| Screens and routing | `web/src/pages`, `web/src/App.tsx`, `web/src/components` |
| Sign-in state and API client | `web/src/auth/AuthContext.tsx`, `web/src/lib/api.ts` |
| Routes | `api/src/routes/*.ts` |
| Rules and services | `api/src/lib/*.ts` |
| Authentication middleware | `api/src/middleware/auth.ts` |
| Database schema, migration, demo data | `api/src/db` |
| Deployment files | `deploy/`, `docker/`, `docker-compose.yml` |
