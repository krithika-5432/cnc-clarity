"""Synthetic fault-history generator for development and pipeline testing.

EVERY ROW PRODUCED HERE IS SYNTHETIC (is_synthetic=true). The records exercise the database,
analytics and forecasting pipeline; they are not real factory events and are never used as manual
knowledge. Root-cause and resolution phrases below are generic test text, not manual content.

Patterns built in (documented in docs/runbooks/synthetic-data.md):
  - 36 months of history (A9) ending at the last complete month.
  - FANUC machines: increasing fault trend. Siemens: decreasing. Mitsubishi: flat.
  - Annual seasonality: summer peak for thermal / coolant / lubrication alarms.
  - Machine-specific recurrence (each machine has 1-2 "chronic" alarms).
  - Severity-dependent downtime and resolution-time distributions.
  - Recent incidents may still be open or in progress.
"""

from __future__ import annotations

import csv
import math
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import numpy as np

SEED = 20261107
MONTHS = 36
TARGET_MIN_ROWS = 1800

MACHINES = [
    # code, name, type, builder, brand, controller model, series, location, install
    ("FAN-VMC-01", "VB-60 Vertical Mill 1", "Vertical machining centre", "Demo Builder A", "FANUC", "0i-MF Plus", "0i-MF", "Plant A - Bay 1", "2019-03-11"),
    ("FAN-VMC-02", "VB-60 Vertical Mill 2", "Vertical machining centre", "Demo Builder A", "FANUC", "0i-MF Plus", "0i-MF", "Plant A - Bay 1", "2019-03-18"),
    ("FAN-VMC-03", "VB-80 Vertical Mill 3", "Vertical machining centre", "Demo Builder A", "FANUC", "0i-MF Plus", "0i-MF", "Plant A - Bay 2", "2020-07-02"),
    ("FAN-VMC-04", "VB-80 Vertical Mill 4", "Vertical machining centre", "Demo Builder A", "FANUC", "0i-MF Plus", "0i-MF", "Plant A - Bay 2", "2021-01-20"),
    ("FAN-VMC-05", "VB-100 Vertical Mill 5", "Vertical machining centre", "Demo Builder A", "FANUC", "0i-MF Plus", "0i-MF", "Plant B - Line 1", "2022-05-09"),
    ("FAN-VMC-06", "VB-100 Vertical Mill 6", "Vertical machining centre", "Demo Builder A", "FANUC", "0i-MF Plus", "0i-MF", "Plant B - Line 1", "2023-02-14"),
    ("SIE-HMC-01", "Horizontal Centre 1", "Horizontal machining centre", "Demo Builder B", "Siemens", "SINUMERIK 828D", "828D", "Plant A - Bay 3", "2018-09-03"),
    ("SIE-HMC-02", "Horizontal Centre 2", "Horizontal machining centre", "Demo Builder B", "Siemens", "SINUMERIK 828D", "828D", "Plant A - Bay 3", "2018-09-10"),
    ("SIE-LTH-01", "Turning Centre 1", "CNC lathe", "Demo Builder C", "Siemens", "SINUMERIK 828D", "828D", "Plant A - Bay 4", "2019-11-25"),
    ("SIE-LTH-02", "Turning Centre 2", "CNC lathe", "Demo Builder C", "Siemens", "SINUMERIK 828D", "828D", "Plant B - Line 2", "2020-04-06"),
    ("SIE-VMC-01", "Vertical Centre S1", "Vertical machining centre", "Demo Builder B", "Siemens", "SINUMERIK 828D", "828D", "Plant B - Line 2", "2021-08-16"),
    ("SIE-VMC-02", "Vertical Centre S2", "Vertical machining centre", "Demo Builder B", "Siemens", "SINUMERIK 828D", "828D", "Plant B - Line 3", "2022-10-03"),
    ("MIT-LTH-01", "Lathe M1", "CNC lathe", "Demo Builder D", "Mitsubishi", "M70V Type A", "M70V", "Plant A - Bay 5", "2017-06-12"),
    ("MIT-LTH-02", "Lathe M2", "CNC lathe", "Demo Builder D", "Mitsubishi", "M70V Type A", "M70V", "Plant A - Bay 5", "2017-06-19"),
    ("MIT-VMC-01", "Vertical Mill M1", "Vertical machining centre", "Demo Builder E", "Mitsubishi", "M70V Type B", "M70V", "Plant B - Line 3", "2019-02-25"),
    ("MIT-VMC-02", "Vertical Mill M2", "Vertical machining centre", "Demo Builder E", "Mitsubishi", "M70V Type B", "M70V", "Plant B - Line 3", "2020-12-07"),
    ("MIT-MTC-01", "Mill-Turn M1", "Mill-turn centre", "Demo Builder D", "Mitsubishi", "M730VW", "M700V", "Plant B - Line 4", "2021-03-29"),
    ("MIT-MTC-02", "Mill-Turn M2", "Mill-turn centre", "Demo Builder D", "Mitsubishi", "M730VW", "M700V", "Plant B - Line 4", "2022-09-12"),
]


