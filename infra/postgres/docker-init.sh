#!/bin/sh
# Runs once on first database start (docker-entrypoint-initdb.d). Creates the three roles.
set -e
psql -v ON_ERROR_STOP=1 -U postgres -d postgres \
  -v owner_password="$DB_OWNER_PASSWORD" \
  -v app_password="$DB_APP_PASSWORD" \
  -v readonly_password="$DB_READONLY_PASSWORD" \
  -f /sql/init-roles.sql
