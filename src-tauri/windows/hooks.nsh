; Windows installer additions (Tauri NSIS hooks).
;
; The Reference engine runs as several copies started by Intel's MPI
; launcher. The launcher, its proxies and the engine open listening sockets
; on every address (Intel's launcher can't be told otherwise), so Windows
; asks "allow on public / private / domain networks?" for each the first
; time. Their traffic only ever goes over 127.0.0.1, which the firewall
; doesn't filter, so we register them up front as blocked from outside:
; no questions, nothing reachable from the network, Reference unchanged.

!macro SIMFLATE_FIREWALL_RULE NAME PROGRAM
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Simflate Reference: ${NAME}"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall add rule name="Simflate Reference: ${NAME}" dir=in action=block profile=any enable=yes program="$INSTDIR\opencourant\${PROGRAM}"'
  Pop $0
!macroend

!macro SIMFLATE_FIREWALL_REMOVE NAME
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Simflate Reference: ${NAME}"'
  Pop $0
!macroend

; Claude for desktop keeps "blownsim.exe --mcp-stdio" running from the
; install folder (AI connection), and an open Simflate or Reference run
; holds files there too: Windows then refuses to overwrite them (Abort /
; Retry / Ignore). Close only programs started from this install folder,
; never a dev copy elsewhere (Guy, session 32).
;
; Even with nothing running, blownsim.exe can stay locked for a while after a
; program closes (antivirus scanning it, Windows releasing it slowly): the
; installer then stopped on "Error opening file for writing" every release
; (Guy, s80). A locked exe can still be RENAMED, so the old one is moved
; aside first and the new one always writes; the moved copy is deleted now,
; or at the next restart if still held. Old leftovers are cleared each time.
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec `powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -like '$INSTDIR\*' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }; for ($$i = 0; $$i -lt 20; $$i++) { if (-not (Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -like '$INSTDIR\*' })) { break }; Start-Sleep -Milliseconds 500 }; Start-Sleep -Milliseconds 800"`
  Pop $0
  Delete "$INSTDIR\blownsim-old*.exe"
  IfFileExists "$INSTDIR\blownsim.exe" 0 simflate_exe_clear
    Push $1
    System::Call 'kernel32::GetTickCount()i.r1'
    Rename "$INSTDIR\blownsim.exe" "$INSTDIR\blownsim-old-$1.exe"
    Delete /REBOOTOK "$INSTDIR\blownsim-old-$1.exe"
    Pop $1
  simflate_exe_clear:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro SIMFLATE_FIREWALL_RULE "launcher" "extlib\intelOneAPI_runtime\win64\mpiexec.exe"
  !insertmacro SIMFLATE_FIREWALL_RULE "proxy" "extlib\intelOneAPI_runtime\win64\hydra_pmi_proxy.exe"
  !insertmacro SIMFLATE_FIREWALL_RULE "bootstrap" "extlib\intelOneAPI_runtime\win64\hydra_bstrap_proxy.exe"
  !insertmacro SIMFLATE_FIREWALL_RULE "engine" "exec\Simflate Reference engine.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SIMFLATE_FIREWALL_REMOVE "launcher"
  !insertmacro SIMFLATE_FIREWALL_REMOVE "proxy"
  !insertmacro SIMFLATE_FIREWALL_REMOVE "bootstrap"
  !insertmacro SIMFLATE_FIREWALL_REMOVE "engine"
!macroend
