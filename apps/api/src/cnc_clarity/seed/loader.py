"""Load the synthetic seed dataset (idempotent; every row marked synthetic)."""

from __future__ import annotations

import csv
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from cnc_clarity.config import REPO_ROOT
from cnc_clarity.models import Machine
from cnc_clarity.models.enums import ControllerBrand, MachineStatus
from cnc_clarity.seed.generator import generate
from cnc_clarity.services import history_service

SEED_DIR = REPO_ROOT / "data" / "seed"


def load_seed(db: Session, regenerate: bool = False) -> dict[str, Any]:
    result: dict[str, Any] = {}
    if regenerate or not (SEED_DIR / "fault_history.csv").exists():
        result["generated"] = generate(SEED_DIR)
    status = history_service.data_status(db)
    if status["synthetic_records"] > 0:
        result["skipped"] = f"{status['synthetic_records']} synthetic records already present; not seeding twice."
        return result
    created = 0
    with (SEED_DIR / "machines.csv").open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if db.scalar(select(Machine.id).where(Machine.machine_code == row["machine_code"])):
                continue
            db.add(Machine(
                machine_code=row["machine_code"], machine_name=row["machine_name"], machine_type=row["machine_type"],
                manufacturer=row["manufacturer"] or None, controller_brand=ControllerBrand(row["controller_brand"]),
                controller_model=row["controller_model"] or None, controller_series=row["controller_series"],
                location=row["location"] or None, installation_date=date.fromisoformat(row["installation_date"]),
                status=MachineStatus(row["status"]), operating_hours=int(row["operating_hours"]),
                is_synthetic=row["is_synthetic"].lower() == "true"))
            created += 1
    db.commit()
    content = (SEED_DIR / "fault_history.csv").read_bytes()
    preview = history_service.preview_import(db, content)
    if not preview["can_import"]:
        raise RuntimeError(f"Seed file failed validation: {preview['errors'][:5]}")
    imported = history_service.confirm_import(db, content, preview["checksum"], actor=None, ip=None,
                                              provenance="synthetic_seed")
    result.update({"machines_created": created, "fault_records_imported": imported["imported"],
                   "batch_id": str(imported["batch_id"])})
    return result
