"""City reference geography. Coordinates are approximate locality centroids."""
from __future__ import annotations

import math

EARTH_R = 6_371_008.8

# name, lat, lon, zone, base ward number
LOCALITIES = [
    ("Gandhipuram", 11.0183, 76.9674, "Central", 41),
    ("RS Puram", 11.0089, 76.9520, "West", 23),
    ("Peelamedu", 11.0270, 77.0230, "East", 57),
    ("Saibaba Colony", 11.0250, 76.9450, "North", 12),
    ("Ukkadam", 10.9890, 76.9610, "South", 82),
    ("Town Hall", 10.9950, 76.9610, "Central", 45),
    ("Race Course", 11.0010, 76.9750, "Central", 48),
    ("Singanallur", 10.9990, 77.0320, "East", 63),
    ("Ganapathy", 11.0390, 76.9700, "North", 8),
    ("Vadavalli", 11.0230, 76.9010, "West", 18),
    ("Kuniyamuthur", 10.9640, 76.9530, "South", 90),
    ("Saravanampatti", 11.0780, 76.9990, "North", 3),
    ("Hope College", 11.0260, 77.0050, "East", 55),
    ("Ramanathapuram", 10.9990, 76.9960, "East", 66),
    ("Sundarapuram", 10.9560, 76.9750, "South", 95),
    ("Thudiyalur", 11.0800, 76.9430, "North", 1),
    ("Kavundampalayam", 11.0450, 76.9400, "North", 10),
    ("Podanur", 10.9650, 76.9900, "South", 88),
]

# critical infrastructure used by the proximity factor
POIS = [
    {"name": "Coimbatore Medical College Hospital", "kind": "hospital", "lat": 10.9965, "lon": 76.9690},
    {"name": "PSG Hospitals", "kind": "hospital", "lat": 11.0230, "lon": 77.0080},
    {"name": "KMCH", "kind": "hospital", "lat": 11.0420, "lon": 77.0400},
    {"name": "Ganga Hospital", "kind": "hospital", "lat": 11.0300, "lon": 76.9480},
    {"name": "Gandhipuram Central Bus Terminus", "kind": "transit", "lat": 11.0170, "lon": 76.9680},
    {"name": "Coimbatore Junction", "kind": "transit", "lat": 10.9960, "lon": 76.9670},
    {"name": "Ukkadam Bus Stand", "kind": "transit", "lat": 10.9880, "lon": 76.9620},
    {"name": "Singanallur Bus Stand", "kind": "transit", "lat": 10.9995, "lon": 77.0265},
    {"name": "PSG College of Technology", "kind": "school", "lat": 11.0247, "lon": 77.0028},
    {"name": "Government Arts College", "kind": "school", "lat": 11.0000, "lon": 76.9600},
    {"name": "Stanes School", "kind": "school", "lat": 11.0050, "lon": 76.9700},
    {"name": "District Collectorate", "kind": "civic", "lat": 10.9990, "lon": 76.9620},
    {"name": "Fire Station, RS Puram", "kind": "emergency", "lat": 11.0095, "lon": 76.9490},
]

POI_WEIGHT = {"hospital": 1.0, "emergency": 0.95, "school": 0.85, "transit": 0.8, "civic": 0.6}

DEPARTMENTS = {
    "street_condition": "Roads & Engineering",
    "sanitation": "Solid Waste Management",
    "illegal_parking": "Traffic Enforcement",
    "blocked_road": "Public Works & Disaster Response",
}


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R * math.asin(math.sqrt(a))


def bbox(lat: float, lon: float, radius_m: float) -> tuple[float, float, float, float]:
    dlat = math.degrees(radius_m / EARTH_R)
    dlon = math.degrees(radius_m / (EARTH_R * math.cos(math.radians(lat))))
    return lat - dlat, lat + dlat, lon - dlon, lon + dlon


def locate(lat: float, lon: float) -> dict:
    """Nearest locality -> locality, zone, ward (ward offset by bearing for spread)."""
    best = min(LOCALITIES, key=lambda l: haversine_m(lat, lon, l[1], l[2]))
    name, llat, llon, zone, ward = best
    offset = int((abs(lat - llat) * 1e4 + abs(lon - llon) * 1e4)) % 3
    return {"locality": name, "zone": zone, "ward": ward + offset}


def nearest_poi(lat: float, lon: float) -> dict:
    best, best_d = None, float("inf")
    for p in POIS:
        d = haversine_m(lat, lon, p["lat"], p["lon"])
        if d < best_d:
            best, best_d = p, d
    return {**best, "distance_m": round(best_d, 1)}
