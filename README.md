# CivicResolver

Multimodal municipal service-request intelligence and resolution prioritisation.

Citizens report civic problems with a description, an optional photo and a location. CivicResolver classifies the text, inspects the photo, cross-checks the two, merges the report into any open issue within a 100 m radius, and ranks every master issue with an explainable 0 to 100 priority score. Duty officers work from a live map and a prioritised queue instead of a pile of duplicate tickets.

```
Citizen input (text + photo + GPS)
        │
   FastAPI ingest ─────────────┬───────────────────────────┐
        │                      │                           │
  DistilBERT text        YOLOv8n civic detector      COCO YOLOv8n context
  classifier             (pothole, crack, waste)     (vehicles)
        │                      └─────────────┬─────────────┘
        └──────────── late fusion + cross-verification
                                │
              spatial aggregation (ST_DWithin / haversine)
                     match → merge     no match → new issue
                                │
                     priority engine (6 weighted factors)
                                │
                 React + Leaflet operations dashboard
```

## Repository layout

```
backend/            FastAPI service
  app/api/          issues, reports, analytics, settings routes
  app/services/     nlp, vision, fusion, clustering, priority, pipeline
  app/seed.py       replays 30 days of reports through the real pipeline
ml/
  text/             corpus generator + DistilBERT training
  vision/           dataset merge + YOLOv8n training
  artifacts/        trained weights and metrics.json read by the API
web/                React + TypeScript dashboard (Vite)
scripts/            setup.ps1, dev.ps1
docker-compose.yml  PostGIS + API for a production-style deployment
```

## Quick start (Windows, local development)

