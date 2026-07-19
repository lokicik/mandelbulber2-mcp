# Runtime verification tests

## Why these tests remain unresolved

No installed or locally built `mandelbulber2` executable was callable during the
source investigation. The commands below must be run against the executable that
will be deployed with the MCP. They use only disposable copies and an isolated
profile; they do not modify the upstream checkout.

Run these tests with PowerShell 7 or newer on Windows. Replace only the `$exe`
assignment. Every Mandelbulber argv element is passed through
`ProcessStartInfo.ArgumentList`, not a shell command string.

## One-time harness

```powershell
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($PSVersionTable.PSVersion.Major -lt 7) {
    throw 'This harness requires PowerShell 7 or newer.'
}

$workspace = 'C:\Users\LOKMAN\Desktop\personalProjects\mandelbulb-workspace'
$exe = 'C:\REPLACE\WITH\Mandelbulber\mandelbulber2.exe'
$sourceTemplate = Join-Path $workspace 'mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\toolbar\mandelbulb_power_2.fract'
$flightSource = Join-Path $workspace 'mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\examples\flight_anim_menger sponge_3.fract'
$keyframeSource = Join-Path $workspace 'mandelbulber2\mandelbulber2\deploy\share\mandelbulber2\examples\keyframe_anim_mandelbulb.fract'

$exe = (Resolve-Path -LiteralPath $exe).Path
$sourceTemplate = (Resolve-Path -LiteralPath $sourceTemplate).Path
$flightSource = (Resolve-Path -LiteralPath $flightSource).Path
$keyframeSource = (Resolve-Path -LiteralPath $keyframeSource).Path
$installDir = Split-Path -Parent $exe

$sandbox = Join-Path ([IO.Path]::GetTempPath()) ('mandelbulber-mcp-runtime-' + [guid]::NewGuid().ToString('N'))
$profileRoot = Join-Path $sandbox 'profile'
$workRoot = Join-Path $sandbox 'work'
$renderRoot = Join-Path $sandbox 'render'
New-Item -ItemType Directory -Path $profileRoot,$workRoot,$renderRoot | Out-Null

$scene = Join-Path $workRoot 'scene.fract'
$output = Join-Path $renderRoot 'preview.png'
$log = Join-Path $renderRoot 'preview.log'
Copy-Item -LiteralPath $sourceTemplate -Destination $scene

$oldHome = $env:HOME
$oldUserProfile = $env:USERPROFILE
$env:HOME = $profileRoot
$env:USERPROFILE = $profileRoot

function Invoke-Mandelbulber {
    param(
        [Parameter(Mandatory)] [string[]] $Arguments,
        [int] $TimeoutSeconds = 30
    )

    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $exe
    $psi.WorkingDirectory = $installDir
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    foreach ($argument in $Arguments) {
        [void]$psi.ArgumentList.Add($argument)
    }

    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $psi
    $startedAt = [DateTimeOffset]::UtcNow
    if (-not $process.Start()) { throw 'Mandelbulber process did not start.' }
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    $timedOut = -not $process.WaitForExit($TimeoutSeconds * 1000)
    if ($timedOut) {
        try { $process.Kill($true) } catch { }
        $process.WaitForExit()
    }
    $stdout = $stdoutTask.GetAwaiter().GetResult()
    $stderr = $stderrTask.GetAwaiter().GetResult()
    $finishedAt = [DateTimeOffset]::UtcNow

    [pscustomobject]@{
        Arguments = $Arguments
        ExitCode = if ($timedOut) { $null } else { $process.ExitCode }
        TimedOut = $timedOut
        DurationMs = [int]($finishedAt - $startedAt).TotalMilliseconds
        Stdout = $stdout
        Stderr = $stderr
    }
}

function Get-PngInfo {
    param([Parameter(Mandatory)] [string] $Path)
    [byte[]]$bytes = [IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -lt 24) { throw 'PNG is shorter than 24 bytes.' }
    [byte[]]$expected = 137,80,78,71,13,10,26,10
    for ($i = 0; $i -lt 8; $i++) {
        if ($bytes[$i] -ne $expected[$i]) { throw 'Invalid PNG signature.' }
    }
    $chunk = [Text.Encoding]::ASCII.GetString($bytes, 12, 4)
    if ($chunk -ne 'IHDR') { throw 'First PNG chunk is not IHDR.' }
    $width = (($bytes[16] -shl 24) -bor ($bytes[17] -shl 16) -bor ($bytes[18] -shl 8) -bor $bytes[19])
    $height = (($bytes[20] -shl 24) -bor ($bytes[21] -shl 16) -bor ($bytes[22] -shl 8) -bor $bytes[23])
    [pscustomobject]@{
        Path = (Resolve-Path -LiteralPath $Path).Path
        Width = $width
        Height = $height
        SizeBytes = $bytes.Length
        Sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
    }
}
```

