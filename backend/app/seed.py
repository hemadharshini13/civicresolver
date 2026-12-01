"""
Replay ~30 days of citizen reports through the real pipeline.

    python -m app.seed --incidents 140 --reset

Each simulated incident produces 1..n reports from different citizens, a few
metres apart, over hours or days, so the clustering engine has real duplicates
to merge. Texts come from the corpus generator; photos from held-out dataset
images in ml/data/demo. Operations lifecycle (assign / progress / resolve) is
simulated afterwards so the dashboard shows a realistic backlog.
"""
from __future__ import annotations

import argparse
import math
import random
import shutil
import sys
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from .config import PROJECT_DIR, get_settings
from .db import Base, SessionLocal, engine, init_db
from .models import Issue, IssueEvent, utcnow
from .services import runtime_settings
from .services.geo import LOCALITIES, locate
from .services.pipeline import CREWS, Registry, ingest, rescore

sys.path.insert(0, str(PROJECT_DIR / "ml" / "text"))
from corpus import AMBIGUOUS, ISSUES, compose  # noqa: E402

DEMO = PROJECT_DIR / "ml" / "data" / "demo"
CAT_W = {"street_condition": 0.34, "sanitation": 0.31, "illegal_parking": 0.15, "blocked_road": 0.20}
STREET_LIKE_WASTE = {"waste_01", "waste_04", "waste_05", "waste_14", "waste_18"}
PHOTO_POOL = {"street_condition": ["pothole", "road_crack"], "sanitation": ["waste"]}
# share of complaints by hour of day: quiet overnight, morning commute and evening peaks
HOURLY = [1, 0.6, 0.4, 0.3, 0.4, 0.9, 2.2, 4.2, 6.5, 7.4, 7.0, 6.2, 5.4, 4.8, 4.6, 4.9, 5.6, 6.6, 7.2, 6.4, 5.0, 3.6, 2.4, 1.5]

HOTSPOTS = ["Gandhipuram", "Ukkadam", "Town Hall", "Peelamedu", "Singanallur", "RS Puram"]
# category, lat, lon, reports, descriptor, started N days ago
HOT = [
    ("street_condition", 10.99668, 76.96915, 9, "Pothole", 2.4),        # CMCH gate
    ("blocked_road", 11.01655, 76.96835, 11, "Waterlogging", 1.3),     # Gandhipuram bus terminus
    ("sanitation", 11.00495, 76.97015, 6, "Illegal Dumping", 3.1),     # near Stanes School
    ("street_condition", 11.02445, 77.00305, 5, "Manhole", 3.6),       # PSG College of Technology
    ("blocked_road", 10.99582, 76.96745, 4, "Fallen Tree", 0.6),       # Coimbatore Junction
]


def offset(lat, lon, max_m, rng):
    r = max_m * math.sqrt(rng.random())
    t = rng.random() * 2 * math.pi
    return (lat + (r * math.cos(t)) / 111_320,
            lon + (r * math.sin(t)) / (111_320 * math.cos(math.radians(lat))))


