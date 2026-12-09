param([Parameter(Mandatory=$true)][string]$PackageDirectory,[Parameter(Mandatory=$true)][string]$TrustedSignerThumbprint)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path $PackageDirectory).Path
$m = Get-Content (Join-Path $root "manifest.json") -Raw | ConvertFrom-Json
if ($m.format -ne "abanoubai-local-update" -or $m.version -ne 1) { throw "Unsupported manifest" }
function Check-Package($name,$hash,$thumb) {
 if ([IO.Path]::IsPathRooted($name) -or $name.Contains("..") -or $name.Contains("/")) { throw "Unsafe filename" }
 $p = (Resolve-Path (Join-Path $root $name)).Path
 if ((Get-FileHash $p -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hash.ToLowerInvariant()) { throw "SHA256 mismatch" }
 $sig = Get-AuthenticodeSignature $p
 if ($sig.Status -ne "Valid" -or -not $sig.SignerCertificate) { throw "Invalid Authenticode signature" }
 $actual = $sig.SignerCertificate.Thumbprint.ToUpperInvariant()
 if ($actual -ne $TrustedSignerThumbprint.Replace(" ","").ToUpperInvariant()) { throw "Untrusted signer" }
 if ($thumb -and $actual -ne $thumb.Replace(" ","").ToUpperInvariant()) { throw "Manifest signer mismatch" }
 return $p
}
if ($TrustedSignerThumbprint.Replace(" ","") -notmatch "^[A-Fa-f0-9]{40,64}$") { throw "Pin the trusted signing certificate thumbprint" }
$installer = Check-Package $m.installer $m.sha256 $m.signerThumbprint
$rollback = $null
if ($m.rollbackInstaller) { $rollback = Check-Package $m.rollbackInstaller $m.rollbackSha256 $m.rollbackSignerThumbprint }
if ([IO.Path]::GetExtension($installer) -ieq ".msi") {
 $p = Start-Process msiexec.exe -ArgumentList @("/i",('"' + $installer + '"'),"/passive","/norestart") -Wait -PassThru
} elseif ([IO.Path]::GetExtension($installer) -ieq ".exe") {
 $p = Start-Process $installer -ArgumentList @("/S") -Wait -PassThru
} else { throw "Only MSI and NSIS EXE installers are accepted" }
if ($p.ExitCode -ne 0) {
 if (-not $rollback) { throw "Update failed and no rollback package was supplied" }
 if ([IO.Path]::GetExtension($rollback) -ieq ".msi") {
  $r = Start-Process msiexec.exe -ArgumentList @("/i",('"' + $rollback + '"'),"/passive","/norestart") -Wait -PassThru
 } else { $r = Start-Process $rollback -ArgumentList @("/S") -Wait -PassThru }
 if ($r.ExitCode -ne 0) { throw "Update and rollback both failed" }
 throw "Update failed; previous signed version was restored"
}
Write-Output ("Installed version " + $m.appVersion)
