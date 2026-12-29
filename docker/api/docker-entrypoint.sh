#!/bin/sh
set -e

echo "Running database migrations..."
node dist/db/migrate.js

echo "Ensuring demo seed (if empty)..."
node dist/db/ensureDemoSeed.js

echo "Starting API..."
exec node dist/index.js
