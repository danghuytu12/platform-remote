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
$Bridge = Join-Path $Base 'cau-noi\cau-noi.exe'
$Safe = Join-Path $env:ProgramFiles 'DieuKhienMoKhoa' # chỉ quản trị viên sửa được, vì phần này chạy bằng quyền hệ thống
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
  # Máy chủ thấy phần nền tắt thì tự ghi nốt rồi thoát. Chat đang mở ở VS Code cũng dùng node này, nên chỉ tính đúng máy chủ.
  for ($i = 0; $i -lt 40; $i++) {
    $left = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $Node -and $_.CommandLine -like '*\app\server\main.mjs*' })
    if ($left.Count -eq 0) { return }
    Start-Sleep -Milliseconds 200
  }
  $left | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 500
}

# Đặt file mới vào chỗ file cũ, kể cả khi file cũ đang chạy: Windows không cho xóa file đang chạy nhưng cho đổi tên.
function Set-NewFile($new, $path) {
  $folder = Split-Path $path
  if (Test-Path $path) { Move-Item $path (Join-Path $folder "$([guid]::NewGuid()).cu") }
  Move-Item $new $path
  Get-ChildItem $folder -Filter *.cu | Remove-Item -Force -ErrorAction SilentlyContinue
}

# Chạy một đoạn lệnh bằng quyền quản trị: Windows hiện bảng hỏi. Trả về $true nếu làm được.
function Invoke-Admin($command) {
  $code = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("`$ErrorActionPreference = 'Stop'; try { $command } catch { exit 1 }"))
  try {
    $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList "-NoProfile -EncodedCommand $code"
    return $p.ExitCode -eq 0
  } catch { return $false } # bấm Không ở bảng hỏi
}

# Gỡ dịch vụ mở khóa, chạy bằng quyền quản trị.
$DropUnlock = @"
if (Get-Service DieuKhienMoKhoa -ErrorAction SilentlyContinue) {
  Stop-Service DieuKhienMoKhoa -Force -ErrorAction SilentlyContinue
  sc.exe delete DieuKhienMoKhoa | Out-Null
  for (`$i = 0; `$i -lt 50 -and (Get-Service DieuKhienMoKhoa -ErrorAction SilentlyContinue); `$i++) { Start-Sleep -Milliseconds 200 }
  Start-Sleep -Milliseconds 500
}
if (Test-Path '$Safe') { Remove-Item '$Safe' -Recurse -Force }
"@

if ($GoBo) {
  Set-Location $env:TEMP
  Say 'Gỡ Điều Khiển Windows'
  if (Test-Path $Bridge) {
    Write-Host 'Nếu VS Code đang dùng chung chat với iPhone, mở Settings của VS Code, tìm claude process wrapper và xóa dòng trong đó, nếu không Claude ở VS Code sẽ không mở được.'
    Read-Host 'Làm xong, hoặc chưa từng đặt dòng đó, thì bấm Enter' | Out-Null
    for ($i = 0; @(Get-Process cau-noi -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Base\*" }).Count -gt 0; $i++) {
      if ($i -ge 3) { throw 'VS Code vẫn đang mở chat qua chương trình này nên chưa gỡ gì. Đóng hẳn VS Code rồi gỡ lại.' }
      Read-Host 'VS Code còn chat đang mở qua chương trình này. Đóng hẳn VS Code rồi bấm Enter' | Out-Null
    }
  }
  Stop-App
  Remove-ItemProperty $RunKey -Name DieuKhien -ErrorAction SilentlyContinue
  if ((Test-Path $Safe) -or @(Get-NetFirewallRule -Group DieuKhien -ErrorAction SilentlyContinue).Count -gt 0) {
    Write-Host 'Windows sẽ hỏi quyền để đóng lại tường lửa và gỡ phần mở khóa. Hãy bấm Có.'
    if (-not (Invoke-Admin "Get-NetFirewallRule -Group DieuKhien -ErrorAction SilentlyContinue | Remove-NetFirewallRule`n$DropUnlock")) {
      if (Test-Path $Safe) { throw 'Chưa gỡ được phần mở khóa. Chạy gỡ lại và bấm Có khi Windows hỏi.' }
      Write-Host 'Chưa đóng lại được tường lửa. Phần đó không còn tác dụng gì khi chương trình đã gỡ.'
    }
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
  Set-NewFile "$Node.moi" $Node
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
  $told = & $csc /nologo /target:winexe /optimize+ /codepage:65001 /win32manifest:app.manifest /out:DieuKhien.exe /r:System.Core.dll /r:Microsoft.CSharp.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll Pure.cs Native.cs Input.cs Capture.cs Sound.cs Wifi.cs Agent.cs Tools.cs
  if ($LASTEXITCODE -ne 0) { $told | Write-Host; throw 'Không dựng được chương trình. Chụp lại màn hình này để được hỗ trợ.' }
  $told = & $csc /nologo /target:exe /optimize+ /codepage:65001 /out:cau-noi.exe Pure.cs CauNoi.cs
  if ($LASTEXITCODE -ne 0) { $told | Write-Host; throw 'Không dựng được phần nối với VS Code. Chụp lại màn hình này để được hỗ trợ.' }
} finally { Pop-Location }
Stop-App
if (Test-Path $App) { Remove-Item $App -Recurse -Force }
Move-Item $new $App
# Để riêng ngoài thư mục app: VS Code có thể đang chạy file này trong lúc cập nhật.
New-Item (Split-Path $Bridge) -ItemType Directory -Force | Out-Null
Set-NewFile (Join-Path $App 'cau-noi.exe') $Bridge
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

