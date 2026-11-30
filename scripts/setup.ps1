# One-time setup: python env, models, demo data, web deps.
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
# The venv lives outside OneDrive on purpose (CUDA PyTorch is ~4 GB).
$root = Split-Path -Parent $PSScriptRoot
$venv = if ($env:CR_VENV) { $env:CR_VENV } else { Join-Path $env:USERPROFILE ".virtualenvs\civicresolver" }
$py = Join-Path $venv "Scripts\python.exe"
if (-not (Test-Path $py)) {
  python -m venv $venv
  & $py -m pip install --upgrade pip
  & $py -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu126
  & $py -m pip install -r (Join-Path $root "backend\requirements.txt")
}
Set-Location $root
if (-not (Test-Path "ml\artifacts\nlp\model.safetensors")) { & $py ml\text\train_nlp.py }
if (-not (Test-Path "ml\data\vision\civic.yaml")) { & $py ml\vision\prepare_dataset.py }
if (-not (Test-Path "ml\artifacts\vision\civic_yolov8n.pt")) { & $py ml\vision\train_yolo.py }
Set-Location (Join-Path $root "backend")
& $py -m app.seed --reset
Set-Location (Join-Path $root "web")
npm install