def report_count(rng):
    x = rng.random()
    if x < 0.48:
        return 1
    if x < 0.78:
        return rng.randint(2, 3)
    if x < 0.94:
        return rng.randint(4, 7)
    return rng.randint(8, 14)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--incidents", type=int, default=260)
    ap.add_argument("--days", type=int, default=60)
    ap.add_argument("--reset", action="store_true")
    ap.add_argument("--seed", type=int, default=2026)
    args = ap.parse_args()
    rng = random.Random(args.seed)
    cfg = get_settings()

    if args.reset:
        Base.metadata.drop_all(engine)
        seed_media = cfg.media_dir / "seed"
        if seed_media.exists():
            shutil.rmtree(seed_media, ignore_errors=True)  # files are overwritten below anyway
    init_db()

    # stage photos into media/seed
    photos: dict[str, list[tuple]] = {}
    (cfg.media_dir / "seed").mkdir(parents=True, exist_ok=True)
    for cls_dir in DEMO.iterdir() if DEMO.exists() else []:
        for p in sorted(cls_dir.glob("*.jpg")):
            dst = cfg.media_dir / "seed" / p.name
            shutil.copy(p, dst)
            if cls_dir.name == "waste" and p.stem not in STREET_LIKE_WASTE:
                continue  # dataset also has studio shots of fruit/products; citizens don't send those
            photos.setdefault(cls_dir.name, []).append((dst, f"/media/seed/{p.name}"))

    reg = Registry(cfg.artifacts_dir, cfg.device)
    reg.load()
    if not reg.text.ready:
        raise SystemExit(f"text model missing: {reg.text.error}")

    now = utcnow()
    start = now - timedelta(days=args.days)
    plan = []

    def emit(cat, lat, lon, t0, n, phrases, urgent_p, photo_p, spread_h=(0.5, 30), tag=None):
        place = locate(lat, lon)["locality"]  # citizens name the area they are actually in
        for k in range(n):
            t = t0 + timedelta(hours=k * rng.uniform(*spread_h) + rng.uniform(0, 2))
            if t > now:
                break
            if rng.random() < 0.9:  # snap to a realistic hour of day, same date
                h = rng.choices(range(24), weights=HOURLY)[0]
                t2 = t.replace(hour=h, minute=rng.randrange(60))
                t = t2 if t2 <= now else t
            # citizens describe the same problem differently
            if rng.random() < 0.06 and tag is None:
                _, _, phr = rng.choice(AMBIGUOUS)
                text = compose(cat, rng.choice(phr), rng, rng.random() < urgent_p, place)
            else:
                text = compose(cat, rng.choice(phrases), rng, rng.random() < urgent_p, place)
            rlat, rlon = offset(lat, lon, 50, rng)
            photo = None
            if cat in PHOTO_POOL and rng.random() < photo_p:
                pool = photos.get(rng.choice(PHOTO_POOL[cat]), [])
                photo = rng.choice(pool) if pool else None
            elif rng.random() < 0.04:  # wrong photo attached -> should surface as mismatch
                pool = photos.get("waste" if cat != "sanitation" else "pothole", [])
                photo = rng.choice(pool) if pool else None
            plan.append((t, text, rlat, rlon, photo, rng.choice(["web", "web", "mobile", "mobile", "call_centre"])))

    loc_w = [3 if l[0] in HOTSPOTS else 1 for l in LOCALITIES]
    for _ in range(args.incidents):
        cat = rng.choices(list(CAT_W), weights=list(CAT_W.values()))[0]
        loc = rng.choices(LOCALITIES, weights=loc_w)[0]
        lat, lon = offset(loc[1], loc[2], 1100, rng)
        # recent incidents are more common (backlog grows toward today)
        t0 = start + timedelta(seconds=(args.days * 86400) * (rng.random() ** 0.75))
        desc = rng.choice(list(ISSUES[cat]))
        emit(cat, lat, lon, t0, report_count(rng), ISSUES[cat][desc], 0.13, 0.55)

    # a few live hotspots next to critical infrastructure, so today's board is realistic
    for cat, lat, lon, n, desc, days_ago in HOT:
        emit(cat, lat, lon, now - timedelta(days=days_ago), n, ISSUES[cat][desc], 0.45, 0.7,
             spread_h=(1.0, 5.5), tag="hot")

    plan.sort(key=lambda x: x[0])
    db = SessionLocal()
    print(f"replaying {len(plan)} reports from {args.incidents + len(HOT)} incidents ...")
    for i, (t, text, lat, lon, photo, channel) in enumerate(plan, 1):
        ingest(db, reg, text=text, lat=lat, lon=lon, image_path=photo[0] if photo else None,
               image_url=photo[1] if photo else None, channel=channel, now=t)
        if i % 100 == 0:
            print(f"  {i}/{len(plan)}")

    # ---- operations lifecycle ------------------------------------------------
    ops = runtime_settings.load(db)
    officers = ["R. Kavitha", "S. Prakash", "M. Anand", "J. Fathima"]
    issues = db.scalars(select(Issue).options(selectinload(Issue.reports), selectinload(Issue.events))).all()
    for iss in issues:
        age_h = (now - iss.first_reported_at).total_seconds() / 3600
        quiet_h = (now - iss.last_reported_at).total_seconds() / 3600
        if iss.status == "new" and age_h > 10 and rng.random() < 0.75:
            t = iss.first_reported_at + timedelta(hours=rng.uniform(0.3, 4))
            iss.status, iss.triaged_at = "triaged", t
            db.add(IssueEvent(issue_id=iss.id, kind="status", actor=rng.choice(officers), created_at=t,
                              message="Status new to triaged", data={"from": "new", "to": "triaged"}))
        if iss.status not in ("triaged", "assigned"):
            continue
        base = iss.triaged_at or iss.first_reported_at
        assigned_at = next((e.created_at for e in iss.events if e.kind == "assigned"), None)
        p_resolve = min(0.8, age_h / 420) * (1.1 if iss.priority >= 55 else 1.0) * (0.35 if quiet_h < 72 else 1.0)
        if not iss.assignee and age_h > 3 and rng.random() < max(p_resolve, 0.5):
            assigned_at = base + timedelta(hours=rng.uniform(0.4, 9))
            if assigned_at < now:
                iss.assignee, iss.status = rng.choice(CREWS[iss.category]), "assigned"
                db.add(IssueEvent(issue_id=iss.id, kind="assigned", actor=rng.choice(officers),
                                  created_at=assigned_at, message=f"Assigned to {iss.assignee}"))
            else:
                assigned_at = None
        if not iss.assignee or assigned_at is None:
            continue
        t_prog = assigned_at + timedelta(hours=rng.uniform(1, 26))
        t_res = t_prog + timedelta(hours=rng.uniform(3, 70))
        if rng.random() < p_resolve and t_res < now:
            db.add(IssueEvent(issue_id=iss.id, kind="status", actor=iss.assignee, created_at=t_prog,
                              message="Status assigned to in progress", data={"to": "in_progress"}))
            iss.status, iss.resolved_at = "resolved", t_res
            db.add(IssueEvent(issue_id=iss.id, kind="status", actor=iss.assignee, created_at=t_res,
                              message="Status in progress to resolved", data={"to": "resolved"}))
        elif t_prog < now and rng.random() < 0.5:
            iss.status = "in_progress"
            db.add(IssueEvent(issue_id=iss.id, kind="status", actor=iss.assignee, created_at=t_prog,
                              message="Status assigned to in progress", data={"to": "in_progress"}))
    for iss in issues:
        rescore(db, iss, ops, now)
    # reference time for app.bootstrap, which shifts a restored snapshot to "now"
    from .models import Setting
    meta = db.get(Setting, "snapshot")
    if meta:
        meta.value = {"generated_at": now.isoformat()}
    else:
        db.add(Setting(key="snapshot", value={"generated_at": now.isoformat()}))
    db.commit()

    from .models import Report
    total = db.query(Report).count()
    merged = db.query(Report).filter(Report.merged.is_(True)).count()
    open_n = sum(i.status != "resolved" for i in issues)
    print(f"done: {total} reports -> {len(issues)} issues ({merged} merged), {open_n} open")


if __name__ == "__main__":
    main()