@dataclass(frozen=True)
class AlarmProfile:
    code: str
    category: str
    seasonal: bool  # thermal/coolant/lube: summer peak
    severity_weights: tuple[float, float, float, float]  # critical, high, medium, low
    causes: tuple[str, ...]
    fixes: tuple[str, ...]


# Alarm numbers chosen to exist in the supplied manuals so Diagnose can connect history and manual
# evidence; the descriptive phrases are synthetic test text.
ALARMS: dict[str, list[AlarmProfile]] = {
    "FANUC": [
        AlarmProfile("1001", "Lubrication", True, (0.05, 0.35, 0.45, 0.15),
                     ("Way lube reservoir below minimum level", "Lube line blocked at distributor"),
                     ("Refilled way lube reservoir and cycled lube pump", "Cleared distributor block and purged line")),
        AlarmProfile("1002", "Pneumatics", False, (0.10, 0.40, 0.40, 0.10),
                     ("Shop air supply pressure drop", "Leaking regulator diaphragm"),
                     ("Restored shop air supply and verified regulator", "Replaced regulator")),
        AlarmProfile("1005", "Spindle cooling", True, (0.20, 0.45, 0.30, 0.05),
                     ("Spindle chiller fan blocked by debris", "Chiller coolant level low"),
                     ("Cleaned chiller condenser and fan", "Topped up chiller coolant")),
        AlarmProfile("1006", "Coolant", True, (0.05, 0.30, 0.45, 0.20),
                     ("High-pressure coolant filter clogged", "Coolant pump overload"),
                     ("Replaced HP coolant filter element", "Reset pump overload and checked current")),
        AlarmProfile("1014", "Safety", False, (0.02, 0.18, 0.50, 0.30),
                     ("Door interlock switch misaligned", "Interlock cable damaged"),
                     ("Realigned door interlock switch", "Replaced interlock cable")),
        AlarmProfile("1011", "Tool changer", False, (0.10, 0.45, 0.35, 0.10),
                     ("Carousel position count lost after power interruption",),
                     ("Re-referenced carousel with M61 procedure",)),
        AlarmProfile("1015", "Probe", False, (0.0, 0.10, 0.40, 0.50),
                     ("Probe battery depleted",), ("Replaced probe battery",)),
    ],
    "Siemens": [
        AlarmProfile("2000", "PLC", False, (0.35, 0.40, 0.20, 0.05),
                     ("PLC cycle overrun after program change", "PLC communication interruption"),
                     ("Restored previous PLC project and restarted control", "Reseated PLC communication cable")),
        AlarmProfile("2130", "Power supply", False, (0.30, 0.45, 0.20, 0.05),
                     ("24 V supply undervoltage during start-up",), ("Replaced 24 V power supply module",)),
        AlarmProfile("4225", "Configuration", False, (0.05, 0.25, 0.50, 0.20),
                     ("Rotary axis machine data reset after software update",), ("Restored axis machine data",)),
        AlarmProfile("14182", "Programming", False, (0.0, 0.10, 0.50, 0.40),
                     ("ISO-mode program used conflicting H and D values",), ("Corrected NC program offsets",)),
        AlarmProfile("61809", "Cycles", False, (0.0, 0.10, 0.45, 0.45),
                     ("Drilling cycle position outside permitted range",), ("Corrected cycle parameters",)),
        AlarmProfile("4270", "Configuration", True, (0.05, 0.30, 0.45, 0.20),
                     ("NCK I/O assignment lost after module exchange",), ("Reactivated NCK I/O machine data",)),
    ],
    "Mitsubishi": [
        AlarmProfile("S01 0046", "Servo", True, (0.25, 0.45, 0.25, 0.05),
                     ("Servo motor overheating under high ambient temperature", "Motor fan blocked"),
                     ("Cleaned motor fan and reduced duty cycle", "Replaced motor fan")),
        AlarmProfile("M01 0001", "Operation", False, (0.0, 0.20, 0.50, 0.30),
                     ("Axis moved past dog during manual reference return",), ("Returned axis and repeated reference",)),
        AlarmProfile("T01 0116", "Battery", False, (0.05, 0.30, 0.45, 0.20),
                     ("NC control unit battery voltage low",), ("Replaced NC battery with power on",)),
        AlarmProfile("Y02 0051", "Communication", False, (0.30, 0.45, 0.20, 0.05),
                     ("Drive communication cable connector loose", "Electrical noise on drive bus"),
                     ("Reseated drive communication connector", "Improved cable shielding and grounding")),
        AlarmProfile("P39", "Programming", False, (0.0, 0.05, 0.45, 0.50),
                     ("Program used a G code outside the control specification",), ("Edited program",)),
        AlarmProfile("M01 0003", "Operation", False, (0.0, 0.15, 0.50, 0.35),
                     ("Reference return started in wrong direction",), ("Corrected reference return direction",)),
    ],
}

