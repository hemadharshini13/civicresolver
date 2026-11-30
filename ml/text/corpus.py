"""
Synthetic 311-style complaint corpus.

The record schema mirrors the NYC 311 Service Request export (complaint_type,
descriptor, location_type, address, borough/zone, created_date) so the same
preprocessing code can later be pointed at a real municipal export. Citizen
free text is composed from phrase banks written against real grievance-portal
language (Indian-English phrasing, abbreviations, typos, missing punctuation).

Leakage fix: `complaint_type` and `descriptor` are the label source and are
NEVER copied into `nlp_input_text`. The model only sees what a citizen types.
"""
from __future__ import annotations

import random
import re
from dataclasses import dataclass

CATEGORIES = ["street_condition", "sanitation", "illegal_parking", "blocked_road"]

CATEGORY_LABELS = {
    "street_condition": "Street Condition",
    "sanitation": "Waste & Sanitation",
    "illegal_parking": "Illegal Parking",
    "blocked_road": "Blocked Road",
}

# descriptor -> list of issue phrasings citizens actually use
ISSUES: dict[str, dict[str, list[str]]] = {
    "street_condition": {
        "Pothole": [
            "huge pothole", "big pothole in the middle of the road", "deep pit on the road",
            "potholes all over the stretch", "road has a crater", "a big hole has formed on the road",
            "pot hole near the speed breaker", "multiple potholes", "pothole filled with rain water",
            "dangerous pothole at the turning",
        ],
        "Cracked Surface": [
            "road surface is cracked badly", "long cracks on the tar road", "road is broken and uneven",
            "asphalt peeled off", "bitumen layer has come off", "road is totally damaged",
            "surface has developed cracks after rain", "road is crumbling",
        ],
        "Manhole": [
            "manhole cover is broken", "manhole is sunk below road level", "open manhole without lid",
            "manhole slab cracked", "manhole cover missing",
        ],
        "Patchwork": [
            "patch work done badly and road is uneven", "road dug for cable and not relaid properly",
            "half done road relaying", "speed breaker damaged and sharp edges exposed",
        ],
    },
    "sanitation": {
        "Garbage Not Collected": [
            "garbage not collected", "garbage not cleared", "waste not picked up",
            "corporation vehicle did not come for garbage collection", "door to door collection stopped",
            "trash piling up", "nobody is collecting the waste",
        ],
        "Overflowing Bin": [
            "dustbin overflowing", "garbage bin is full and overflowing", "community bin overflowing onto the road",
            "bins are full and dogs are spreading waste", "waste spilling out of the bin",
        ],
        "Illegal Dumping": [
            "people dumping garbage in the vacant plot", "garbage dumped on the roadside",
            "hotel waste dumped near the drain", "plastic waste and garbage thrown on the street corner",
            "someone is burning garbage", "meat waste dumped on the road side",
        ],
        "Drain/Sewage": [
            "drainage overflowing with sewage", "sewage water stagnant", "open drain clogged with plastic",
            "drain blocked and foul smell", "mosquito breeding due to stagnant drain water",
        ],
        "Dead Animal": ["dead dog lying on the road", "dead animal not removed", "carcass lying near the bin"],
    },
    "illegal_parking": {
        "Blocked Driveway": [
            "car parked blocking my gate", "vehicle parked in front of our driveway",
            "someone parks in front of our gate every day", "cannot take my vehicle out, car blocking the gate",
        ],
        "Footpath Parking": [
            "bikes parked on the footpath", "cars parked on the pavement", "two wheelers occupying the entire footpath",
            "pedestrians forced to walk on road because of parked bikes",
        ],
        "Double Parking": [
            "double parking on the main road", "vehicles parked on both sides of the narrow street",
            "cars parked in no parking zone", "autos parked illegally near the signal",
            "lorry parked in residential street overnight",
        ],
        "Abandoned Vehicle": [
            "abandoned car lying for months", "old scooter abandoned on the street",
            "abandoned van with flat tyres", "unclaimed vehicle rusting on the road side",
        ],
    },
    "blocked_road": {
        "Fallen Tree": [
            "tree fell across the road", "big branch fallen on the road", "uprooted tree blocking the road",
            "tree fell after the rain and road is blocked",
        ],
        "Construction Debris": [
            "construction debris dumped on the road", "sand and jelly heap left on the road",
            "building materials occupying half the road", "mud heap left after digging",
        ],
        "Road Dug Up": [
            "road dug up and left open", "trench dug for pipeline not closed", "road cut for UGD work and left like that",
            "barricades placed and work not happening",
        ],
        "Waterlogging": [
            "road fully waterlogged", "knee deep water on the road", "rain water stagnant and road not motorable",
            "subway flooded", "underpass filled with water",
        ],
        "Encroachment": [
            "shops have encroached the road", "vendors occupying the road completely",
            "road blocked by a marriage pandal", "road blocked for a function without permission",
        ],
    },
}

