from __future__ import annotations

import re
from email import message_from_bytes, policy

from sqlalchemy import text

from cnc_clarity.config import get_settings
from cnc_clarity.db.session import session_scope
from tests.conftest import login, make_user


def _token(path):
    body = message_from_bytes(path.read_bytes(), policy=policy.default).get_content()
    return re.search(r"token=([A-Za-z0-9_\-]+)", body).group(1)


def test_register_assigns_safe_default_role_and_rejects_role_field(client):
    r = client.post("/api/v1/auth/register", json={"full_name": "New Person", "email": "new@plant.test",
                                                    "password": "Very-Secure-Pass-1", "role": "admin"})
    assert r.status_code == 422  # unknown field rejected: cannot self-assign a role
    r = client.post("/api/v1/auth/register", json={"full_name": "New Person", "email": "new@plant.test",
                                                    "password": "Very-Secure-Pass-1"})
    assert r.status_code == 201
    assert r.json()["role"] == "viewer"


def test_register_rejects_weak_password(client):
    r = client.post("/api/v1/auth/register", json={"full_name": "Weak", "email": "weak@plant.test", "password": "short"})
    assert r.status_code == 422


def test_password_is_argon2id(client):
    make_user("hash@plant.test", "viewer")
    with session_scope() as db:
        h = db.execute(text("select password_hash from users where email='hash@plant.test'")).scalar()
    assert h.startswith("$argon2id$")


def test_login_sets_httponly_cookies_and_me(client):
    make_user("op@plant.test", "operator")
    r = client.post("/api/v1/auth/login", json={"email": "op@plant.test", "password": "Correct-Horse-42x"})
    assert r.status_code == 200
    raw = r.headers.get_list("set-cookie")
    access = next(c for c in raw if c.startswith("cc_access="))
    refresh = next(c for c in raw if c.startswith("cc_refresh="))
    assert "HttpOnly" in access and "HttpOnly" in refresh
    assert "Path=/api/v1/auth" in refresh
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200 and me.json()["role"] == "operator"
    assert "diagnose:save" in me.json()["permissions"]


def test_generic_login_error_does_not_reveal_account(client):
    make_user("exists@plant.test", "viewer")
    a = client.post("/api/v1/auth/login", json={"email": "exists@plant.test", "password": "wrong-password-1"})
    b = client.post("/api/v1/auth/login", json={"email": "nobody@plant.test", "password": "wrong-password-1"})
    assert a.status_code == b.status_code == 401
    assert a.json()["error"]["message"] == b.json()["error"]["message"]


def test_login_lockout_after_failures(client):
    make_user("lock@plant.test", "viewer")
    for _ in range(get_settings().login_max_failures):
        client.post("/api/v1/auth/login", json={"email": "lock@plant.test", "password": "bad-password-xx1"})
    r = client.post("/api/v1/auth/login", json={"email": "lock@plant.test", "password": "Correct-Horse-42x"})
    assert r.status_code == 429
    assert r.json()["error"]["code"] == "account_locked"


def test_refresh_rotation_and_reuse_detection(client):
    make_user("rot@plant.test", "viewer")
    login(client, "rot@plant.test")
    first = client.cookies.get("cc_refresh")
    r = client.post("/api/v1/auth/refresh")
    assert r.status_code == 200
    second = client.cookies.get("cc_refresh")
    assert second and second != first
    # Replay the rotated (old) token: whole family must be revoked.
    client.cookies.clear()
    client.cookies.set("cc_refresh", first)
    r = client.post("/api/v1/auth/refresh")
    assert r.status_code == 401 and r.json()["error"]["code"] == "refresh_reused"
    client.cookies.clear()
    client.cookies.set("cc_refresh", second)
    assert client.post("/api/v1/auth/refresh").status_code == 401
    with session_scope() as db:
        hashes = db.execute(text("select token_hash from refresh_tokens")).scalars().all()
    assert first not in hashes and second not in hashes  # stored hashed at rest


def test_csrf_required_for_authenticated_mutations(client):
    make_user("csrf@plant.test", "technician")
    headers = login(client, "csrf@plant.test")
    r = client.post("/api/v1/assistant/conversations", json={})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"
    r = client.post("/api/v1/assistant/conversations", json={}, headers=headers)
    assert r.status_code == 201


