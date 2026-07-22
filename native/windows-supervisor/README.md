# Windows render supervisor

This dependency-free Win32 helper owns Mandelbulber in a Job Object. Closing or
terminating the helper closes the job and kills every renderer process. It also
monitors the Node parent so a server crash cannot orphan Mandelbulber.

Build an unsigned development binary from a Visual Studio developer shell:

```powershell
cmake -S native/windows-supervisor -B build/windows-supervisor -A x64
cmake --build build/windows-supervisor --config Release
```

Production releases must Authenticode-sign the resulting executable, place it
under `native/win32-x64/`, and configure its exact SHA-256 through
`MANDELBULBER_SUPERVISOR_SHA256`.

Before each production render the server runs:

```text
mandelbulber-supervisor --production-check WORK_ROOT EXECUTABLE_ROOT TEMPLATE_ROOT
```

The check succeeds only for a non-elevated process on NTFS when all three roots
are reparse-free, the work root is writable, and the executable and template
roots are not writable by the current identity.