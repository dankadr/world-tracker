"""Tests for visited-regions endpoints."""

from unittest.mock import MagicMock


async def test_get_visited_no_auth(client):
    """Returns 401 when no Authorization header is provided."""
    resp = await client.get("/api/visited/ch")
    assert resp.status_code == 401


async def test_get_visited_missing_bearer(client):
    """Returns 401 when Authorization header is malformed."""
    resp = await client.get("/api/visited/ch", headers={"Authorization": "Basic abc"})
    assert resp.status_code == 401


async def test_get_visited_invalid_country(client, auth_headers):
    """Returns 400 for an unknown country ID."""
    resp = await client.get("/api/visited/unknowncountry", headers=auth_headers)
    assert resp.status_code == 400


async def test_get_visited_no_record(client, auth_headers, mock_db):
    """Returns empty data when the user has no visits for this country."""
    mock_db.execute.return_value.scalar_one_or_none.return_value = None
    resp = await client.get("/api/visited/ch", headers=auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["country_id"] == "ch"
    assert data["regions"] == []
    assert data["dates"] == {}
    assert data["notes"] == {}
    assert data["wishlist"] == []


async def test_get_visited_with_existing_record(client, auth_headers, mock_db):
    """Returns the stored regions when a record exists."""
    record = MagicMock()
    record.regions = ["ZH", "BE"]
    record.dates = {"ZH": "2024-01-15"}
    record.notes = {}
    record.wishlist = []
    mock_db.execute.return_value.scalar_one_or_none.return_value = record

    resp = await client.get("/api/visited/ch", headers=auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["regions"] == ["ZH", "BE"]
    assert data["dates"] == {"ZH": "2024-01-15"}


async def test_put_visited_creates_new_record(client, auth_headers, mock_db):
    """PUT creates a new record and returns the saved regions."""
    mock_db.execute.return_value.scalar_one_or_none.return_value = None

    resp = await client.put(
        "/api/visited/ch",
        headers=auth_headers,
        json={"regions": ["ZH", "BE"], "dates": {}, "notes": {}, "wishlist": []},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["country_id"] == "ch"
    assert data["regions"] == ["ZH", "BE"]


async def test_put_visited_invalid_country(client, auth_headers):
    """PUT returns 400 for an invalid country ID."""
    resp = await client.put(
        "/api/visited/invalid",
        headers=auth_headers,
        json={"regions": ["X1"]},
    )
    assert resp.status_code == 400


async def test_patch_visited_invalid_action(client, auth_headers):
    """PATCH returns 400 when action is not 'add' or 'remove'."""
    resp = await client.patch(
        "/api/visited/ch",
        headers=auth_headers,
        json={"region": "ZH", "action": "upsert"},
    )
    assert resp.status_code == 400


async def test_get_all_visited_no_auth(client):
    """Returns 401 when requesting all-visited without auth."""
    resp = await client.get("/api/visited/all")
    assert resp.status_code == 401


async def test_get_all_visited_empty(client, auth_headers, mock_db):
    """Returns empty regions and world list when nothing is visited."""
    mock_db.execute.return_value.scalars.return_value.all.return_value = []
    mock_db.execute.return_value.scalar_one_or_none.return_value = None

    resp = await client.get("/api/visited/all", headers=auth_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["regions"] == {}
    assert data["world"] == []


async def test_batch_rejects_more_than_50_actions(client, auth_headers, mock_db):
    """POST /api/batch returns 422 when more than 50 actions are submitted.

    Pydantic validation must fire before any business logic — the DB must not be touched.
    """
    actions = [
        {"action": "region_toggle", "payload": {"country_id": "ch", "region": f"r{i}", "action": "add"}}
        for i in range(51)
    ]
    resp = await client.post("/api/batch", json={"actions": actions}, headers=auth_headers)
    assert resp.status_code == 422
    mock_db.execute.assert_not_called()


async def test_batch_accepts_exactly_50_actions(client, auth_headers, mock_db):
    """POST /api/batch accepts exactly 50 actions without error."""
    mock_db.execute.return_value.scalar_one_or_none.return_value = None
    mock_db.execute.return_value.scalars.return_value.all.return_value = []
    actions = [
        {"action": "world_toggle", "payload": {"country": f"c{i}", "action": "add"}}
        for i in range(50)
    ]
    resp = await client.post("/api/batch", json={"actions": actions}, headers=auth_headers)
    assert resp.status_code == 200


async def test_batch_region_toggles_use_bounded_db_queries(client, auth_headers, mock_db):
    """50 region_toggle actions on the same country should hit the DB at most 3 times
    (1 bulk SELECT + 1 bulk SELECT for world + commit), not once per action."""
    call_count = 0
    original_execute = mock_db.execute

    async def counting_execute(stmt, *args, **kwargs):
        nonlocal call_count
        call_count += 1
        return await original_execute(stmt, *args, **kwargs)

    mock_db.execute = counting_execute

    actions = [
        {"action": "region_toggle", "payload": {"country_id": "ch", "region": f"r{i}", "action": "add"}}
        for i in range(10)
    ]
    resp = await client.post("/api/batch", json={"actions": actions}, headers=auth_headers)
    assert resp.status_code == 200
    # Pre-fetch pattern: 1 SELECT for all ch VisitedRegions rows (no world actions)
    # Without the fix: 10 SELECT queries
    assert call_count <= 3, f"Expected at most 3 DB queries, got {call_count}"


async def test_argentina_visited_round_trip(client, auth_headers, mock_db):
    """Argentina (ar) is allowlisted: a saved province reads back."""
    mock_db.execute.return_value.scalar_one_or_none.return_value = None
    resp = await client.put(
        "/api/visited/ar",
        headers=auth_headers,
        json={"regions": ["Z", "V"], "dates": {}, "notes": {}, "wishlist": []},
    )
    assert resp.status_code == 200
    assert resp.json()["country_id"] == "ar"
    assert resp.json()["regions"] == ["Z", "V"]

    # The record handed to db.add is what a later GET would load.
    saved_record = mock_db.add.call_args[0][0]
    assert saved_record.country_id == "ar"
    mock_db.execute.return_value.scalar_one_or_none.return_value = saved_record
    resp = await client.get("/api/visited/ar", headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json()["country_id"] == "ar"
    assert resp.json()["regions"] == ["Z", "V"]


def test_frontend_registry_countries_are_allowlisted():
    """Every tracker in src/config/countries.json must pass the backend gate.

    Regression: Netherlands (nl) shipped in the frontend registry without
    being added to VALID_COUNTRIES, so every authenticated visited call
    for it returned HTTP 400.
    """
    import json
    from pathlib import Path

    from main import VALID_COUNTRIES

    registry = (
        Path(__file__).resolve().parents[2] / "src" / "config" / "countries.json"
    )
    tracker_ids = {c["id"] for c in json.loads(registry.read_text())}
    assert tracker_ids <= VALID_COUNTRIES, (
        f"frontend trackers missing from VALID_COUNTRIES: "
        f"{sorted(tracker_ids - VALID_COUNTRIES)}"
    )


async def test_greece_visited_endpoints(client, auth_headers, mock_db):
    """Greece (gr) is allowlisted on every authenticated visited path."""
    mock_db.execute.return_value.scalar_one_or_none.return_value = None

    resp = await client.get("/api/visited/gr", headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json()["country_id"] == "gr"
    assert resp.json()["regions"] == []

    resp = await client.put(
        "/api/visited/gr",
        headers=auth_headers,
        json={"regions": ['A1', 'M'], "dates": {}, "notes": {}, "wishlist": []},
    )
    assert resp.status_code == 200
    assert resp.json()["regions"] == ['A1', 'M']

    saved_record = mock_db.add.call_args[0][0]
    assert saved_record.country_id == "gr"
    mock_db.execute.return_value.scalar_one_or_none.return_value = saved_record

    resp = await client.patch(
        "/api/visited/gr",
        headers=auth_headers,
        json={"region": "J", "action": "add"},
    )
    assert resp.status_code == 200
    assert resp.json()["regions"] == ['A1', 'M', 'J']

    resp = await client.patch(
        "/api/visited/gr/wishlist",
        headers=auth_headers,
        json={"region": "L", "action": "add"},
    )
    assert resp.status_code == 200
    assert resp.json()["wishlist"] == ["L"]

    mock_db.execute.return_value.scalars.return_value.all.return_value = [saved_record]
    resp = await client.post(
        "/api/batch",
        headers=auth_headers,
        json={
            "actions": [
                {
                    "action": "region_toggle",
                    "payload": {"country_id": "gr", "region": "K", "action": "add"},
                }
            ]
        },
    )
    assert resp.status_code == 200
    assert resp.json()["results"] == [{"action": "region_toggle", "ok": True}]


async def test_south_africa_visited_round_trip(client, auth_headers, mock_db):
    """South Africa (za) is allowlisted: a saved province reads back."""
    mock_db.execute.return_value.scalar_one_or_none.return_value = None
    resp = await client.put(
        "/api/visited/za",
        headers=auth_headers,
        json={"regions": ["EC", "FS"], "dates": {}, "notes": {}, "wishlist": []},
    )
    assert resp.status_code == 200
    assert resp.json()["country_id"] == "za"
    assert resp.json()["regions"] == ["EC", "FS"]

    # The record handed to db.add is what a later GET would load.
    saved_record = mock_db.add.call_args[0][0]
    assert saved_record.country_id == "za"
    mock_db.execute.return_value.scalar_one_or_none.return_value = saved_record
    resp = await client.get("/api/visited/za", headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json()["country_id"] == "za"
    assert resp.json()["regions"] == ["EC", "FS"]