# Ambiguous phrasings that legitimately sit between two categories. The label is
# what the municipal operator routed it to, which is noisy in the real world.
AMBIGUOUS = [
    ("blocked_road", "illegal_parking", [
        "lorry parked in the middle of the road blocking traffic", "cars parked such that the road is blocked",
        "bus breakdown left on the road", "vehicles parked on the road, ambulance could not pass",
    ]),
    ("sanitation", "blocked_road", [
        "garbage dumped across the road", "debris and waste blocking the lane", "waste heap occupying half the road",
    ]),
    ("street_condition", "blocked_road", [
        "road caved in", "road sank near the drain and vehicles cannot pass", "huge pit dug on the road for repairs",
    ]),
    ("sanitation", "street_condition", [
        "drain water overflowing and road damaged", "sewage leaking and road broken",
    ]),
]

LOCALITIES = [
    "Gandhipuram", "RS Puram", "Peelamedu", "Saibaba Colony", "Ukkadam", "Town Hall", "Race Course",
    "Singanallur", "Ganapathy", "Vadavalli", "Kuniyamuthur", "Saravanampatti", "Hope College",
    "Ramanathapuram", "Sundarapuram", "Thudiyalur", "Sitra", "Kavundampalayam", "Podanur", "Ondipudur",
]
LANDMARKS = [
    "bus stand", "railway station", "the temple", "the church", "the school", "the hospital", "the signal",
    "the bakery", "the petrol bunk", "the ration shop", "the park", "the flyover", "the junction",
    "the market", "the college", "the post office", "the ATM", "the medical shop",
]
STREETS = ["1st street", "2nd cross", "3rd street", "main road", "4th cross street", "5th street", "bypass road",
           "service road", "back side lane", "new scheme road", "east street", "west extension"]

OPENERS = [
    "", "", "", "Sir, ", "Respected sir, ", "Hello, ", "Dear team, ", "Pls note: ", "Complaint: ",
    "This is to bring to your notice that ", "I want to report that ", "Kindly look into this. ", "Hi, ",
]
DURATIONS = [
    "", "", "for the past 3 days", "since last week", "for more than a month", "since 2 weeks", "from yesterday",
    "for 10 days now", "since Monday", "for a long time", "since the rain",
]
IMPACTS = {
    "street_condition": [
        "two wheelers are skidding", "my bike tyre got damaged", "very risky at night", "vehicles are getting damaged",
        "an old man fell yesterday", "accident chance is high", "school kids use this road",
    ],
    "sanitation": [
        "smell is unbearable", "mosquitoes everywhere", "stray dogs are spreading it", "kids are falling sick",
        "cannot even walk on this street", "health hazard for residents",
    ],
    "illegal_parking": [
        "we cannot take our vehicle out", "pedestrians are walking on the road", "traffic jam every evening",
        "ambulance could not come in", "elders are struggling to walk",
    ],
    "blocked_road": [
        "traffic is completely stuck", "people are taking a long detour", "school buses cannot go",
        "ambulance got stuck", "no one has come to clear it", "two wheelers are falling",
    ],
}
REQUESTS = [
    "", "Please take action.", "Kindly do the needful.", "Please fix asap.", "Request immediate action.",
    "Pls clear it soon", "Hope you will act fast.", "Kindly resolve.", "Waiting for your action.",
    "Already complained before, nothing happened.", "Thank you.",
]
URGENT_TAILS = [
    "Someone got injured here yesterday.", "It is very dangerous, accident happened.",
    "Ambulance could not pass this morning.", "A child fell into it.", "Very dangerous at night, no street light.",
]


