# Session env for Expo/Android builds (Android Studio JBR + SDK).
# Usage (from repo root):
#   . .\scripts\android-env.ps1
# Or:
#   & .\scripts\android-env.ps1

$jbr = "C:\Program Files\Android\Android Studio\jbr"
$sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk"

if (-not (Test-Path (Join-Path $jbr "bin\java.exe"))) {
  Write-Error "Java not found at $jbr\bin\java.exe — install Android Studio or update this script."
  return
}
if (-not (Test-Path $sdk)) {
  Write-Error "Android SDK not found at $sdk — install Android Studio SDK."
  return
}

$env:JAVA_HOME = $jbr
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:Path = "$jbr\bin;$sdk\platform-tools;$env:Path"

Write-Host "JAVA_HOME=$env:JAVA_HOME"
Write-Host "ANDROID_HOME=$env:ANDROID_HOME"
& "$env:JAVA_HOME\bin\java.exe" -version
