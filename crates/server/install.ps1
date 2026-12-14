# Installs the NextTodo command line from a NextTodo server, the version it runs, into
# %LOCALAPPDATA%\Programs\nexttodo, and puts that first in the user's PATH, on Windows
# (docs/design/agent-setup.md#命令行从哪下载). The server serves this as /install.ps1:
#
#   $env:NEXTTODO_FROM = "https://todo.example.com"; irm https://todo.example.com/install.ps1 | iex
#
# In a script block of its own: `iex` runs it in the caller's session, whose settings it would change.
& {
  $ErrorActionPreference = 'Stop'
  # Windows PowerShell's progress bar slows a download down manyfold.
  $ProgressPreference = 'SilentlyContinue'
  if (-not $env:NEXTTODO_FROM) { throw '请将 NEXTTODO_FROM 设为 NextTodo 服务器的地址' }
  # Not the desktop app's folder, %LOCALAPPDATA%\NextTodo, whose uninstaller would take it along.
  $dir = Join-Path $env:LOCALAPPDATA 'Programs\nexttodo'
  $exe = Join-Path $dir 'nexttodo.exe'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Invoke-WebRequest -UseBasicParsing -Uri "$($env:NEXTTODO_FROM.TrimEnd('/'))/cli/nexttodo-windows-x64.exe" -OutFile "$exe.part"
  # One running, as `nexttodo mcp` may be, can't be written over or deleted, but can be renamed; then
  # the old ones go, but for those still running.
  if (Test-Path $exe) { Move-Item -Path $exe -Destination "$exe.$([guid]::NewGuid()).old" }
  Move-Item -Path "$exe.part" -Destination $exe
  Get-ChildItem -Path $dir -Filter '*.old' | Remove-Item -ErrorAction SilentlyContinue

  # First in the user's PATH as the registry has it, `%variables%` unexpanded, also when it is further
  # down, behind another command line; then the programs running are told, and this session.
  $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
  $dirs = @($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames') -split ';' | Where-Object { $_ })
  if ($dirs[0] -ne $dir) {
    $key.SetValue('Path', (@($dir) + @($dirs | Where-Object { $_ -ne $dir })) -join ';', 'ExpandString')
    Add-Type -Namespace NextTodo -Name User32 -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, UIntPtr w, string l, uint flags, uint timeout, out UIntPtr result);'
    $result = [UIntPtr]::Zero
    # WM_SETTINGCHANGE to every window, giving up on those that hang.
    [void][NextTodo.User32]::SendMessageTimeout([IntPtr]0xffff, 0x1a, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$result)
  }
  $env:Path = (@($dir) + @($env:Path -split ';' | Where-Object { $_ -and $_ -ne $dir })) -join ';'
  Write-Host "已安装 $(& $exe --version)：$exe"
}