Requirements: Python 3.11+, Node 20+, optional NVIDIA GPU.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1   # once: env, training, seed data
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1     # API on :8000, dashboard on :5173
```

The Python environment is created in `%USERPROFILE%\.virtualenvs\civicresolver`, outside the project folder, because CUDA PyTorch is about 4 GB and should not sync to OneDrive. Override it with `CR_VENV`.

Manual steps, if you prefer:

```powershell
$py = "$env:USERPROFILE\.virtualenvs\civicresolver\Scripts\python.exe"
& $py ml\text\train_nlp.py --rows 10000 --epochs 2      # ~1 min on an RTX 4050
& $py ml\vision\prepare_dataset.py                       # needs raw zips in ml\data\raw
& $py ml\vision\train_yolo.py --epochs 30                # ~6 min on an RTX 4050
cd backend; & $py -m app.seed --reset                    # demo city data
& $py -m uvicorn app.main:app --port 8000 --reload
cd ..\web; npm install; npm run dev
```

Open http://localhost:5173. API docs are at http://localhost:8000/docs.

## Free hosting: Netlify + Render

| Part | Host | Notes |
|---|---|---|
| Dashboard | Netlify (free) | static build of `web/`; `/api/*` and `/media/*` are proxied to Render by `web/public/_redirects`, so no CORS setup is needed |
| API | Render (free web service) | `render.yaml` blueprint; serves int8 ONNX models on CPU with no PyTorch, about 280 MB RAM, within the 512 MB limit |
| Maps | MapTiler (free key) | set `VITE_MAPTILER_KEY` at build time and restrict the key to your Netlify domain; without a key, keyless Esri tiles are used |

Continuous deployment: every push to `main` goes live without manual steps.

- **API:** Render redeploys itself when it sees a new commit on `main`. Commits that only touch `web/`, `.github/` or Markdown files are skipped.
- **Dashboard:** `.github/workflows/deploy-web.yml` builds `web/` and publishes it to Netlify whenever a push touches `web/`. It needs the repository secrets `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID` and `VITE_MAPTILER_KEY`.

Free-tier behaviour to know about:

- **Sleep after 15 minutes idle.** Render's free tier sleeps the API, and the first request afterwards takes 30 to 60 s. The dashboard shows a "Starting the analysis server" banner and retries reads automatically.
- **Disk resets on restart.** On every boot the API restores the bundled demo database (`backend/snapshot/demo.db`) and shifts its timestamps to the current time. Reports submitted on the hosted demo do not survive a restart. Point `CR_DATABASE_URL` at a hosted Postgres (for example Neon's free tier, which supports PostGIS) for persistence.

Rebuild the serving models after retraining:

```powershell
& $py ml\export_onnx.py          # DistilBERT -> int8 ONNX (re-evaluated), YOLO -> ONNX
cd backend; $env:CR_DATABASE_URL="sqlite:///$PWD/snapshot/demo.db"; & $py -m app.seed --reset   # refresh demo snapshot
```

## Models

| | Text classifier | Vision detector |
|---|---|---|
| Architecture | DistilBERT base uncased + linear head | YOLOv8n fine-tuned, 3 classes, plus COCO YOLOv8n for vehicles |
| Training data | 10,000-row 311-style corpus, 4% label noise | 1,116 images merged from three public Roboflow sets |
| Classes | Street Condition, Waste & Sanitation, Illegal Parking, Blocked Road | pothole, road_crack, waste (+ car, motorcycle, truck, bus) |
| Evaluation | held-out test split and a hand-written field set | validation mAP@50 and mAP@50-95 per class |

Exact figures from the last run are in `ml/artifacts/*/metrics.json` and on the **Model performance** page.

**About the text data.** The corpus follows the NYC 311 schema (`complaint_type`, `descriptor`, `location_type`) but the citizen text is generated from phrase banks with realistic noise: typos, abbreviations, Indian-English phrasing, ambiguous cases and operator mis-routing. The leakage fix from the proposal holds: the label columns never reach `nlp_input_text`. A separate hand-written field set, phrased unlike the generator, gives a fairer estimate than the in-distribution test split. Swapping in a real municipal export only means producing the same CSV columns.

**Known gaps.** Blocked Road has no visual class yet (fallen trees, debris, flooding), so those photos usually come back *inconclusive*. The waste images are item-level close-ups, not street-level garbage heaps, so street photos of waste are detected less reliably than the validation numbers suggest.

## Priority score

Every factor is normalised to 0..1 and weighted, and the weights can be edited live under **Configuration**:

| Factor | Default weight | Signal |
|---|---|---|
| Category severity | 25% | blocked road 0.85, street 0.70, sanitation 0.60, parking 0.35 |
| Report recurrence | 25% | `1 - exp(-(n-1)/3)`: 1 report 0, 4 reports 0.63, 10 reports 0.95 |
| Critical infrastructure | 15% | hospitals, schools, transit, emergency services; `exp(-d / 300 m)` |
| Urgency language | 15% | noisy-OR over a lexicon (injury, accident, ambulance, child, flooding) |
| Time open | 10% | linear to one week |
| Evidence quality | 10% | photo verified 1.0, text only 0.5, mismatch 0.15 |

Bands: critical 75+, high 55 to 74, medium 35 to 54, low below 35. Confident new issues are auto-triaged, and high or critical ones are auto-assigned to the department's on-duty crew.

## Spatial aggregation

A report joins the nearest **open** issue of the **same fused category** within the cluster radius (default 100 m) that had activity in the matching window (default 21 days). Otherwise it opens a new master issue. The issue pin is kept at the running centroid of its reports.

- **PostgreSQL + PostGIS:** `ST_DWithin` on `geography`, GiST-indexed (`docker compose up`).
- **SQLite (development default):** bounding-box prefilter in SQL, exact haversine in Python.

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/reports` | multipart `text`, `lat`, `lon`, `image?`, `channel`, `dry_run` |
| GET | `/api/issues` | filter by `status` (`open` = unresolved), `category`, `zone`, `band`, `q`; `sort` |
| GET/PATCH | `/api/issues/{code}` | detail with reports, factors, timeline; update status, assignee, note |
| GET | `/api/stats/overview?days=30` | KPIs, daily series, breakdowns, heatmap, activity |
| GET | `/api/models` | training metrics, live latency, text and vision agreement |
| GET/PUT | `/api/settings` | operational thresholds; changing weights rescores open issues |
| GET | `/api/health`, `/api/meta` | status, city reference data |

## Dataset credits

- Pothole: `keremberke/pothole-segmentation` (Roboflow Universe, CC BY 4.0)
- Road cracks: Ultralytics `crack-seg` (Roboflow Universe, CC BY 4.0)
- Waste: `keremberke/garbage-object-detection` (Roboflow "Garbage Classification 3", CC BY 4.0)
- Basemap: OpenStreetMap contributors, CARTO

Locality and landmark coordinates for Coimbatore are approximate and used for demonstration only.
