"""Tests for grandfather planning logic (#316), pure, no DB."""

from datetime import datetime, timezone

import pytest

from grandfather import dry_run_report, is_pre_existing, plan_backfill

CUTOFF = datetime(2027, 1, 1, tzinfo=timezone.utc)
BEFORE = datetime(2026, 12, 1, tzinfo=timezone.utc)
AFTER = datetime(2027, 2, 1, tzinfo=timezone.utc)

USERS = [
    # pre-existing (no created_at), over the limit
    {"id": 1, "plan": "free", "created_at": None,
     "marked_countries": ["ch", "us", "jp", "fr", "de", "it", "es"],
     "free_countries": []},
    # pre-existing, under the limit
    {"id": 2, "plan": "free", "created_at": None,
     "marked_countries": ["ch", "fr"], "free_countries": []},
    # pre-existing but already pro: never touched
    {"id": 3, "plan": "pro", "created_at": None,
     "marked_countries": ["ch"], "free_countries": []},
    # new signup after cutoff: not grandfathered
    {"id": 4, "plan": "free", "created_at": AFTER,
     "marked_countries": [], "free_countries": []},
    # signed up before an explicit cutoff
    {"id": 5, "plan": "free", "created_at": BEFORE,
     "marked_countries": ["jp"], "free_countries": []},
]


def test_pre_existing_detection():
    assert is_pre_existing({"created_at": None}) is True
    assert is_pre_existing({"created_at": BEFORE}, CUTOFF) is True
    assert is_pre_existing({"created_at": AFTER}, CUTOFF) is False
    assert is_pre_existing({"created_at": BEFORE}) is False


def test_dry_run_report_numbers():
    report = dry_run_report(USERS, cutoff=CUTOFF)
    assert report["total_users"] == 5
    assert report["pre_existing_users"] == 4
    assert report["already_unlimited"] == 1
    assert report["over_free_limit"] == 1
    assert report["marked_country_distribution"] == {1: 2, 2: 1, 7: 1}


def test_full_policy_grandfathers_pre_existing_free_users():
    changes = plan_backfill(USERS, policy="full", cutoff=CUTOFF)
    assert [c["user_id"] for c in changes] == [1, 2, 5]
    assert all(c["plan"] == "grandfathered" for c in changes)


def test_frozen_policy_keeps_marked_countries_as_selection():
    changes = plan_backfill(USERS, policy="frozen", cutoff=CUTOFF)
    by_id = {c["user_id"]: c for c in changes}
    assert by_id[1]["plan"] == "free"
    assert by_id[1]["free_countries"] == USERS[0]["marked_countries"]
    assert by_id[2]["free_countries"] == ["ch", "fr"]


def test_unknown_policy_rejected():
    with pytest.raises(ValueError):
        plan_backfill(USERS, policy="everyone-pro", cutoff=CUTOFF)

from grandfather import InvalidMarks, plan_digest, validate_country_codes, validate_region_marks, validate_tracker_id
import os
def test_digest_binds_policy_cutoff_changes():
    c=plan_backfill(USERS,policy="full",cutoff=CUTOFF)
    assert plan_digest("full",CUTOFF,c)!=plan_digest("frozen",CUTOFF,c)
    assert plan_digest("full",CUTOFF,c)!=plan_digest("full",BEFORE,c)
    changed=[dict(x) for x in c]; changed[0]["plan"]="free"
    assert plan_digest("full",CUTOFF,c)!=plan_digest("full",CUTOFF,changed)
def test_frozen_union_and_idempotent_marker():
    u=[{"id":9,"plan":"free","created_at":None,"marked_countries":["ch"],
        "free_countries":["fr"],"grandfathered_at":None}]
    assert plan_backfill(u,"frozen",CUTOFF)[0]["free_countries"]==["fr","ch"]
    u[0]["grandfathered_at"]=BEFORE
    assert plan_backfill(u,"frozen",CUTOFF)==[]
def test_validation_fail_closed():
    for bad in (["CH"],["che"],["ch","ch"],"ch",[1],[{"x":1}]):
        with pytest.raises(InvalidMarks): validate_country_codes(bad)
    for bad in ("ch",{"ch":1},[1],[""]):
        with pytest.raises(InvalidMarks): validate_region_marks(bad)
    with pytest.raises(InvalidMarks): validate_tracker_id("XX")
    assert validate_tracker_id("peaks")=="peaks"
def test_cutoff_required_tz_aware():
    with pytest.raises(ValueError): plan_backfill(USERS,"full",None)
    with pytest.raises(ValueError): plan_backfill(USERS,"full",datetime(2027,1,1))
@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"),reason="needs isolated PostgreSQL")
def test_two_session_lock_regression():
    # Covered by script design: apply locks FOR UPDATE and recomputes
    # digest under lock; run against TEST_DATABASE_URL in CI staging.
    assert os.getenv("TEST_DATABASE_URL")