When all tests are complete, restore the environment in the same PowerShell
session:

```powershell
$env:HOME = $oldHome
$env:USERPROFILE = $oldUserProfile
Write-Host "Disposable results remain at: $sandbox"
```

Delete `$sandbox` only after reviewing the captured outputs. Do not point it at an
existing directory.

## T01 — executable identity and help surfaces

```powershell
$version = Invoke-Mandelbulber @('--version') 10
$help = Invoke-Mandelbulber @('--help') 10
$helpInput = Invoke-Mandelbulber @('--help-input') 10
$helpExamples = Invoke-Mandelbulber @('--help-examples') 10
$helpOpenCl = Invoke-Mandelbulber @('--help-opencl') 20
$list = Invoke-Mandelbulber @('--list','--no-cli-color') 20
$version,$help,$helpInput,$helpExamples,$helpOpenCl,$list | Format-List
```

Expected result:

- `--version` exits zero and identifies `2.35-dev`.
- help commands exit rather than opening the GUI.
- `--list` contains `image_width=800`, `image_height=600`, and fractal defaults,
  but no type/range columns.
- `--help-opencl` identifies OpenCL support or returns one of the explicit OpenCL
  CLI errors.

Confirms/rejects: the deployed executable matches the pinned contract; the Qt help
surface matches the inspected parser; CPU/OpenCL build evidence; negative exit-code
representation on this platform. Reject MVP deployment on version mismatch.

## T02 — successful bounded headless still and PNG verification

```powershell
$still = Invoke-Mandelbulber @(
    '--nogui','--no-cli-color',
    '--format','png',
    '--res','64x48',
    '--output',$output,
    '--logfilepath',$log,
    $scene
) 120
$still | Format-List
$png = Get-PngInfo -Path $output
$png | Format-List
if ($png.Width -ne 64 -or $png.Height -ne 48) { throw 'Unexpected preview dimensions.' }
```

Expected result: process exits, a nonempty `64x48` PNG exists at `$output`, and a
log exists at `$log`. Startup/progress/claimed save path may appear on stdout.

Confirms/rejects: the source-supported still invocation actually works in the
deployed build; `--output` extension handling; process exit after a still;
effective `--res`; PNG artifact verification. This is the gating runtime test for
the MVP.

## T03 — stdout, stderr, and log routing

```powershell
$still.Stdout
$still.Stderr
Get-Content -LiteralPath $log -ErrorAction SilentlyContinue
```

Expected result: ordinary startup/progress and `Image saved to:` are on stdout;
Qt warnings may be on stderr depending on application console settings; the custom
log receives logged messages.

Confirms/rejects: actual channel routing and whether the deployed configuration
adds ANSI or localized text. No test result should promote these streams to a
machine-readable success protocol.

## T04 — invalid CLI values and exit codes

```powershell
$badResolution = Invoke-Mandelbulber @(
    '--nogui','--res','0x48','--output',(Join-Path $renderRoot 'bad-res.png'),$scene
) 20
$badFormat = Invoke-Mandelbulber @(
    '--nogui','--format','gif','--output',(Join-Path $renderRoot 'bad-format.png'),$scene
) 20
$badResolution,$badFormat | Format-List
```

Expected result: both terminate without images. Source error values are `-14` for
resolution and `-16` for format (`command_line_interface.hpp:59-87`), though the
observed process API may expose wrapped values.

Confirms/rejects: deployed parser validation and platform exit-code representation.

## T05 — nonexistent scene path

```powershell
$missingScene = Join-Path $workRoot 'does-not-exist.fract'
$missingOutput = Join-Path $renderRoot 'missing-scene.png'
$missing = Invoke-Mandelbulber @(
    '--nogui','--format','png','--res','64x48','--output',$missingOutput,$missingScene
) 60
$missing | Format-List
Test-Path -LiteralPath $missingOutput
```

