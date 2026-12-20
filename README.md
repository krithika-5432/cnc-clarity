# cnc-clarity

CNC Clarity is a CNC alarm-intelligence platform. It explains machine alarms with page-cited answers from the
manufacturer's manuals, shows fault history and trends, and forecasts maintenance load. A local LLM (Ollama)
generates the answers, so no external AI service is used.

## Run it with Docker (public HTTPS through free Tailscale Funnel)

```powershell
.\scripts\deploy.ps1 up      # Windows; Linux/macOS: ./scripts/deploy.sh up
.\scripts\deploy.ps1 funnel  # publish at https://cnc-clarity.<tailnet>.ts.net (needs Tailscale)
.\scripts\deploy.ps1 admin   # create the first administrator
```

See [docs/runbooks/deployment.md](docs/runbooks/deployment.md) for requirements, commands and limitations.
Local development without Docker: [docs/runbooks/local-development.md](docs/runbooks/local-development.md).
