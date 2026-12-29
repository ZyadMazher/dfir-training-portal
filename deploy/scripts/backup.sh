#!/usr/bin/env bash
#
# DFIR Training Portal nightly backup.
# Dumps the PostgreSQL database and archives the uploaded files into BACKUP_DIR,
# then deletes backups older than RETENTION_DAYS.
#
# Usage (from anywhere):  deploy/scripts/backup.sh
# Cron, every night at 02:00:
#   0 2 * * * /opt/dfir-training-portal/deploy/scripts/backup.sh >> /var/log/dfir-portal-backup.log 2>&1
#
# Settings (environment variables, all optional):
#   BACKUP_DIR      where backups go               (default /mnt/backup/dfir-training-portal, the NAS)
#   RETENTION_DAYS  how many days of backups to keep (default 14)
#   COMPOSE_FILE    which compose file to use       (default deploy/docker-compose.prod.yml)

# Stop on any error (-e), on unset variables (-u), and if any command in a pipe fails (pipefail).
# -E makes the error trap below also fire for failures inside functions.
set -Eeuo pipefail

# Git Bash on Windows rewrites arguments like /data/storage into Windows paths
# (C:/Program Files/Git/data/storage) before Docker sees them. This turns that off.
# It has no effect on Linux.
export MSYS_NO_PATHCONV=1

# --- Settings -----------------------------------------------------------------

# The repo root is two folders up from this script (deploy/scripts/backup.sh).
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_DIR/deploy/docker-compose.prod.yml}"
ENV_FILE="$REPO_DIR/deploy/.env"
BACKUP_DIR="${BACKUP_DIR:-/mnt/backup/dfir-training-portal}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date +%Y-%m-%d_%H%M)"            # e.g. 2026-10-21_0200

DB_FILE="$BACKUP_DIR/db_$STAMP.dump"
FILES_FILE="$BACKUP_DIR/storage_$STAMP.tar.gz"

# --- Helpers ------------------------------------------------------------------

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"
}

# Runs docker compose with our compose file (and the .env file when it exists).
compose() {
  if [[ -f "$ENV_FILE" ]]; then
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
  else
    docker compose -f "$COMPOSE_FILE" "$@"
  fi
}

# If anything fails, remove half-written files so a broken backup never looks valid.
# The message goes to stderr (>&2): stdout may be redirected into a backup file at that moment.
cleanup_on_error() {
  trap - ERR    # run once, even if the failure happened inside a function
  rm -f "$DB_FILE.partial" "$FILES_FILE.partial"
  log "BACKUP FAILED. Check the messages above." >&2
}
trap cleanup_on_error ERR

# --- Checks before starting ---------------------------------------------------

# The backup folder must already exist (the NAS must be mounted).
# We do NOT create it: if the NAS is missing, mkdir would quietly write
# the backup to the server's own disk, which dies together with the server.
if [[ ! -d "$BACKUP_DIR" || ! -w "$BACKUP_DIR" ]]; then
  log "ERROR: $BACKUP_DIR does not exist or is not writable. Is the NAS mounted?"
  exit 1
fi

# The database container must be running.
if ! compose exec -T postgres pg_isready -U portal -d dfir_portal > /dev/null; then
  log "ERROR: the postgres container is not ready."
  exit 1
fi

log "Starting backup into $BACKUP_DIR"

# --- 1. Database --------------------------------------------------------------
# pg_dump -Fc writes Postgres's compressed "custom" format, which pg_restore reads.
# We write to a .partial file first and rename it only when it is complete.

log "Dumping the database..."
compose exec -T postgres pg_dump -U portal -Fc dfir_portal > "$DB_FILE.partial"

# Check the dump is readable: pg_restore --list reads its table of contents.
compose exec -T postgres pg_restore --list < "$DB_FILE.partial" > /dev/null
mv "$DB_FILE.partial" "$DB_FILE"

# --- 2. Uploaded files --------------------------------------------------------
# The files live in the api container at /data/storage. Archiving from inside the
# container means we don't need to know the volume's name on the host.

log "Archiving uploaded files..."
compose exec -T api tar czf - -C /data/storage . > "$FILES_FILE.partial"

# Check the archive is readable before keeping it.
gzip -t "$FILES_FILE.partial"
mv "$FILES_FILE.partial" "$FILES_FILE"

# --- 3. Retention -------------------------------------------------------------
# Delete backups older than RETENTION_DAYS. Only our own file patterns are touched.

log "Deleting backups older than $RETENTION_DAYS days..."
find "$BACKUP_DIR" -maxdepth 1 -type f \
  \( -name 'db_*.dump' -o -name 'storage_*.tar.gz' \) \
  -mtime +"$RETENTION_DAYS" -print -delete

# --- Done ---------------------------------------------------------------------

log "Backup complete:"
log "  database: $DB_FILE ($(du -h "$DB_FILE" | cut -f1))"
log "  files:    $FILES_FILE ($(du -h "$FILES_FILE" | cut -f1))"