Expected from the source: the nonexistent path may be fed to
`LoadFromString()`, its failed `Decode()` ignored, and a default/partial scene may
still reach rendering. Either an image or success-looking output would confirm
that unsafe fallback. A clean nonzero rejection would contradict the inspected
call-path expectation and should be recorded as packaging/source drift.

Confirms/rejects: whether a missing scene is safely rejected. The MCP must perform
its own existence/identity check regardless.

## T06 — unknown override

```powershell
$unknownOutput = Join-Path $renderRoot 'unknown-override.png'
$unknownOverride = Invoke-Mandelbulber @(
    '--nogui','--no-cli-color',
    '--override','definitely_unknown_parameter=1',
    '--format','png','--res','64x48','--output',$unknownOutput,$scene
) 120
$unknownOverride | Format-List
if (Test-Path -LiteralPath $unknownOutput) { Get-PngInfo $unknownOutput | Format-List }
```

Expected from the source: warning rather than parser failure, followed by a render
attempt. The warning may be in stderr or the log.

Confirms/rejects: unknown overrides do not provide a reliable typed update result.
This test supports the decision not to expose arbitrary overrides.

## T07 — unknown/malformed `.fract` record tolerance

```powershell
$malformedScene = Join-Path $workRoot 'malformed.fract'
$malformedOutput = Join-Path $renderRoot 'malformed.png'
$text = [IO.File]::ReadAllText($sourceTemplate)
$newline = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$text = $text.Replace('[main_parameters]', '[main_parameters]' + $newline + 'definitely_unknown_parameter 1;')
[IO.File]::WriteAllText($malformedScene, $text, [Text.UTF8Encoding]::new($false))
$malformed = Invoke-Mandelbulber @(
    '--nogui','--no-cli-color','--format','png','--res','64x48',
    '--output',$malformedOutput,$malformedScene
) 120
$malformed | Format-List
Test-Path -LiteralPath $malformedOutput
```

Expected from the source: one unknown line produces an error message, but
`Decode()` can still return true because it stops only after the fourth error; the
CLI ignores the result either way. A render may occur and exit zero.

Confirms/rejects: partial-error tolerance and headless diagnostic routing. The MCP
static validator must reject the scene.

## T08 — `--touch` is destructive and not validation

```powershell
$touchScene = Join-Path $workRoot 'touch-disposable.fract'
Copy-Item -LiteralPath $malformedScene -Destination $touchScene
$beforeTouch = Get-FileHash -Algorithm SHA256 -LiteralPath $touchScene
$touch = Invoke-Mandelbulber @('--touch',$touchScene) 30
$afterTouch = Get-FileHash -Algorithm SHA256 -LiteralPath $touchScene
$touch | Format-List
$beforeTouch,$afterTouch | Format-Table
Select-String -LiteralPath $touchScene -Pattern 'definitely_unknown_parameter'
```

Expected from the source: exit zero, changed hash, canonical rewrite, and removal
of the unknown record. Error text may still be emitted.

Confirms/rejects: `--touch` overwrites and normalizes even a partially malformed
file and cannot be used as authoritative validation. Never run this command on a
source template.

## T09 — output-save false success

```powershell
$absentParent = Join-Path $sandbox ('absent-' + [guid]::NewGuid().ToString('N'))
$unwritableOutput = Join-Path $absentParent 'preview.png'
$saveFailure = Invoke-Mandelbulber @(
    '--nogui','--no-cli-color','--format','png','--res','64x48',
    '--output',$unwritableOutput,$scene
) 120
$saveFailure | Format-List
Test-Path -LiteralPath $unwritableOutput
```

Expected from the source: render may finish, stdout may still say `Image saved
to:`, and exit may be zero even though the nonexistent parent prevents the output
file from being created.

Confirms/rejects: the headless wrapper ignores save results. The MCP success
decision must be artifact-based.

## T10 — headless-still script evaluation

