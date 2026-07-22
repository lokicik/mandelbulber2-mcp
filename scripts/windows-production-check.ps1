Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$required = @(
  'MANDELBULBER_EXECUTABLE',
  'MANDELBULBER_EXECUTABLE_ROOT',
  'MANDELBULBER_EXECUTABLE_SHA256',
  'MANDELBULBER_SUPERVISOR',
  'MANDELBULBER_SUPERVISOR_SHA256',
  'MANDELBULBER_TEMPLATE_ROOT',
  'MANDELBULBER_WORK_ROOT'
)
foreach ($name in $required) {
  if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
    throw "Required environment variable $name is missing."
  }
}

function Resolve-RegularPath([string]$Value, [bool]$Directory) {
  $item = Get-Item -LiteralPath $Value -Force
  if ($Directory -and -not $item.PSIsContainer) { throw "$Value is not a directory." }
  if (-not $Directory -and $item.PSIsContainer) { throw "$Value is not a regular file." }
  return $item.FullName
}

function Test-ReparseFree([string]$Value) {
  $item = Get-Item -LiteralPath $Value -Force
  while ($null -ne $item) {
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { return $false }
    $item = $item.Parent
  }
  return $true
}

function Test-CanCreate([string]$Directory) {
  $probe = Join-Path $Directory ('.mandelbulber-mcp-write-probe-' + [Guid]::NewGuid().ToString('N'))
  try {
    $stream = [IO.File]::Open($probe, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    $stream.Dispose()
    Remove-Item -LiteralPath $probe -Force
    return $true
  } catch [System.UnauthorizedAccessException] {
    return $false
  } catch [System.IO.IOException] {
    if (Test-Path -LiteralPath $probe) { Remove-Item -LiteralPath $probe -Force }
    return $false
  }
}

$executable = Resolve-RegularPath $env:MANDELBULBER_EXECUTABLE $false
$executableRoot = Resolve-RegularPath $env:MANDELBULBER_EXECUTABLE_ROOT $true
$supervisor = Resolve-RegularPath $env:MANDELBULBER_SUPERVISOR $false
$templateRoot = Resolve-RegularPath $env:MANDELBULBER_TEMPLATE_ROOT $true
$workRoot = Resolve-RegularPath $env:MANDELBULBER_WORK_ROOT $true

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
$isAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$executableHash = (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash.ToLowerInvariant()
$supervisorHash = (Get-FileHash -LiteralPath $supervisor -Algorithm SHA256).Hash.ToLowerInvariant()

$supervisorOutput = & $supervisor --production-check $workRoot $executableRoot $templateRoot 2>&1
$supervisorExitCode = $LASTEXITCODE
$checks = [ordered]@{
  nonElevatedNonAdministrator = -not $isAdministrator
  exactExecutableHash = $executableHash -eq $env:MANDELBULBER_EXECUTABLE_SHA256.ToLowerInvariant()
  exactSupervisorHash = $supervisorHash -eq $env:MANDELBULBER_SUPERVISOR_SHA256.ToLowerInvariant()
  supervisorHostCheck = $supervisorExitCode -eq 0 -and ($supervisorOutput -join "`n").Trim() -eq 'SUPERVISOR_PRODUCTION_CHECK 1 elevated=0 filesystem=NTFS work_reparse=0 executable_reparse=0 template_reparse=0 work_writable=1 executable_writable=0 template_writable=0'
  executableRootReparseFree = Test-ReparseFree $executableRoot
  templateRootReparseFree = Test-ReparseFree $templateRoot
  workRootReparseFree = Test-ReparseFree $workRoot
  executableRootReadOnly = -not (Test-CanCreate $executableRoot)
  templateRootReadOnly = -not (Test-CanCreate $templateRoot)
  workRootWritable = Test-CanCreate $workRoot
}
$passed = @($checks.Values | Where-Object { -not $_ }).Count -eq 0
$report = [ordered]@{
  schemaVersion = 1
  createdAt = [DateTimeOffset]::UtcNow.ToString('o')
  passed = $passed
  identitySid = $identity.User.Value
  executableSha256 = $executableHash
  supervisorSha256 = $supervisorHash
  checks = $checks
}
$reportPath = if ([string]::IsNullOrWhiteSpace($env:MANDELBULBER_DEPLOYMENT_REPORT)) {
  Join-Path $workRoot 'windows-production-check.json'
} else {
  [IO.Path]::GetFullPath($env:MANDELBULBER_DEPLOYMENT_REPORT)
}
$workPrefix = $workRoot.TrimEnd('\') + '\'
if (-not $reportPath.StartsWith($workPrefix, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'MANDELBULBER_DEPLOYMENT_REPORT must stay below MANDELBULBER_WORK_ROOT.'
}
[IO.File]::WriteAllText($reportPath, (($report | ConvertTo-Json -Depth 4) + "`n"), [Text.UTF8Encoding]::new($false))
$report | ConvertTo-Json -Depth 4
if (-not $passed) { exit 1 }