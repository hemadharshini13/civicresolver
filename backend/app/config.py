from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_prefix="CR_", extra="ignore")

    app_name: str = "CivicResolver"
    environment: str = "development"
    # sqlite for local development; postgresql+psycopg://... enables the PostGIS path
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'storage' / 'civicresolver.db').as_posix()}"
    media_dir: Path = BACKEND_DIR / "storage" / "uploads"
    artifacts_dir: Path = PROJECT_DIR / "ml" / "artifacts"
    # JSON list in env, e.g. CR_CORS_ORIGINS=["https://civicresolver.netlify.app"]
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    device: str = "auto"  # auto | cpu | cuda
    runtime: str = "auto"  # auto | torch | onnx  (auto = torch when installed, else onnx)
    demo_snapshot: bool = True  # restore the bundled demo database when the DB is empty

    # operational defaults (runtime-editable copies live in the settings table)
    cluster_radius_m: float = 100.0
    fusion_text_weight: float = 0.65
    vision_min_conf: float = 0.25
    city_name: str = "Coimbatore"
    city_center: tuple[float, float] = (11.0168, 76.9558)


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.media_dir.mkdir(parents=True, exist_ok=True)
    return s
