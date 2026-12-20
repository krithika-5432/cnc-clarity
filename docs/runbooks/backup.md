# Runbook: backup and restore

Back up as the schema owner (or a superuser) so the audit-log trigger and grants are included.

```bash
# Docker Compose
docker compose exec -T db pg_dump -U postgres -Fc cnc_clarity > cnc_clarity.dump
age -r <recipient-public-key> -o cnc_clarity.dump.age cnc_clarity.dump && shred -u cnc_clarity.dump
```

Encrypt every backup (age or GPG) before it leaves the host, keep it off the database network, and test a
restore regularly:

```bash
age -d -i key.txt cnc_clarity.dump.age > cnc_clarity.dump
docker compose exec -T db pg_restore -U postgres -d cnc_clarity --clean --if-exists < cnc_clarity.dump
```

Also back up `data/manuals/` (licensed PDFs) and `models/forecasting/` (artefacts can be regenerated with
`make train`). The embedding model folder can be re-downloaded. Redis holds only ephemeral data.
