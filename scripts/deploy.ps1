<#
CNC Clarity Docker deployment (Windows PowerShell). Requires Docker Desktop and Python 3.

  .\scripts\deploy.ps1 up        build and start everything, then print the public URL
  .\scripts\deploy.ps1 funnel    publish http://127.0.0.1:8080 at https://<machine>.<tailnet>.ts.net (once)
  .\scripts\deploy.ps1 url       print the public address
  .\scripts\deploy.ps1 status    container status
  .\scripts\deploy.ps1 logs      follow logs (Ctrl+C to stop following)
  .\scripts\deploy.ps1 admin     create or reset an administrator account
  .\scripts\deploy.ps1 seed      load the synthetic demo data set and train forecasts
  .\scripts\deploy.ps1 ingest    index the manuals in .\data\manuals
  .\scripts\deploy.ps1 down      stop everything (data is kept)
#>
param([Parameter(Position = 0)][string]$Command = "help")

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Invoke-Compose([string[]]$ComposeArgs) {
    & docker compose --env-file .env.docker @ComposeArgs
    if ($LASTEXITCODE -ne 0) { throw "docker compose $($ComposeArgs -join ' ') failed ($LASTEXITCODE)" }
}

switch ($Command) {
    "up" {
        python scripts/make_env.py
        Invoke-Compose @("up", "-d", "--build")
        python scripts/tunnel_url.py
    }
    "funnel" {
        $ts = "C:\Program Files\Tailscale\tailscale.exe"
        if (-not (Test-Path $ts)) { $ts = "tailscale" }
        & $ts funnel --bg 8080
        python scripts/tunnel_url.py
    }
    "url" { python scripts/tunnel_url.py }
    "status" { Invoke-Compose @("ps", "-a") }
    "logs" { Invoke-Compose @("logs", "-f", "--tail", "100") }
    "admin" { Invoke-Compose @("exec", "api", "cnc-clarity", "create-admin") }
    "seed" {
        Invoke-Compose @("exec", "api", "cnc-clarity", "seed")
        Invoke-Compose @("exec", "api", "cnc-clarity", "train-forecast")
    }
    "ingest" { Invoke-Compose @("exec", "api", "cnc-clarity", "ingest") }
    "down" { Invoke-Compose @("down") }
    default { Get-Help $MyInvocation.MyCommand.Path -Detailed | Out-String | Write-Host }
}
