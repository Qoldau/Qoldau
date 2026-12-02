$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectDir
if (Test-Path -LiteralPath '.venv\Scripts\python.exe') {
    $pythonBin = Join-Path $projectDir '.venv\Scripts\python.exe'
} else {
    $pythonBin = 'python'
}
& $pythonBin tools/validate_catalog.py
if ($LASTEXITCODE -ne 0) { throw 'Проверьте данные каталога университетов.' }
& $pythonBin tools/check_glyphs.py
if ($LASTEXITCODE -ne 0) { throw 'Проверка казахских символов не пройдена.' }
if (-not (Test-Path -LiteralPath 'models\intent_model.joblib')) {
    & $pythonBin train.py
    if ($LASTEXITCODE -ne 0) { throw 'Обучение завершилось с ошибкой.' }
}
if (-not (Test-Path -LiteralPath 'models\grant_model.joblib')) {
    & $pythonBin train_grant.py
    if ($LASTEXITCODE -ne 0) { throw 'Обучение прогноза завершилось с ошибкой.' }
}
& $pythonBin -m uvicorn app.main:app --host 127.0.0.1 --port 8000
exit $LASTEXITCODE