@dataclass
class Record:
    complaint_type: str          # label (311 complaint_type equivalent)
    descriptor: str              # sub-label (311 descriptor equivalent)
    location_type: str
    zone: str
    nlp_input_text: str          # the ONLY field the model is trained on
    urgent: bool


def _location(rng: random.Random, locality: str | None = None) -> str:
    style = rng.random()
    loc = locality or rng.choice(LOCALITIES)
    if style < 0.35:
        return f"near {rng.choice(LANDMARKS)}, {loc}"
    if style < 0.6:
        return f"{loc} {rng.choice(STREETS)}"
    if style < 0.75:
        return f"opposite to {rng.choice(LANDMARKS)} in {loc}"
    if style < 0.9:
        return f"in {loc}"
    return ""


def _typo(text: str, rng: random.Random, p: float) -> str:
    chars = list(text)
    i = 0
    while i < len(chars) - 1:
        if chars[i].isalpha() and rng.random() < p:
            op = rng.random()
            if op < 0.4:
                chars[i], chars[i + 1] = chars[i + 1], chars[i]
            elif op < 0.7:
                chars.pop(i)
            else:
                chars.insert(i, chars[i])
            i += 2
        i += 1
    return "".join(chars)


def _style(text: str, rng: random.Random) -> str:
    r = rng.random()
    if r < 0.12:
        text = text.lower()
    elif r < 0.17:
        text = text.upper()
    if rng.random() < 0.3:
        text = text.replace(".", "").replace(",", "")
    if rng.random() < 0.25:
        text = re.sub(r"\bplease\b", "pls", text, flags=re.I)
    return _typo(text, rng, p=0.012 if rng.random() < 0.6 else 0.03)


def compose(category: str, issue: str, rng: random.Random, urgent: bool, locality: str | None = None) -> str:
    parts = [rng.choice(OPENERS) + issue]
    loc = _location(rng, locality)
    if loc:
        parts.append(loc)
    dur = rng.choice(DURATIONS)
    if dur:
        parts.append(dur)
    text = " ".join(parts).strip()
    text = text[0].upper() + text[1:] if text else text
    if rng.random() < 0.6:
        text += ". " + rng.choice(IMPACTS[category]).capitalize()
    if urgent:
        text += ". " + rng.choice(URGENT_TAILS)
    req = rng.choice(REQUESTS)
    if req:
        text += ". " + req
    text = re.sub(r"\.\s*\.", ".", text)
    # very short reports exist in reality ("pothole near my house")
    if rng.random() < 0.08:
        text = issue + (" " + loc if loc and rng.random() < 0.5 else "")
    return _style(text, rng)


def generate(n: int, seed: int = 7, label_noise: float = 0.04) -> list[Record]:
    rng = random.Random(seed)
    weights = {"street_condition": 0.32, "sanitation": 0.30, "illegal_parking": 0.18, "blocked_road": 0.20}
    zones = ["North", "South", "East", "West", "Central"]
    loc_types = ["Street", "Residential Building", "Commercial", "Highway", "Lane", "Market Area"]
    out: list[Record] = []
    for _ in range(n):
        urgent = rng.random() < 0.12
        if rng.random() < 0.09:
            a, b, phrases = rng.choice(AMBIGUOUS)
            cat = a if rng.random() < 0.6 else b
            text = compose(cat, rng.choice(phrases), rng, urgent)
            desc = "Ambiguous"
        else:
            cat = rng.choices(CATEGORIES, weights=[weights[c] for c in CATEGORIES])[0]
            desc = rng.choice(list(ISSUES[cat].keys()))
            text = compose(cat, rng.choice(ISSUES[cat][desc]), rng, urgent)
        if rng.random() < label_noise:  # operator mis-routing
            cat = rng.choice([c for c in CATEGORIES if c != cat])
        out.append(Record(cat, desc, rng.choice(loc_types), rng.choice(zones), text, urgent))
    return out


