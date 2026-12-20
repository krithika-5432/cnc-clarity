<#
CNC Clarity developer commands for Windows PowerShell (equivalent of the Makefile).

  .\scripts\dev.ps1 setup | db-local | seed | ingest | dev | test | e2e | audit | create-admin | eval | openapi
#>
param([Parameter(Position = 0)][string]$Command = "help")

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Api = Join-Path $Root "apps\api"
Set-Location $Root

function Invoke-Cli([string[]]$CliArgs) {
    & uv --project $Api run python -m cnc_clarity.cli @CliArgs
    if ($LASTEXITCODE -ne 0) { throw "cnc-clarity $($CliArgs -join ' ') failed ($LASTEXITCODE)" }
}

switch ($Command) {
    "setup" {
        if (-not (Test-Path ".env")) { Copy-Item ".env.example" ".env"; Write-Host "Created .env from .env.example - edit secrets before continuing" }
        uv sync --project $Api
        pnpm install
        Invoke-Cli @("migrate")
        & uv --project $Api run python -m cnc_clarity.cli check
    }
    "db-local" { uv --project $Api run python scripts/local_postgres.py start }
    "seed" { Invoke-Cli @("seed"); Invoke-Cli @("train-forecast") }
    "ingest" { Invoke-Cli @("ingest") }
    "dev" {
        Start-Process -NoNewWindow -FilePath "uv" -ArgumentList @("--project", $Api, "run", "uvicorn", "cnc_clarity.main:app", "--host", "127.0.0.1", "--port", "8000", "--app-dir", "$Api\src")
        pnpm --filter "@cnc-clarity/web" dev
    }
    "test" {
        Push-Location $Api; uv run pytest; Pop-Location
        pnpm --filter "@cnc-clarity/web" test
    }
    "e2e" { pnpm --filter "@cnc-clarity/web" e2e }
    "eval" { Invoke-Cli @("eval", "--out", "data/eval/results.json") }
    "openapi" {
        Invoke-Cli @("export-openapi", "packages/api-schema/openapi.json")
        pnpm --filter "@cnc-clarity/api-schema" generate
    }
    "audit" {
        Push-Location $Api
        uv run ruff check --select S src
        uv run bandit -q -r src -c pyproject.toml
        uv run mypy src
        uv run pip-audit
        Pop-Location
        pnpm audit --prod
        if (Get-Command gitleaks -ErrorAction SilentlyContinue) { gitleaks detect --no-banner --config .gitleaks.toml } else { Write-Host "gitleaks not installed: skipped" }
        if (Get-Command trivy -ErrorAction SilentlyContinue) { trivy fs --skip-dirs node_modules . } else { Write-Host "trivy not installed: skipped" }
    }
    "create-admin" { Invoke-Cli @("create-admin") }
    default {
        Write-Host "Commands: setup, db-local, seed, ingest, dev, test, e2e, eval, openapi, audit, create-admin"
    }
}
