#!/usr/bin/env bash
#
# DFIR Training Portal restore.
# Puts back a database dump and an uploaded-files archive made by backup.sh.
# WARNING: this REPLACES all current data.
#
# Usage:  deploy/scripts/restore.sh <db_DATE.dump> <storage_DATE.tar.gz>
# Test on your laptop (Git Bash), with the dev stack running:
#   COMPOSE_FILE=docker-compose.yml deploy/scripts/restore.sh backups-test/db_X.dump backups-test/storage_X.tar.gz

set -Eeuo pipefail
export MSYS_NO_PATHCONV=1   # same Git Bash fix as backup.sh

# --- Settings and helpers (same as backup.sh) ---------------------------------

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_DIR/deploy/docker-compose.prod.yml}"
ENV_FILE="$REPO_DIR/deploy/.env"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"
}

compose() {
  if [[ -f "$ENV_FILE" ]]; then
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
  else
    docker compose -f "$COMPOSE_FILE" "$@"
  fi
}

trap 'log "RESTORE FAILED. The api may be stopped: check with: docker compose ps" >&2' ERR

# --- Check the arguments ------------------------------------------------------
# $# is the number of arguments. $1 and $2 are the first and second.

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <db_DATE.dump> <storage_DATE.tar.gz>"
  exit 1
fi

DB_DUMP="$1"
FILES_ARCHIVE="$2"

for f in "$DB_DUMP" "$FILES_ARCHIVE"; do
  if [[ ! -f "$f" ]]; then
    log "ERROR: file not found: $f"
    exit 1
  fi
done

# --- TODO 1: Ask for confirmation ---------------------------------------------
# Print a warning that ALL current data will be replaced, then ask the user to
# type "yes". If they type anything else, log "Cancelled." and exit 1.
# Hint: read -r -p "Type yes to continue: " answer
#       then an if with [[ ... ]] comparing "$answer" to "yes".
echo "Warning this will REPLACE all current data with the backup."
read -r -p "Type yes to continue : " answer

if [[ "$answer" != "yes" ]]; then 
log "Cancelled."
exit 1
fi

# --- TODO 2: Stop the api -----------------------------------------------------
# Stop only the api container so nobody writes data during the restore.
# Hint: use the compose helper, like: compose <something> api
log "Stopping the api..."
compose stop api


# --- TODO 3: Restore the database ---------------------------------------------
# Run pg_restore inside the postgres container and feed it the dump file.
# Options you need: --clean --if-exists -U portal -d dfir_portal
# Hint: look at how backup.sh runs pg_dump, then reverse the direction:
#       backup used  > "$file"  (output INTO a file)
#       restore uses < "$file"  (input FROM a file)
log "Restoring the database from $DB_DUMP..."
compose exec -T postgres pg_restore -U portal --clean --if-exists -d dfir_portal < "$DB_DUMP"


# --- Restore the uploaded files (done for you, this one is tricky) ------------
# The api is stopped, so "exec" won't work. "run --rm" starts a temporary api
# container that shares the same storage volume, and deletes it afterwards.
# --entrypoint sh: skip the api's normal startup (migrations, starting the server)
# and just run a shell command: empty the storage folder, then extract the archive.
log "Restoring uploaded files from $FILES_ARCHIVE..."
compose run --rm --no-deps -T --entrypoint sh api \
  -c 'find /data/storage -mindepth 1 -delete && tar xzf - -C /data/storage' \
  < "$FILES_ARCHIVE"

# --- TODO 4: Start the api again ----------------------------------------------
# Hint: the opposite of TODO 2.
log "Starting the api..."
compose start api


log "Restore complete. Check that the app is healthy: open /api/ready"