Say '4. Mở khóa máy từ iPhone'
$code = Join-Path $App 'MoKhoa.cs'
$sum = (Get-FileHash $code -Algorithm SHA256).Hash
$old = Join-Path $Safe 'MoKhoa.cs'
$have = [bool](Get-Service DieuKhienMoKhoa -ErrorAction SilentlyContinue)
if ($have -and (Test-Path $old) -and (Get-FileHash $old -Algorithm SHA256).Hash -eq $sum) { Write-Host 'Đã bật từ trước.' }
else {
  Write-Host 'Để nhập mật khẩu trên iPhone và mở khóa máy này, cần cài thêm một dịch vụ nhỏ chạy bằng quyền hệ thống.'
  Write-Host 'Nó chỉ nhận yêu cầu từ tài khoản này, chỉ gõ vào màn hình khóa, và không lưu mật khẩu.'
  if ($have -or (Yes 'Bật mở khóa từ iPhone? Windows sẽ hỏi quyền quản trị, hãy bấm Có.')) {
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value # lấy ở đây, vì quyền quản trị có thể là của tài khoản khác
    # Mã được chép vào Program Files, kiểm lại ở đó rồi mới dựng, để không ai tráo được giữa chừng.
    $make = @"
$DropUnlock
New-Item '$Safe' -ItemType Directory -Force | Out-Null
try {
  Copy-Item '$($code.Replace("'", "''"))' '$Safe\MoKhoa.cs'
  if ((Get-FileHash '$Safe\MoKhoa.cs' -Algorithm SHA256).Hash -ne '$sum') { throw 'sai ma' }
  Set-Location '$Safe'
  & '$csc' /nologo /target:winexe /optimize+ /codepage:65001 /out:mo-khoa.exe /r:System.ServiceProcess.dll MoKhoa.cs | Out-Null
  if (`$LASTEXITCODE -ne 0) { throw 'khong dung duoc' }
  New-Service DieuKhienMoKhoa -DisplayName 'Dieu Khien Windows (mo khoa tu dien thoai)' -StartupType Automatic -BinaryPathName '"$Safe\mo-khoa.exe" $me' | Out-Null
  Start-Service DieuKhienMoKhoa
} catch {
  Set-Location `$env:TEMP
  $DropUnlock
  throw
}
"@
    if (Invoke-Admin $make) { Write-Host 'Đã bật.' } else { Write-Host 'Chưa bật được. Các phần khác vẫn dùng bình thường, chạy lại bộ cài để thử lại.' }
  } else { Write-Host 'Bỏ qua. Muốn bật thì chạy lại bộ cài.' }
}

Say '5. Mật khẩu để vào từ iPhone'
if (Test-Path (Join-Path $Base 'data\password.json')) { Write-Host 'Đang dùng mật khẩu đã đặt. Đổi bằng biểu tượng điện thoại cạnh đồng hồ, mục Đặt mật khẩu.' }
else {
  & $Node (Join-Path $App 'password.mjs')
  if ($LASTEXITCODE -ne 0) { Write-Host 'Chưa đặt. Đặt sau bằng biểu tượng điện thoại cạnh đồng hồ.' }
}
# Mở qua explorer để chương trình chạy bằng quyền thường, kể cả khi bộ cài đang chạy bằng quyền quản trị.
Start-Process explorer.exe "`"$Exe`""

Say '6. Tailscale, để iPhone nối được từ mọi nơi'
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

Say '7. Claude, để ra lệnh bằng lời'
$claude = (Test-Path "$HOME\.local\bin\claude.exe") -or (Test-Path "$env:APPDATA\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe")
if (-not $claude -and (Yes 'Máy chưa có Claude Code. Cài từ claude.ai? Bỏ qua thì vẫn xem và điều khiển được.')) {
  try { Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression } catch { Write-Host "Chưa cài được Claude: $_" }
}
if (Test-Path "$HOME\.local\bin\claude.exe") { Write-Host 'Nếu chưa đăng nhập, mở Terminal, gõ claude rồi làm theo hướng dẫn một lần.' }

Say 'Đã cài xong. Còn một việc trên iPhone:'
if ($ip) { Write-Host "Bật Tailscale, mở Safari, vào  http://${ip}:8442  và làm theo trang đó." }
else { Write-Host 'Bật Tailscale trên máy này và trên iPhone, rồi mở  http://<địa chỉ Tailscale của máy này>:8442  bằng Safari.' }

Say 'Không bắt buộc: dùng chung một chat Claude ở cả VS Code và iPhone'
Write-Host 'Trong VS Code, mở Settings, tìm  claude process wrapper , dán dòng này vào, rồi đóng và mở lại VS Code:'
Write-Host "  $Bridge"
Write-Host 'Trước khi gỡ chương trình này thì xóa dòng đó đi, nếu không Claude ở VS Code sẽ không mở được.'