```powershell
$scriptScene = Join-Path $workRoot 'script-width.fract'
$scriptOutput = Join-Path $renderRoot 'script-width.png'
$text = [IO.File]::ReadAllText($sourceTemplate)
$newline = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$insert = '[main_parameters]' + $newline + 'image_width 64;128;' + $newline + 'image_height 48;'
$text = $text.Replace('[main_parameters]', $insert)
[IO.File]::WriteAllText($scriptScene, $text, [Text.UTF8Encoding]::new($false))
$scriptResult = Invoke-Mandelbulber @(
    '--nogui','--no-cli-color','--format','png','--output',$scriptOutput,$scriptScene
) 120
$scriptResult | Format-List
$scriptPng = Get-PngInfo $scriptOutput
$scriptPng | Format-List
```

Expected from the source call graph: width is 64, showing that the script `128`
was stored but not evaluated in direct headless still rendering. Width 128 would
show an evaluation path missed by static call tracing.

Confirms/rejects: mode-dependent script execution. Scripts remain forbidden in
the MVP in either case.

## T11 — one-frame flight animation

```powershell
$flightDir = Join-Path $renderRoot 'flight'
New-Item -ItemType Directory -Path $flightDir | Out-Null
$flight = Invoke-Mandelbulber @(
    '--flight','--never-delete','--start','0','--end','1',
    '--format','png','--res','32x24','--output',$flightDir,$flightSource
) 120
$flight | Format-List
Get-ChildItem -LiteralPath $flightDir -Recurse | Select-Object FullName,Length
```

Expected result: either one bounded frame is produced and the process exits, or a
crash/hang exposes the global-application/event-processing anomaly. Existing
output must not be deleted because the directory is fresh.

Confirms/rejects: actual animation startup, range handling, output-directory
selection, and process exit. Animation remains out of MVP regardless.

## T12 — one-frame keyframe animation

```powershell
$keyframeDir = Join-Path $renderRoot 'keyframe'
New-Item -ItemType Directory -Path $keyframeDir | Out-Null
$keyframe = Invoke-Mandelbulber @(
    '--keyframe','--never-delete','--start','0','--end','1',
    '--fpk','1','--format','png','--res','32x24',
    '--output',$keyframeDir,$keyframeSource
) 120
$keyframe | Format-List
Get-ChildItem -LiteralPath $keyframeDir -Recurse | Select-Object FullName,Length
```

Expected result: one bounded keyframe is produced and the process exits, or the
failure mode is captured. The directory is fresh, so `--never-delete` must not
remove anything.

Confirms/rejects: keyframe execution, `--fpk`, output-directory selection, and
exit behavior. Keyframes remain out of MVP.

## T13 — persistent queue liveness and process cleanup

Run this only with the isolated profile established by the harness. Its queue is
new and must not contain user work.

```powershell
$queue = Invoke-Mandelbulber @('--queue','--no-cli-color') 5
$queue | Format-List
```

Expected from the source: `TimedOut=True`; output reports that the queue is empty
and waiting. The harness kills the complete descendant tree via `Kill($true)`.
An immediate crash instead would expose the null `gApplication` issue in this
build.

Confirms/rejects: queue mode is a long-lived worker rather than a finite batch,
and the proposed timeout cleanup works. Queue mode remains forbidden in the MVP.

## T14 — positional scene without `--nogui`

This test may open a visible GUI if the deployed build supports it. The harness
uses `CreateNoWindow`, but that does not suppress a Qt GUI window.

```powershell
$positionalOnly = Invoke-Mandelbulber @($scene) 5
$positionalOnly | Format-List
```

Expected from implementation: the process does not select still mode and remains
in GUI/event-loop behavior until killed. If it performs a finite no-GUI render,
the parser help sentence is implemented elsewhere than the inspected call path.

Confirms/rejects: the discrepancy between positional help text
(`command_line_interface.cpp:196-201`) and no-GUI selection
(`:243-283,384-394`). The MCP always supplies explicit `--nogui`.

## Runtime acceptance decision

The MVP is runtime-approved only if:

- T01 reports exactly `2.35-dev`;
- T02 produces and verifies the correct `64x48` PNG and exits within 120 seconds;
- the harness can terminate every timeout without an orphan;
- observed profile/output writes stay inside `$sandbox` apart from reads of the
  executable installation and source template;
- any deviations from source expectations are documented and reflected in the
  server's fail-closed rules.

T05–T10 are expected to demonstrate why the server cannot trust Mandelbulber's
load, override, touch, script, stdout, or exit behavior. They are not reasons to
relax server-side checks.

