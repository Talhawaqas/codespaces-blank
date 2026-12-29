# Shared helpers for the Windows checks. They only run on GitHub's throwaway Windows machine.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
function Save-Screen($path) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save($path)
}
# Every named element of the windows that belong to a process.
function Get-Elements($processId) {
  $c = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ProcessIdProperty), $processId
  [System.Windows.Automation.AutomationElement]::RootElement.FindAll('Descendants', $c)
}
function Press-Button($processId, $name) {
  foreach ($e in Get-Elements $processId) {
    if ($e.Current.Name -eq $name -and $e.Current.ControlType.ProgrammaticName -eq 'ControlType.Button') {
      $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); return $true
    }
  }
  return $false
}
