param([string]$OutputDirectory="C:\AbanoubAI\Output")
$ErrorActionPreference="Stop"
$source="C:\AbanoubAI\Source"
New-Item -ItemType Directory -Force $OutputDirectory | Out-Null
Set-Location $source
$steps=@()
function Run-Step($name,$exe,$args) {
 $p=Start-Process -FilePath $exe -ArgumentList $args -Wait -PassThru -NoNewWindow
 $script:steps += [pscustomobject]@{name=$name;exitCode=$p.ExitCode;at=(Get-Date).ToUniversalTime().ToString("o")}
 if($p.ExitCode -ne 0){throw ($name + " failed: " + $p.ExitCode)}
}
if(-not (Test-Path "desktop-app\Cargo.lock")){throw "Cargo.lock missing"}
Run-Step "Rust tests" "cargo.exe" "test --manifest-path desktop-app\Cargo.toml --locked"
Run-Step "Frontend tests" "npm.cmd" "test"
Run-Step "Frontend typecheck" "npm.cmd" "run typecheck"
[pscustomobject]@{suite="AbanoubAI restricted build";results=$steps;completedAt=(Get-Date).ToUniversalTime().ToString("o")} | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $OutputDirectory "sandbox-test-report.json")
