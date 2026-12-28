# Cài phần điều khiển từ iPhone vào Windows. Chạy lại để cập nhật, giữ nguyên mật khẩu và iPhone đã ghép.
# Cài cho riêng tài khoản này, không cần quyền quản trị. Chỉ bước mở tường lửa mới hỏi quyền đó.
param([switch]$GoBo)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # thanh tiến độ của PowerShell làm tải chậm đi nhiều lần
$NodeVersion = 'v24.24.0'
$NodeSum = @{
  x64   = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
  arm64 = 'd195496fd982b3eb399836039a4e94a110c887aa500d33ac3e4c0a4f347de096'
}
$Base = Join-Path $env:LOCALAPPDATA 'DieuKhien'
$App = Join-Path $Base 'app'
$Exe = Join-Path $App 'DieuKhien.exe'
$Node = Join-Path $Base 'node\node.exe'
$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$RemoveKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DieuKhien'
$Menu = [Environment]::GetFolderPath('Programs')
$Link = Join-Path $Menu 'Điều Khiển Windows.lnk'

function Say($text) { Write-Host; Write-Host $text -ForegroundColor Cyan }
function Yes($question) { return (Read-Host "$question [C/k]") -notmatch '^\s*[kKnN]' }

# Chạy chương trình ngoài mà không coi chữ in ra ở luồng lỗi là hỏng.
function Quiet([scriptblock]$what) { $ErrorActionPreference = 'Continue'; & $what 2>$null }

function Stop-App {
  Get-Process DieuKhien -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Base\*" } | Stop-Process -Force
  # Máy chủ thấy phần nền tắt thì tự ghi nốt rồi thoát.
  for ($i = 0; $i -lt 40; $i++) {
    $left = @(Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Node })
    if ($left.Count -eq 0) { return }
    Start-Sleep -Milliseconds 200
  }
  $left | Stop-Process -Force
  Start-Sleep -Milliseconds 500
}

# Chạy một đoạn lệnh bằng quyền quản trị: Windows hiện bảng hỏi. Trả về $true nếu làm được.
function Invoke-Admin($command) {
  $code = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("`$ErrorActionPreference = 'Stop'; try { $command } catch { exit 1 }"))
  try {
    $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList "-NoProfile -EncodedCommand $code"
    return $p.ExitCode -eq 0
  } catch { return $false } # bấm Không ở bảng hỏi
}

if ($GoBo) {
  Set-Location $env:TEMP
  Say 'Gỡ Điều Khiển Windows'
  Stop-App
  Remove-ItemProperty $RunKey -Name DieuKhien -ErrorAction SilentlyContinue
  if (@(Get-NetFirewallRule -Group DieuKhien -ErrorAction SilentlyContinue).Count -gt 0) {
    Write-Host 'Windows sẽ hỏi quyền để đóng lại tường lửa. Hãy bấm Có.'
    if (-not (Invoke-Admin 'Remove-NetFirewallRule -Group DieuKhien')) { Write-Host 'Chưa đóng lại được tường lửa. Phần đó không còn tác dụng gì khi chương trình đã gỡ.' }
  }
  Remove-Item $Link -Force -ErrorAction SilentlyContinue
  Remove-Item $Base -Recurse -Force
  Remove-Item $RemoveKey -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Đã gỡ. Tailscale và Claude vẫn còn, vì có thể bạn dùng cho việc khác.'
  Read-Host 'Bấm Enter để đóng' | Out-Null
  exit 0
}

if ([Environment]::OSVersion.Version.Build -lt 17763) { throw 'Cần Windows 10 bản 1809 trở lên, hoặc Windows 11.' }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($admin) { Write-Host 'Lần sau chỉ cần bấm đúp như bình thường, không phải chọn Chạy bằng quyền quản trị.' }
$from = Join-Path $PSScriptRoot 'goi'
if (-not (Test-Path (Join-Path $from 'Agent.cs'))) { throw 'Thiếu thư mục goi. Hãy giải nén cả file zip rồi chạy lại.' }

Say '1. Tải Node, phần mềm chạy máy chủ, từ nodejs.org'
$arch = if ('ARM64' -in $env:PROCESSOR_ARCHITECTURE, $env:PROCESSOR_ARCHITEW6432) { 'arm64' } else { 'x64' }
$sum = $NodeSum[$arch]
if ((Test-Path $Node) -and (Get-FileHash $Node -Algorithm SHA256).Hash -eq $sum) { Write-Host 'Đã có sẵn.' }
else {
  Write-Host 'Khoảng 90 MB, chờ một chút.'
  New-Item (Split-Path $Node) -ItemType Directory -Force | Out-Null
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest "https://nodejs.org/dist/$NodeVersion/win-$arch/node.exe" -OutFile "$Node.moi" -UseBasicParsing
  if ((Get-FileHash "$Node.moi" -Algorithm SHA256).Hash -ne $sum) { Remove-Item "$Node.moi"; throw 'File tải về không khớp mã kiểm tra. Chạy lại nhé.' }
  Stop-App
  Move-Item "$Node.moi" $Node -Force
  Write-Host 'Xong.'
}

