# Runs as SYSTEM on the desktop: photographs the Windows permission box, writes down its words, presses a button.
param([string]$Answer, [string]$Out)
. "$PSScriptRoot\common.ps1"
Start-Transcript "$Out\answer-$Answer.txt" | Out-Null
$p = $null
for ($i = 0; $i -lt 40 -and -not $p; $i++) { Start-Sleep -Milliseconds 500; $p = Get-Process consent -ErrorAction SilentlyContinue | Select-Object -First 1 }
if (-not $p) { 'NO PERMISSION BOX'; Save-Screen "$Out\box-$Answer.png"; Stop-Transcript; exit 1 }
Start-Sleep 3
Save-Screen "$Out\box-$Answer.png"
'PERMISSION BOX WORDS:'
Get-Elements $p.Id | ForEach-Object { if ($_.Current.Name) { "  [$($_.Current.ControlType.ProgrammaticName)] $($_.Current.Name)" } }
$ok = Press-Button $p.Id $Answer
"pressed '$Answer' through the button: $ok"
if (-not $ok) { [System.Windows.Forms.SendKeys]::SendWait($(if ($Answer -eq 'Yes') { '%y' } else { '{ESC}' })); 'used the keyboard instead' }
Start-Sleep 2
"box still open: $([bool](Get-Process -Id $p.Id -ErrorAction SilentlyContinue))"
Stop-Transcript
