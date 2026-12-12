Set fso = CreateObject("Scripting.FileSystemObject")
Set WshShell = CreateObject("WScript.Shell")
serverDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = serverDir
WshShell.Run "node.exe """ & serverDir & "\server.js""", 0, False
