from __future__ import annotations

import hashlib

from sqlalchemy import text

from cnc_clarity.db.session import session_scope

MACHINE = {"machine_name": "Test Mill", "machine_code": "TST-01", "machine_type": "Vertical machining centre",
           "controller_brand": "FANUC", "controller_series": "0i-MF", "location": "Plant T"}

CSV_HEADER = "machine_code,alarm_code,severity,diagnosed_at,status,resolved_at,downtime_minutes,resolution\n"


def _create_machine(client, headers, **over):
    r = client.post("/api/v1/machines", json={**MACHINE, **over}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def _import(client, headers, rows: str):
    content = (CSV_HEADER + rows).encode()
    files = {"file": ("h.csv", content, "text/csv")}
    preview = client.post("/api/v1/history/import/preview", files=files, headers=headers).json()
    return content, preview


def test_machine_crud_and_permissions(client, as_role):
    headers = as_role("technician")
    m = _create_machine(client, headers)
    assert client.get(f"/api/v1/machines/{m['id']}").json()["machine_code"] == "TST-01"
    r = client.patch(f"/api/v1/machines/{m['id']}", json={"location": "Plant U"}, headers=headers)
    assert r.json()["location"] == "Plant U"
    assert client.post("/api/v1/machines", json=MACHINE, headers=headers).status_code == 409
    assert client.delete(f"/api/v1/machines/{m['id']}", headers=headers).status_code == 200


def test_viewer_cannot_write_machines(client, as_role):
    headers = as_role("viewer")
    assert client.post("/api/v1/machines", json=MACHINE, headers=headers).status_code == 403


def test_csv_import_validation_never_discards_silently(client, as_role):
    headers = as_role("engineer")
    _create_machine(client, headers)
    content, preview = _import(client, headers,
                               "TST-01,1001,high,2026-01-05T10:00:00Z,resolved,2026-01-05T11:00:00Z,60,Refilled\n"
                               "NOPE-9,1002,high,2026-01-06T10:00:00Z,open,,,\n"
                               "TST-01,1002,extreme,not-a-date,open,,-5,\n")
    assert preview["valid_rows"] == 1
    assert not preview["can_import"]
    fields = {e["field"] for e in preview["errors"]}
    assert {"machine_code", "severity", "diagnosed_at", "downtime_minutes"} <= fields
    r = client.post("/api/v1/history/import/confirm", files={"file": ("h.csv", content, "text/csv")},
                    data={"checksum": preview["checksum"]}, headers=headers)
    assert r.status_code == 422  # nothing imported while errors exist
    with session_scope() as db:
        assert db.execute(text("select count(*) from fault_history")).scalar() == 0


def test_csv_import_confirm_and_audit(client, as_role):
    headers = as_role("engineer")
    _create_machine(client, headers)
    content, preview = _import(client, headers,
                               "TST-01,1001,high,2026-01-05T10:00:00Z,resolved,2026-01-05T11:00:00Z,60,Refilled\n"
                               "TST-01,1001,medium,2026-02-05T10:00:00Z,resolved,2026-02-05T10:30:00Z,30,Refilled\n")
    assert preview["can_import"]
    bad = client.post("/api/v1/history/import/confirm", files={"file": ("h.csv", content + b"\n", "text/csv")},
                      data={"checksum": preview["checksum"]}, headers=headers)
    assert bad.status_code == 409
    r = client.post("/api/v1/history/import/confirm", files={"file": ("h.csv", content, "text/csv")},
                    data={"checksum": hashlib.sha256(content).hexdigest()}, headers=headers)
    assert r.status_code == 200 and r.json()["imported"] == 2
    with session_scope() as db:
        assert db.execute(text("select count(*) from audit_log where action='fault_history.import'")).scalar() == 1
        assert db.execute(text("select bool_or(is_synthetic) from fault_history")).scalar() is False


def test_technician_import_forbidden(client, as_role):
    headers = as_role("technician")
    r = client.post("/api/v1/history/import/preview", files={"file": ("h.csv", b"x", "text/csv")}, headers=headers)
    assert r.status_code == 403


def test_history_list_filter_sort_paginate_and_edit_audit(client, as_role):
    headers = as_role("admin")
    _create_machine(client, headers)
    rows = "".join(f"TST-01,{1000 + i % 3},{['low', 'medium', 'high'][i % 3]},2026-0{1 + i % 6}-1{i % 9}T08:00:00Z,"
                   f"resolved,2026-0{1 + i % 6}-1{i % 9}T09:00:00Z,{10 * (i + 1)},Fix {i}\n" for i in range(30))
    content, preview = _import(client, headers, rows)
    assert preview["can_import"], preview["errors"]
    client.post("/api/v1/history/import/confirm", files={"file": ("h.csv", content, "text/csv")},
                data={"checksum": preview["checksum"]}, headers=headers)
    page1 = client.get("/api/v1/history?page_size=25").json()
    assert page1["total"] == 30 and len(page1["items"]) == 25
    page2 = client.get("/api/v1/history?page_size=25&page=2").json()
    assert len(page2["items"]) == 5
    high = client.get("/api/v1/history?severity=high").json()
    assert high["total"] == 10 and all(i["severity"] == "high" for i in high["items"])
    by_dt = client.get("/api/v1/history?sort=downtime&order=desc").json()["items"]
    assert by_dt[0]["downtime_minutes"] == 300
    inc = by_dt[0]["id"]
    r = client.patch(f"/api/v1/history/{inc}", json={"root_cause": "Edited cause"}, headers=headers)
    assert r.status_code == 200
    detail = client.get(f"/api/v1/history/{inc}").json()
    assert detail["root_cause"] == "Edited cause"
    assert detail["change_history"][0]["after"] == {"root_cause": "Edited cause"}
    assert client.patch(f"/api/v1/history/{inc}", json={"provenance": "x"}, headers=headers).status_code == 422


def test_insights_aggregates_match_sql(client, as_role):
    headers = as_role("admin")
    _create_machine(client, headers)
    content, preview = _import(client, headers,
                               "TST-01,1001,high,2026-01-05T10:00:00Z,resolved,2026-01-05T11:00:00Z,60,a\n"
                               "TST-01,1001,critical,2026-01-06T10:00:00Z,open,,,\n"
                               "TST-01,1002,low,2026-02-05T10:00:00Z,resolved,2026-02-05T10:30:00Z,30,b\n")
    client.post("/api/v1/history/import/confirm", files={"file": ("h.csv", content, "text/csv")},
                data={"checksum": preview["checksum"]}, headers=headers)
    s = client.get("/api/v1/insights/summary").json()
    assert s["total_incidents"] == 3
    assert s["high_severity"] == 2
    assert s["open_faults"] == 1
    assert s["mean_time_to_resolve_minutes"] == 45.0
    sev = {x["severity"]: x["count"] for x in client.get("/api/v1/insights/severity").json()}
    assert sev == {"critical": 1, "high": 1, "medium": 0, "low": 1}
    rec = client.get("/api/v1/insights/recurring-alarms").json()
    assert rec[0]["alarm_code"] == "1001" and rec[0]["count"] == 2
    trend = client.get("/api/v1/insights/trends").json()
    assert [t["count"] for t in trend] == [2, 1]
    empty = client.get("/api/v1/insights/summary?date_from=2030-01-01").json()
    assert empty["total_incidents"] == 0 and empty["mean_time_to_resolve_minutes"] is None  # not a fake zero
    csv_text = client.get("/api/v1/insights/export").text
    assert csv_text.count("\n") == 4 and ",real," in csv_text