def test_cross_origin_post_rejected(client):
    r = client.post("/api/v1/auth/login", json={"email": "a@plant.test", "password": "x"},
                    headers={"origin": "https://evil.example.com"})
    assert r.status_code == 403


def test_same_host_origin_accepted_behind_tunnel(client):
    # A quick-tunnel hostname is not WEB_ORIGIN, but the browser's Origin matches the forwarded Host.
    make_user("tunnel@plant.test", "viewer")
    tunnel = {"host": "random-words.trycloudflare.com", "origin": "https://random-words.trycloudflare.com"}
    r = client.post("/api/v1/auth/login", json={"email": "tunnel@plant.test", "password": "Correct-Horse-42x"},
                    headers=tunnel)
    assert r.status_code == 200
    # The Origin host must match the Host exactly; a look-alike host is still rejected.
    r = client.post("/api/v1/auth/login", json={"email": "tunnel@plant.test", "password": "Correct-Horse-42x"},
                    headers={"host": "random-words.trycloudflare.com",
                             "origin": "https://random-words.trycloudflare.com.evil.example"})
    assert r.status_code == 403


def test_logout_and_session_revocation(client):
    make_user("sess@plant.test", "viewer")
    headers = login(client, "sess@plant.test")
    sessions = client.get("/api/v1/auth/sessions").json()
    assert len(sessions) == 1 and sessions[0]["current"]
    r = client.delete(f"/api/v1/auth/sessions/{sessions[0]['id']}", headers=headers)
    assert r.status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 401


def test_password_reset_flow_single_use(client):
    make_user("reset@plant.test", "viewer")
    r = client.post("/api/v1/auth/forgot-password", json={"email": "reset@plant.test"})
    assert r.status_code == 200
    r2 = client.post("/api/v1/auth/forgot-password", json={"email": "unknown@plant.test"})
    assert r2.json() == r.json()  # identical response for unknown accounts
    mails = list(get_settings().mail_outbox_dir.glob("*.eml"))
    assert len(mails) == 1
    token = _token(mails[0])
    r = client.post("/api/v1/auth/reset-password", json={"token": token, "password": "Brand-New-Pass-77"})
    assert r.status_code == 200
    r = client.post("/api/v1/auth/reset-password", json={"token": token, "password": "Another-Pass-778"})
    assert r.status_code == 400
    login(client, "reset@plant.test", "Brand-New-Pass-77")


def test_reset_token_not_logged(client, caplog):
    make_user("nolog@plant.test", "viewer")
    client.post("/api/v1/auth/forgot-password", json={"email": "nolog@plant.test"})
    token = _token(next(get_settings().mail_outbox_dir.glob("*.eml")))
    assert token not in caplog.text


def test_unauthenticated_requests_rejected(client):
    assert client.get("/api/v1/history").status_code == 401
    assert client.get("/api/v1/admin/users").status_code == 401


def test_create_admin_cli_strips_windows_line_ending(client, monkeypatch):
    # Piping a password on Windows ends the line with CRLF; the stored password must not keep the "\r".
    import io

    from cnc_clarity.cli import main

    monkeypatch.setattr("sys.stdin", io.StringIO("Windows-Pass-42x\r\n"))
    assert main(["create-admin", "--email", "cli@plant.test", "--name", "CLI Admin", "--password-stdin"]) == 0
    r = client.post("/api/v1/auth/login", json={"email": "cli@plant.test", "password": "Windows-Pass-42x"})
    assert r.status_code == 200


def test_trusted_origin_accepted(client, monkeypatch):
    # The Vercel frontend proxies /api/v1 to this API, so the browser Origin is the Vercel domain.
    monkeypatch.setattr(get_settings(), "trusted_origins", "https://cnc-clarity.vercel.app, https://other.example")
    make_user("vercel@plant.test", "viewer")
    body = {"email": "vercel@plant.test", "password": "Correct-Horse-42x"}
    ok = client.post("/api/v1/auth/login", json=body, headers={"origin": "https://cnc-clarity.vercel.app"})
    assert ok.status_code == 200
    bad = client.post("/api/v1/auth/login", json=body, headers={"origin": "https://evil.vercel.app"})
    assert bad.status_code == 403
