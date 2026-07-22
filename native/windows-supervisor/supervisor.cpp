#define UNICODE
#define _UNICODE
#define NOMINMAX
#include <windows.h>

#include <cerrno>
#include <cwchar>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

namespace {

constexpr wchar_t kVersion[] = L"mandelbulber-supervisor 1";

void fail(const wchar_t* message) {
  std::wcerr << L"SUPERVISOR_ERROR: " << message << L"\n";
}

bool parseUnsigned(const wchar_t* value, unsigned long long* result) {
  if (value == nullptr || *value == L'\0' || *value == L'-') return false;
  wchar_t* end = nullptr;
  errno = 0;
  const unsigned long long parsed = std::wcstoull(value, &end, 10);
  if (errno != 0 || end == value || *end != L'\0') return false;
  *result = parsed;
  return true;
}

std::wstring quote(const std::wstring& argument) {
  if (argument.find_first_of(L" \t\n\v\"") == std::wstring::npos) return argument;
  std::wstring output = L"\"";
  size_t slashes = 0;
  for (const wchar_t character : argument) {
    if (character == L'\\') {
      ++slashes;
    } else if (character == L'\"') {
      output.append(slashes * 2 + 1, L'\\');
      output.push_back(L'\"');
      slashes = 0;
    } else {
      output.append(slashes, L'\\');
      slashes = 0;
      output.push_back(character);
    }
  }
  output.append(slashes * 2, L'\\');
  output.push_back(L'\"');
  return output;
}

bool isElevated(bool* elevated) {
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return false;
  TOKEN_ELEVATION elevation{};
  DWORD returned = 0;
  const BOOL ok = GetTokenInformation(token, TokenElevation, &elevation, sizeof(elevation), &returned);
  CloseHandle(token);
  if (!ok) return false;
  *elevated = elevation.TokenIsElevated != 0;
  return true;
}

bool absolutePath(const wchar_t* input, std::wstring* output) {
  std::vector<wchar_t> buffer(32768);
  const DWORD length = GetFullPathNameW(input, static_cast<DWORD>(buffer.size()), buffer.data(), nullptr);
  if (length == 0 || length >= buffer.size()) return false;
  output->assign(buffer.data(), length);
  return true;
}

bool hasReparseAncestor(std::wstring current, bool* hasReparse) {
  *hasReparse = false;
  while (true) {
    const DWORD attributes = GetFileAttributesW(current.c_str());
    if (attributes == INVALID_FILE_ATTRIBUTES) return false;
    if ((attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
      *hasReparse = true;
      return true;
    }
    const size_t separator = current.find_last_of(L"\\/");
    if (separator == std::wstring::npos) break;
    if (separator == 2 && current.size() >= 3 && current[1] == L':') {
      current.resize(3);
      const DWORD rootAttributes = GetFileAttributesW(current.c_str());
      if (rootAttributes == INVALID_FILE_ATTRIBUTES) return false;
      if ((rootAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) *hasReparse = true;
      break;
    }
    current.resize(separator);
  }
  return true;
}

bool canCreateProbe(const std::wstring& directory) {
  std::wstring probe = directory;
  if (!probe.empty() && probe.back() != L'\\' && probe.back() != L'/') probe.push_back(L'\\');
  probe.append(L".mandelbulber-mcp-write-probe-");
  probe.append(std::to_wstring(GetCurrentProcessId()));
  probe.push_back(L'-');
  probe.append(std::to_wstring(GetTickCount64()));
  HANDLE file = CreateFileW(
      probe.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
      FILE_ATTRIBUTE_TEMPORARY | FILE_FLAG_DELETE_ON_CLOSE, nullptr);
  if (file == INVALID_HANDLE_VALUE) return false;
  CloseHandle(file);
  return true;
}

bool reparseStatus(const wchar_t* requestedPath, bool* reparse, std::wstring* fullPath) {
  return absolutePath(requestedPath, fullPath) && hasReparseAncestor(*fullPath, reparse);
}

int productionCheck(const wchar_t* workPath, const wchar_t* executableRootPath, const wchar_t* templateRootPath) {
  bool elevated = false;
  bool workReparse = false;
  bool executableReparse = false;
  bool templateReparse = false;
  std::wstring work;
  std::wstring executableRoot;
  std::wstring templateRoot;
  wchar_t volume[MAX_PATH]{};
  wchar_t filesystem[MAX_PATH]{};
  const bool checked = isElevated(&elevated) &&
      reparseStatus(workPath, &workReparse, &work) &&
      reparseStatus(executableRootPath, &executableReparse, &executableRoot) &&
      reparseStatus(templateRootPath, &templateReparse, &templateRoot) &&
      GetVolumePathNameW(work.c_str(), volume, MAX_PATH) &&
      GetVolumeInformationW(volume, nullptr, 0, nullptr, nullptr, nullptr, filesystem, MAX_PATH);
  const bool ntfs = checked && _wcsicmp(filesystem, L"NTFS") == 0;
  const bool workWritable = checked && canCreateProbe(work);
  const bool executableWritable = checked && canCreateProbe(executableRoot);
  const bool templateWritable = checked && canCreateProbe(templateRoot);
  std::wcout << L"SUPERVISOR_PRODUCTION_CHECK 1 elevated=" << (elevated ? 1 : 0)
             << L" filesystem=" << (ntfs ? L"NTFS" : (checked ? filesystem : L"unknown"))
             << L" work_reparse=" << (workReparse ? 1 : 0)
             << L" executable_reparse=" << (executableReparse ? 1 : 0)
             << L" template_reparse=" << (templateReparse ? 1 : 0)
             << L" work_writable=" << (workWritable ? 1 : 0)
             << L" executable_writable=" << (executableWritable ? 1 : 0)
             << L" template_writable=" << (templateWritable ? 1 : 0) << L"\n";
  return checked && !elevated && ntfs && !workReparse && !executableReparse &&
      !templateReparse && workWritable && !executableWritable && !templateWritable ? 0 : 78;
}
int selfCheck(const wchar_t* requestedPath) {
  bool elevated = false;
  std::wstring fullPath;
  bool reparse = false;
  wchar_t volume[MAX_PATH]{};
  wchar_t filesystem[MAX_PATH]{};
  const bool checked = isElevated(&elevated) && absolutePath(requestedPath, &fullPath) &&
      hasReparseAncestor(fullPath, &reparse) &&
      GetVolumePathNameW(fullPath.c_str(), volume, MAX_PATH) &&
      GetVolumeInformationW(volume, nullptr, 0, nullptr, nullptr, nullptr, filesystem, MAX_PATH);
  const bool ntfs = checked && _wcsicmp(filesystem, L"NTFS") == 0;
  std::wcout << L"SUPERVISOR_SELF_CHECK 1 elevated=" << (elevated ? 1 : 0)
             << L" filesystem=" << (ntfs ? L"NTFS" : (checked ? filesystem : L"unknown"))
             << L" reparse=" << (reparse ? 1 : 0) << L"\n";
  return checked && !elevated && ntfs && !reparse ? 0 : 78;
}
std::wstring commandLine(int argc, wchar_t** argv, int first) {
  std::wstring output;
  for (int index = first; index < argc; ++index) {
    if (!output.empty()) output.push_back(L' ');
    output.append(quote(argv[index]));
  }
  return output;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  if (argc == 5 && std::wcscmp(argv[1], L"--production-check") == 0) {
    return productionCheck(argv[2], argv[3], argv[4]);
  }
  if (argc == 3 && std::wcscmp(argv[1], L"--self-check") == 0) {
    return selfCheck(argv[2]);
  }
  if (argc == 2 && std::wcscmp(argv[1], L"--version") == 0) {
    std::wcout << kVersion << L"\n";
    return 0;
  }
  if (argc < 11 || std::wcscmp(argv[1], L"--protocol") != 0 ||
      std::wcscmp(argv[2], L"1") != 0 || std::wcscmp(argv[3], L"--parent-pid") != 0 ||
      std::wcscmp(argv[5], L"--memory-bytes") != 0 ||
      std::wcscmp(argv[7], L"--active-process-limit") != 0 ||
      std::wcscmp(argv[9], L"--") != 0) {
    fail(L"invalid protocol arguments");
    return 64;
  }

  unsigned long long parentValue = 0;
  unsigned long long memoryBytes = 0;
  unsigned long long processLimit = 0;
  if (!parseUnsigned(argv[4], &parentValue) || parentValue == 0 ||
      parentValue > std::numeric_limits<DWORD>::max() ||
      !parseUnsigned(argv[6], &memoryBytes) || memoryBytes == 0 ||
      memoryBytes > std::numeric_limits<SIZE_T>::max() ||
      !parseUnsigned(argv[8], &processLimit) || processLimit == 0 ||
      processLimit > std::numeric_limits<DWORD>::max()) {
    fail(L"invalid numeric policy");
    return 64;
  }

  HANDLE parent = OpenProcess(SYNCHRONIZE, FALSE, static_cast<DWORD>(parentValue));
  if (parent == nullptr) {
    fail(L"cannot monitor parent process");
    return 70;
  }
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  if (job == nullptr) {
    CloseHandle(parent);
    fail(L"cannot create job object");
    return 70;
  }

  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags =
      JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS |
      JOB_OBJECT_LIMIT_JOB_MEMORY;
  limits.BasicLimitInformation.ActiveProcessLimit = static_cast<DWORD>(processLimit);
  limits.JobMemoryLimit = static_cast<SIZE_T>(memoryBytes);
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
    CloseHandle(job);
    CloseHandle(parent);
    fail(L"cannot apply job limits");
    return 70;
  }

  std::wstring line = commandLine(argc, argv, 10);
  std::vector<wchar_t> mutableLine(line.begin(), line.end());
  mutableLine.push_back(L'\0');
  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  startup.dwFlags = STARTF_USESTDHANDLES;
  startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
  startup.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
  startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  PROCESS_INFORMATION child{};
  if (!CreateProcessW(
          argv[10], mutableLine.data(), nullptr, nullptr, TRUE,
          CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW,
          nullptr, nullptr, &startup, &child)) {
    CloseHandle(job);
    CloseHandle(parent);
    fail(L"cannot create child process");
    return 71;
  }
  if (!AssignProcessToJobObject(job, child.hProcess)) {
    TerminateProcess(child.hProcess, 72);
    CloseHandle(child.hThread);
    CloseHandle(child.hProcess);
    CloseHandle(job);
    CloseHandle(parent);
    fail(L"cannot assign child to job object");
    return 72;
  }
  if (ResumeThread(child.hThread) == static_cast<DWORD>(-1)) {
    TerminateJobObject(job, 73);
    CloseHandle(child.hThread);
    CloseHandle(child.hProcess);
    CloseHandle(job);
    CloseHandle(parent);
    fail(L"cannot resume child process");
    return 73;
  }
  CloseHandle(child.hThread);

  HANDLE watched[] = {child.hProcess, parent};
  const DWORD wait = WaitForMultipleObjects(2, watched, FALSE, INFINITE);
  DWORD exitCode = 74;
  if (wait == WAIT_OBJECT_0) {
    if (!GetExitCodeProcess(child.hProcess, &exitCode)) exitCode = 74;
  } else {
    TerminateJobObject(job, 75);
    WaitForSingleObject(child.hProcess, 5000);
    exitCode = 75;
  }
  CloseHandle(child.hProcess);
  CloseHandle(job);
  CloseHandle(parent);
  return static_cast<int>(exitCode);
}
