' Double-click to open PaperDesk. The local server runs hidden and stops by itself after 30 idle minutes.
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\PaperDesk_PWA.ps1""", 0, False