TREND = {"FANUC": 0.022, "Siemens": -0.018, "Mitsubishi": 0.0}  # monthly log-growth
BASE_RATE = {"FANUC": 3.2, "Siemens": 3.6, "Mitsubishi": 3.0}  # mean incidents / machine / month at t=0
SEVERITIES = ("critical", "high", "medium", "low")
DOWNTIME_MEDIAN = {"critical": 300, "high": 120, "medium": 45, "low": 15}
TECHS = ("Technician T01", "Technician T02", "Technician T03", "Technician T04", "Technician T05")


def month_starts(end_exclusive: date, months: int) -> list[date]:
    out = []
    y, m = end_exclusive.year, end_exclusive.month
    for _ in range(months):
        m -= 1
        if m == 0:
            y, m = y - 1, 12
        out.append(date(y, m, 1))
    return sorted(out)


def generate(out_dir: Path, today: date | None = None) -> dict[str, int | str]:
    rng = np.random.default_rng(SEED)
    today = today or datetime.now(UTC).date()
    end = date(today.year, today.month, 1)
    months = month_starts(end, MONTHS)
    out_dir.mkdir(parents=True, exist_ok=True)

    with (out_dir / "machines.csv").open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["machine_code", "machine_name", "machine_type", "manufacturer", "controller_brand",
                    "controller_model", "controller_series", "location", "installation_date", "status",
                    "operating_hours", "is_synthetic"])
        for code, name, mtype, builder, brand, model, series, loc, inst in MACHINES:
            hours = int((today - date.fromisoformat(inst)).days * 24 * 0.45)
            w.writerow([code, name, mtype, builder, brand, model, series, loc, inst, "active", hours, "true"])

    rows: list[dict[str, object]] = []
    for idx, (mcode, _n, _t, _b, brand, _cm, _s, _l, inst) in enumerate(MACHINES):
        profiles = ALARMS[brand]
        chronic = {profiles[idx % len(profiles)].code, profiles[(idx * 3 + 1) % len(profiles)].code}
        weights = np.array([4.0 if p.code in chronic else 1.0 for p in profiles])
        machine_factor = 0.8 + 0.4 * rng.random()
        for t, mstart in enumerate(months):
            season = 1.0 + 0.35 * math.sin(2 * math.pi * (mstart.month - 4) / 12)  # peak ~July
            lam = BASE_RATE[brand] * machine_factor * math.exp(TREND[brand] * t)
            for p_i, p in enumerate(profiles):
                share = weights[p_i] / weights.sum()
                mult = season if p.seasonal else 1.0 + 0.08 * math.sin(2 * math.pi * (mstart.month - 1) / 12)
                for _ in range(rng.poisson(lam * share * mult)):
                    next_month = date(mstart.year + (mstart.month // 12), mstart.month % 12 + 1, 1)
                    span = (next_month - mstart).days
                    day = int(rng.integers(0, span))
                    hour = int(rng.choice([7, 9, 11, 14, 16, 19, 22, 2], p=[.14, .16, .14, .16, .14, .11, .09, .06]))
                    diag = datetime(mstart.year, mstart.month, 1, hour, int(rng.integers(0, 60)), tzinfo=UTC) + \
                        timedelta(days=day)
                    if diag.date() >= today:
                        continue
                    sev = str(rng.choice(SEVERITIES, p=np.array(p.severity_weights) / sum(p.severity_weights)))
                    downtime = int(max(5, rng.lognormal(math.log(DOWNTIME_MEDIAN[sev]), 0.6)))
                    age_days = (today - diag.date()).days
                    if age_days <= 21 and rng.random() < 0.5:
                        status = str(rng.choice(["open", "in_progress"], p=[0.6, 0.4]))
                    elif rng.random() < 0.04:
                        status = "not_resolved"
                    else:
                        status = "resolved"
                    resolved = diag + timedelta(minutes=int(downtime * (1.0 + rng.random()))) \
                        if status == "resolved" else None
                    shift = "day" if 6 <= hour < 14 else "evening" if 14 <= hour < 22 else "night"
                    ci = int(rng.integers(0, len(p.causes)))
                    rows.append({
                        "machine_code": mcode, "alarm_code": p.code, "alarm_category": p.category,
                        "fault_description": f"[SYNTHETIC] Alarm {p.code} reported on {mcode}",
                        "root_cause": f"[SYNTHETIC] {p.causes[ci]}" if status != "open" else "",
                        "severity": sev, "diagnosed_at": diag.isoformat(), "shift": shift,
                        "diagnosed_by": str(rng.choice(TECHS)),
                        "troubleshooting": f"[SYNTHETIC] Checked alarm history and inspected {p.category.lower()} system"
                        if status != "open" else "",
                        "resolution": f"[SYNTHETIC] {p.fixes[min(ci, len(p.fixes) - 1)]}" if status == "resolved" else "",
                        "resolved_at": resolved.isoformat() if resolved else "",
                        "downtime_minutes": downtime if status in ("resolved", "not_resolved") else "",
                        "status": status,
                        "maintenance_type": "corrective" if rng.random() < 0.85 else "preventive",
                        "operating_hours_at_fault": int((diag.date() - date.fromisoformat(inst)).days * 24 * 0.45),
                        "cost_impact": round(downtime * float(rng.uniform(1.5, 4.0)), 2),
                        "is_synthetic": "true",
                    })
    rows.sort(key=lambda r: str(r["diagnosed_at"]))
    with (out_dir / "fault_history.csv").open("w", newline="", encoding="utf-8") as fh:
        dw = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        dw.writeheader()
        dw.writerows(rows)
    if len(rows) < TARGET_MIN_ROWS:
        raise RuntimeError(f"Generator produced {len(rows)} rows; expected at least {TARGET_MIN_ROWS}.")
    return {"machines": len(MACHINES), "fault_records": len(rows), "months": MONTHS,
            "first_month": months[0].isoformat(), "last_month": months[-1].isoformat()}
