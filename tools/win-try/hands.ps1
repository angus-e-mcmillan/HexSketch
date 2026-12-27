# Hands and eyes for try.mjs: real keystrokes to the window in front, the system's own dialogs, pictures of the screen.
# It reads one JSON command a line, {"do": ..., ...}, and answers each with one line of JSON.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Win {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int t, bool r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  public static string Front() { var s = new StringBuilder(400); GetWindowText(GetForegroundWindow(), s, 400); return s.ToString(); }
}
'@
[Win]::SetProcessDPIAware() | Out-Null
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
function App { Get-Process hexsketch-desktop -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }
$A = [System.Windows.Automation.AutomationElement]
function Buttons {
  $front = $A::FromHandle([Win]::GetForegroundWindow())
  $is = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
  $front.FindAll([System.Windows.Automation.TreeScope]::Descendants, $is)
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $c = $line | ConvertFrom-Json; $r = @{ ok = $true }
  try {
    switch ($c.do) {
      'front' {
        $p = App; if ($p) {
          # Windows lets only the program in use hand over the foreground; a tap of Alt counts as use.
          if ([Win]::GetForegroundWindow() -ne $p.MainWindowHandle) { [Win]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero); [Win]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }
          Start-Sleep -Milliseconds 200
        }
        $r.title = [Win]::Front()
      }
      'title' { $r.title = [Win]::Front() }
      'place' { $p = App; [Win]::MoveWindow($p.MainWindowHandle, $c.x, $c.y, $c.w, $c.h, $true) | Out-Null }
      'minimise' { $p = App; [Win]::ShowWindow($p.MainWindowHandle, 6) | Out-Null }
      'keys' { [System.Windows.Forms.SendKeys]::SendWait($c.keys) }
      'press' { $b = Buttons | Where-Object { ($_.Current.Name -replace '&', '') -eq $c.name } | Select-Object -First 1
        if ($b) { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } else { $r.ok = $false; $r.why = 'no such button' } }
      'pick' { # "Pick an app": Windows asks the first time a kind of file it already knew is opened after an installation.
        $p = Get-Process OpenWith -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
        if (-not $p) { $r.ok = $false; $r.why = 'nobody asked' } else {
          [Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero); [Win]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep -Milliseconds 600
          $all = $A::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $p.Id))).FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
          $r.names = @($all | ForEach-Object { "$($_.Current.ControlType.ProgrammaticName -replace 'ControlType.', ''): $($_.Current.Name)" } | Where-Object { $_ -notmatch ': $' })
          if ($c.press) {
            $it = $all | Where-Object { $_.Current.Name -like $c.press } | Where-Object { $_.Current.ControlType.ProgrammaticName -match 'ListItem|Button' } | Select-Object -First 1
            if (-not $it) { $r.ok = $false; $r.why = 'no such choice' } else {
              $w = $null
              if ($it.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$w)) { $w.Select() }
              elseif ($it.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$w)) { $w.Invoke() } else { $r.ok = $false; $r.why = 'cannot be pressed' }
            } } } }
      'menu' { $r.open = [Win]::FindWindow('#32768', $null) -ne [IntPtr]::Zero }
      'windows' { $r.windows = @(Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.ProcessName): $($_.MainWindowTitle)" }) }
      'buttons' { $r.buttons = @(Buttons | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) }
      'clipboard' { $r.formats = @([System.Windows.Forms.Clipboard]::GetDataObject().GetFormats()) }
      'shot' {
        $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $i = New-Object Drawing.Bitmap $b.Width, $b.Height
        $g = [Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
        $i.Save($c.to, [Drawing.Imaging.ImageFormat]::Jpeg); $g.Dispose(); $i.Dispose()
      }
    }
  } catch { $r.ok = $false; $r.why = "$_" }
  [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress)); [Console]::Out.Flush()
}
