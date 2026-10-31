' Double-click to launch the text manager app with NO console window.
' (Content kept ASCII-only: cscript/wscript reads .vbs as ANSI and chokes on UTF-8 Chinese.)
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")

appDir  = fso.GetParentFolderName(WScript.ScriptFullName)
' Jot.exe = electron.exe rebranded by scripts/brand-dev-exe.js (Task Manager shows the app icon/name
' instead of "Electron"). Fall back to the stock binary if branding never ran.
elecExe = appDir & "\node_modules\electron\dist\Jot.exe"
If Not fso.FileExists(elecExe) Then elecExe = appDir & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(elecExe) Then
    MsgBox "electron.exe not found. Run 'npm install' in the project folder first." & vbCrLf & elecExe, 48, "Launch failed"
    WScript.Quit 1
End If

sh.CurrentDirectory = appDir
' arg2 = 1 (SW_SHOWNORMAL), not 0: electron.exe has no console to hide, and passing 0
' (SW_HIDE) as the inherited startup show-state stops this app's BrowserWindow from
' ever showing itself (verified: process runs, renderer spawns, but no window appears).
' arg3 = False -> don't wait
' Forward our own arguments (e.g. --new-note from the desktop's right-click menu) to the app;
' without this the shortcut silently drops them and the app just opens.
extra = ""
For Each a In WScript.Arguments
    extra = extra & " """ & a & """"
Next
sh.Run """" & elecExe & """ """ & appDir & """" & extra, 1, False
