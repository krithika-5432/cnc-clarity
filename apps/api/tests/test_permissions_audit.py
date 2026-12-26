from __future__ import annotations

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from cnc_clarity.auth.permissions import PERMISSIONS, has_permission
from cnc_clarity.core import ratelimit
from cnc_clarity.core.errors import RateLimited
from tests.conftest import APP_URL, OWNER_URL

ADMIN_GETS = ["/api/v1/admin/users", "/api/v1/admin/audit", "/api/v1/admin/system", "/api/v1/ingestion/jobs"]


def test_default_deny_unknown_permission():
    assert not has_permission("admin", "something:undefined")
    assert not has_permission("superuser", "history:read")


def test_permission_matrix_is_monotonic():
    order = ["viewer", "operator", "technician", "engineer", "admin"]
    for perm in PERMISSIONS:
        granted = [has_permission(r, perm) for r in order]
        assert granted == sorted(granted)  # once granted, all higher roles have it


@pytest.mark.parametrize("role", ["viewer", "operator", "technician", "engineer"])
def test_lower_roles_get_403_on_admin_routes(client, as_role, role):
    headers = as_role(role)
    for path in ADMIN_GETS:
        assert client.get(path).status_code == 403, path
    assert client.post("/api/v1/forecasting/train", headers=headers).status_code == 403
    assert client.post("/api/v1/ingestion/start", headers=headers).status_code == 403


def test_admin_can_access_admin_routes(client, as_role):
    as_role("admin")
    for path in ADMIN_GETS[:2]:
        assert client.get(path).status_code == 200


def test_admin_cannot_demote_self(client, as_role):
    headers = as_role("admin")
    me = client.get("/api/v1/auth/me").json()
    r = client.patch(f"/api/v1/admin/users/{me['id']}", json={"role": "viewer"}, headers=headers)
    assert r.status_code == 403


def test_audit_log_is_append_only_for_app_role_and_owner():
    app = create_engine(APP_URL)
    with app.begin() as c:
        c.execute(text("insert into audit_log (id, action, resource_type, result) "
                       "values (gen_random_uuid(), 'test', 'test', 'success')"))
    with pytest.raises(DBAPIError), app.begin() as c:
        c.execute(text("update audit_log set action = 'tampered'"))
    with pytest.raises(DBAPIError), app.begin() as c:
        c.execute(text("delete from audit_log"))
    owner = create_engine(OWNER_URL)
    with pytest.raises(DBAPIError), owner.begin() as c:
        c.execute(text("update audit_log set action = 'tampered'"))


def test_app_role_has_no_ddl():
    app = create_engine(APP_URL)
    with pytest.raises(DBAPIError), app.begin() as c:
        c.execute(text("create table should_fail (id int)"))


def test_rate_limit_enforced():
    for _ in range(3):
        ratelimit.enforce("t", "user", limit=3, window=60)
    with pytest.raises(RateLimited):
        ratelimit.enforce("t", "user", limit=3, window=60)


def test_rate_limit_with_redis_backend():
    import fakeredis

    from cnc_clarity.core.redis_client import set_client

    set_client(fakeredis.FakeRedis())
    try:
        for _ in range(2):
            ratelimit.enforce("r", "u", limit=2, window=60)
        with pytest.raises(RateLimited):
            ratelimit.enforce("r", "u", limit=2, window=60)
    finally:
        set_client(None)


def test_login_after_failed_attempt_with_redis_backend(client):
    # Regression: peek() read the failure counter as bytes and crashed (HTTP 500) once Redis was in use.
    import fakeredis

    from cnc_clarity.core.redis_client import set_client
    from tests.conftest import make_user

    set_client(fakeredis.FakeRedis())
    try:
        make_user("redis-login@plant.test", "viewer")
        bad = client.post("/api/v1/auth/login", json={"email": "redis-login@plant.test", "password": "wrong-pass-1"})
        assert bad.status_code == 401
        assert ratelimit.peek("login_fail:redis-login@plant.test") == 1
        ok = client.post("/api/v1/auth/login", json={"email": "redis-login@plant.test",
                                                      "password": "Correct-Horse-42x"})
        assert ok.status_code == 200
    finally:
        set_client(None)


def test_security_headers_present(client):
    r = client.get("/api/v1/health/live")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert "frame-ancestors 'none'" in r.headers["content-security-policy"]