Say '2. Dựng chương trình'
$csc = @('FrameworkArm64', 'Framework64') | ForEach-Object { "$env:WINDIR\Microsoft.NET\$_\v4.0.30319\csc.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { throw 'Máy thiếu .NET Framework 4. Vào Cài đặt, Windows Update, cập nhật máy rồi chạy lại.' }
$new = "$App.moi"
if (Test-Path $new) { Remove-Item $new -Recurse -Force }
Copy-Item $from $new -Recurse
Get-ChildItem $new -Recurse -File | Unblock-File
Push-Location $new
try {
  $told = & $csc /nologo /target:winexe /optimize+ /codepage:65001 /win32manifest:app.manifest /out:DieuKhien.exe /r:System.Core.dll /r:Microsoft.CSharp.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll Native.cs Input.cs Capture.cs Agent.cs Tools.cs
  if ($LASTEXITCODE -ne 0) { $told | Write-Host; throw 'Không dựng được chương trình. Chụp lại màn hình này để được hỗ trợ.' }
} finally { Pop-Location }
Stop-App
if (Test-Path $App) { Remove-Item $App -Recurse -Force }
Move-Item $new $App
Copy-Item $PSCommandPath (Join-Path $Base 'cai-dat.ps1') -Force
Set-ItemProperty $RunKey -Name DieuKhien -Value "`"$Exe`""
# Tạo bằng tên không dấu rồi đổi, vì công cụ tạo lối tắt không nhận tên có dấu.
$plain = Join-Path $Menu 'DieuKhien.lnk'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($plain)
$s.TargetPath = $Exe
$s.WorkingDirectory = $App
$s.Save()
Move-Item $plain $Link -Force
New-Item $RemoveKey -Force | Out-Null
@{ DisplayName = 'Điều Khiển Windows'; Publisher = 'Tự cài'; DisplayVersion = '1.0'; InstallLocation = $Base
  UninstallString = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Base\cai-dat.ps1`" -GoBo" }.GetEnumerator() | ForEach-Object { Set-ItemProperty $RemoveKey -Name $_.Key -Value $_.Value }
Set-ItemProperty $RemoveKey -Name NoModify -Value 1 -Type DWord
Write-Host 'Xong. Từ nay chương trình tự chạy mỗi khi bạn đăng nhập.'

Say '3. Tường lửa'
if (@(Get-NetFirewallRule -Group DieuKhien -ErrorAction SilentlyContinue).Count -ge 2) { Write-Host 'Đã mở từ trước.' }
else {
  Write-Host 'Cần mở đường cho iPhone vào, chỉ từ mạng riêng (nhà, văn phòng) và Tailscale. Windows sẽ hỏi quyền quản trị, hãy bấm Có.'
  $path = $Node.Replace("'", "''")
  $rules = @"
Get-NetFirewallRule -Group DieuKhien -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-NetFirewallApplicationFilter -Program '$path' -ErrorAction SilentlyContinue | Get-NetFirewallRule | Remove-NetFirewallRule
`$r = @{ Group = 'DieuKhien'; Direction = 'Inbound'; Action = 'Allow'; Protocol = 'TCP'; LocalPort = 8442, 8443; Program = '$path' }
New-NetFirewallRule @r -DisplayName 'Dieu Khien Windows (mang rieng)' -Profile Private, Domain -RemoteAddress LocalSubnet
New-NetFirewallRule @r -DisplayName 'Dieu Khien Windows (Tailscale)' -Profile Any -RemoteAddress 100.64.0.0/10 -LocalAddress 100.64.0.0/10
"@
  if (Invoke-Admin $rules) { Write-Host 'Đã mở.' } else { Write-Host 'Chưa mở được, iPhone có thể chưa vào được. Chạy lại bộ cài và bấm Có để mở.' }
}

Say '4. Mật khẩu để vào từ iPhone'
if (Test-Path (Join-Path $Base 'data\password.json')) { Write-Host 'Đang dùng mật khẩu đã đặt. Đổi bằng biểu tượng điện thoại cạnh đồng hồ, mục Đặt mật khẩu.' }
else {
  & $Node (Join-Path $App 'password.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Host 'Chưa đặt. Đặt sau bằng biểu tượng điện thoại cạnh đồng hồ.' }
}
# Mở qua explorer để chương trình chạy bằng quyền thường, kể cả khi bộ cài đang chạy bằng quyền quản trị.
Start-Process explorer.exe "`"$Exe`""

Say '5. Tailscale, để iPhone nối được từ mọi nơi'
$ts = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
if (-not (Test-Path $ts) -and (Yes 'Máy chưa có Tailscale. Cài bây giờ?')) {
  if (Get-Command winget -ErrorAction SilentlyContinue) { & winget install --id Tailscale.Tailscale -e --source winget }
  if (-not (Test-Path $ts)) {
    Start-Process 'https://tailscale.com/download/windows'
    Read-Host 'Tải và cài Tailscale từ trang vừa mở, xong thì quay lại đây bấm Enter' | Out-Null
  }
}
$ip = $null
if (Test-Path $ts) {
  $ip = Quiet { & $ts ip -4 } | Select-Object -First 1
  if (-not $ip) {
    Write-Host 'Đăng nhập Tailscale cùng tài khoản với iPhone, theo đường dẫn hiện ra dưới đây.'
    & $ts up
    $ip = Quiet { & $ts ip -4 } | Select-Object -First 1
  }
}

Say '6. Claude, để ra lệnh bằng lời'
$claude = (Test-Path "$HOME\.local\bin\claude.exe") -or (Test-Path "$env:APPDATA\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe")
if (-not $claude -and (Yes 'Máy chưa có Claude Code. Cài từ claude.ai? Bỏ qua thì vẫn xem và điều khiển được.')) {
  try { Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression } catch { Write-Host "Chưa cài được Claude: $_" }
}
if (Test-Path "$HOME\.local\bin\claude.exe") { Write-Host 'Nếu chưa đăng nhập, mở Terminal, gõ claude rồi làm theo hướng dẫn một lần.' }

Say 'Đã cài xong. Còn một việc trên iPhone:'
if ($ip) { Write-Host "Bật Tailscale, mở Safari, vào  http://${ip}:8442  và làm theo trang đó." }
else { Write-Host 'Bật Tailscale trên máy này và trên iPhone, rồi mở  http://<địa chỉ Tailscale của máy này>:8442  bằng Safari.' }
