"""Command-line entry points used by the Makefile and PowerShell scripts.

    cnc-clarity migrate | ingest [--force] | seed [--regenerate] | create-admin | train-forecast
    cnc-clarity export-openapi PATH | eval [--json] | purge-synthetic | check
"""

from __future__ import annotations

import argparse
import getpass
import json
import logging
import sys
from pathlib import Path


def _setup_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    for noisy in ("httpx", "sentence_transformers", "urllib3", "huggingface_hub"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def cmd_migrate(_: argparse.Namespace) -> int:
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[2] / "migrations"))
    command.upgrade(cfg, "head")
    print("Migrations applied.")
    return 0


def cmd_ingest(args: argparse.Namespace) -> int:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.rag.ingest import discover, ingest_all

    found = discover()
    if not found:
        print("No PDF manuals found under data/manuals/{fanuc,siemens,mitsubishi}/. Nothing was indexed.")
        return 1
    print(f"Discovered {len(found)} PDF(s):")
    for f in found:
        print(f"  {f.brand.value:<11} {f.relative}")
    with session_scope() as db:
        reports = ingest_all(db, force=args.force, on_progress=lambda m: print(f"    {m}", flush=True))
    print("\nIngestion results")
    print(f"{'Manufacturer':<12} {'File':<40} {'Status':<18} {'Pages':>5} {'Chunks':>6} {'Alarm':>6} {'OCR pages':>9}")
    failed = 0
    for r in reports:
        print(f"{r.brand:<12} {r.file:<40} {r.status:<18} {r.pages:>5} {r.chunks:>6} {r.alarm_chunks:>6} "
              f"{len(r.ocr_pages):>9}")
        if r.series:
            print(f"{'':<12} series detected: {', '.join(r.series)}")
        if r.ocr_pages:
            preview = ", ".join(map(str, r.ocr_pages[:25])) + (" ..." if len(r.ocr_pages) > 25 else "")
            print(f"{'':<12} pages requiring OCR (not indexed): {preview}")
        if r.error:
            failed += 1
            print(f"{'':<12} ERROR: {r.error}")
    return 1 if failed else 0


def cmd_seed(args: argparse.Namespace) -> int:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.seed.loader import load_seed

    with session_scope() as db:
        result = load_seed(db, regenerate=args.regenerate)
    print(json.dumps(result, indent=2))
    return 0


def cmd_create_admin(args: argparse.Namespace) -> int:
    from sqlalchemy import select

    from cnc_clarity.auth.passwords import hash_password, password_problems
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.models import User
    from cnc_clarity.models.enums import Role
    from cnc_clarity.services import audit

    email = (args.email or input("Admin email: ")).strip().lower()
    name = (args.name or input("Full name: ")).strip()
    password = (args.password_stdin and sys.stdin.readline().rstrip("\n")) or getpass.getpass("Password (min 12): ")
    if not args.password_stdin and getpass.getpass("Confirm password: ") != password:
        print("Passwords do not match.")
        return 1
    problems = password_problems(password)
    if problems:
        print(" ".join(problems))
        return 1
    with session_scope() as db:
        user = db.scalar(select(User).where(User.email == email))
        if user:
            user.role = Role.admin
            user.is_active = True
            user.password_hash = hash_password(password)
            action = "updated"
        else:
            user = User(full_name=name or "Administrator", email=email, password_hash=hash_password(password),
                        role=Role.admin)
            db.add(user)
            action = "created"
        db.flush()
        audit.record(db, action="user.create_admin_cli", resource_type="user", resource_id=user.id,
                     actor_email="cli", after={"email": email, "role": "admin"})
    print(f"Administrator {email} {action}.")
    return 0


def cmd_train(args: argparse.Namespace) -> int:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.forecasting.service import train_all

    with session_scope() as db:
        results = train_all(db, triggered_by=None)
    for r in results:
        print(f"{r['scope']:<10} {r['scope_value'] or '-'!s:<12} {r['granularity']:<8} {r['status']:<13} "
              f"{r.get('model_type') or '-'!s:<28} obs={r['observations']:<4} MAE={r.get('mae')}")
    return 0


def cmd_export_openapi(args: argparse.Namespace) -> int:
    from cnc_clarity.main import create_app

    spec = create_app().openapi()
    out = Path(args.path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(spec, indent=2) + "\n", encoding="utf-8")
    print(f"OpenAPI schema written to {out}")
    return 0


def cmd_eval(args: argparse.Namespace) -> int:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.rag.evaluation import run_evaluation

    with session_scope() as db:
        report = run_evaluation(db, Path(args.questions))
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        for brand, m in report["by_brand"].items():
            print(f"{brand:<11} n={m['n']:<3} Hit@5={m['hit_at_5']:.3f} MRR={m['mrr']:.3f} "
                  f"page_correct={m['citation_page_correct']:.3f} refusal_correct={m['refusal_correct']}")
        print(f"Isolation violations: {report['isolation_violations']}")
    if args.out:
        Path(args.out).write_text(json.dumps(report, indent=2), encoding="utf-8")
    return 0 if report["isolation_violations"] == 0 else 1


def cmd_purge_synthetic(_: argparse.Namespace) -> int:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.services.history_service import purge_synthetic

    with session_scope() as db:
        result = purge_synthetic(db, actor=None, ip=None)
    print(json.dumps(result))
    return 0


def cmd_check(_: argparse.Namespace) -> int:
    from cnc_clarity.db.session import session_scope
    from cnc_clarity.services.health import readiness

    with session_scope() as db:
        state = readiness(db, deep=True)
    print(json.dumps(state, indent=2, default=str))
    return 0


def main(argv: list[str] | None = None) -> int:
    _setup_logging()
    parser = argparse.ArgumentParser(prog="cnc-clarity")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate").set_defaults(fn=cmd_migrate)
    p = sub.add_parser("ingest")
    p.add_argument("--force", action="store_true", help="Re-index even if unchanged")
    p.set_defaults(fn=cmd_ingest)
    p = sub.add_parser("seed")
    p.add_argument("--regenerate", action="store_true", help="Regenerate the synthetic CSVs first")
    p.set_defaults(fn=cmd_seed)
    p = sub.add_parser("create-admin")
    p.add_argument("--email")
    p.add_argument("--name")
    p.add_argument("--password-stdin", action="store_true")
    p.set_defaults(fn=cmd_create_admin)
    sub.add_parser("train-forecast").set_defaults(fn=cmd_train)
    p = sub.add_parser("export-openapi")
    p.add_argument("path")
    p.set_defaults(fn=cmd_export_openapi)
    p = sub.add_parser("eval")
    p.add_argument("--questions", default=str(Path(__file__).resolve().parents[4] / "data" / "eval" / "questions.json"))
    p.add_argument("--json", action="store_true")
    p.add_argument("--out")
    p.set_defaults(fn=cmd_eval)
    sub.add_parser("purge-synthetic").set_defaults(fn=cmd_purge_synthetic)
    sub.add_parser("check").set_defaults(fn=cmd_check)
    args = parser.parse_args(argv)
    return int(args.fn(args))


if __name__ == "__main__":
    sys.exit(main())
