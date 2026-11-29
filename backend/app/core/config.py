from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    app_name: str = "SurroundSound API"
    cors_origins: list[str] = ["http://localhost:5173"]
    mongodb_uri: str | None = None
    mongodb_db: str = "surroundsound"
    # Keep calibration recordings (services/fielddata.py) to fine-tune the beep finder. Off: they're room audio.
    save_calibrations: bool = False
    calibration_dir: str = "data/calibrations"
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

settings = Settings()