# Hand-written held-out "field" set, phrased unlike the generator on purpose.
FIELD_SET: list[tuple[str, str]] = [
    ("there is a massive dip in the road right after the bridge, my car scraped the bottom", "street_condition"),
    ("Road near our apartment completely broken, it's all gravel now", "street_condition"),
    ("The new road laid last month already has holes", "street_condition"),
    ("tar has worn off and stones are coming out near the junction", "street_condition"),
    ("Manhole lid is rattling and lifting whenever a bus goes over it", "street_condition"),
    ("Big crack across the full width of the road near the culvert", "street_condition"),
    ("water filled pits all along the stretch, cannot see how deep they are", "street_condition"),
    ("speed hump is broken and iron rods are sticking out", "street_condition"),
    ("roadside has eroded and there is a sharp drop at the edge", "street_condition"),
    ("the street is like a moonscape, full of craters", "street_condition"),
    ("No one has come to pick up the trash for a week, bags stacked outside every house", "sanitation"),
    ("plastic covers and food waste everywhere near the tea shop", "sanitation"),
    ("dump yard smell reaching our homes, someone is setting fire to rubbish at night", "sanitation"),
    ("Green bin and blue bin both full, waste falling on the road", "sanitation"),
    ("sewer line burst and dirty water flowing on the street", "sanitation"),
    ("Cows eating from the garbage heap, waste scattered all over", "sanitation"),
    ("chicken shop throwing waste in the canal every morning", "sanitation"),
    ("public toilet not cleaned, stinking badly", "sanitation"),
    ("drain covered with silt and plastic, water not flowing", "sanitation"),
    ("waste bags thrown from bikes into the empty plot", "sanitation"),
    ("SUV parked across my gate since morning, owner not reachable", "illegal_parking"),
    ("The pavement has turned into a bike parking lot", "illegal_parking"),
    ("Taxis waiting in the no-stopping area outside the mall", "illegal_parking"),
    ("A van has been left at the corner for 3 months, tyres flat and covered in dust", "illegal_parking"),
    ("customers of the hotel park on both sides and the street becomes one lane", "illegal_parking"),
    ("trucks parked overnight in our residential lane", "illegal_parking"),
    ("vehicles parked on the zebra crossing near the school", "illegal_parking"),
    ("car is parked right in front of the fire hydrant", "illegal_parking"),
    ("rusted autorickshaw abandoned under the tree for ages", "illegal_parking"),
    ("showroom vehicles kept on the footpath for display", "illegal_parking"),
    ("A huge gulmohar tree has come down across the street", "blocked_road"),
    ("Pipeline work trench left open across the road, no barricade at night", "blocked_road"),
    ("Truckload of sand dumped in front of the under construction house, half road gone", "blocked_road"),
    ("subway is flooded after the downpour, bikes stuck", "blocked_road"),
    ("Street completely blocked by a pandal for a private event", "blocked_road"),
    ("Electric pole fell across the lane after the storm", "blocked_road"),
    ("vendors have taken over the road, cars cannot pass", "blocked_road"),
    ("Road closed with drums and nobody working there for weeks", "blocked_road"),
    ("knee-deep water near the railway underpass", "blocked_road"),
    ("debris from demolished building is lying on the road", "blocked_road"),
    ("garbage lorry parked in the middle of the street for hours", "illegal_parking"),
    ("broken branches and leaves dumped on the roadside after tree trimming", "sanitation"),
    ("the road dug for drainage now has a big pit no one filled", "street_condition"),
    ("water stagnant in a pothole is breeding mosquitoes", "street_condition"),
]
