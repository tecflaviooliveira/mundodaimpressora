$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$stage = Join-Path $env:TEMP ("mdi-win-" + [guid]::NewGuid())
$bundle = "$stage\app"
$output = "$root\outputs"
New-Item -ItemType Directory -Force $bundle,$output | Out-Null
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
Copy-Item "$root\server.mjs","$root\drive.mjs","$root\model.mjs","$root\integrations.mjs","$root\package.json","$root\package-lock.json" $bundle
Copy-Item "$root\public" $bundle -Recurse
Copy-Item (Get-Command node.exe).Source "$bundle\node.exe"
Push-Location $bundle
try {
  npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE) { throw 'Falha ao empacotar dependências.' }
} finally { Pop-Location }
& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 "/out:$bundle\MundoDaImpressora.exe" "$PSScriptRoot\Painel.cs"
if ($LASTEXITCODE) { throw 'Falha ao compilar painel.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($bundle,"$stage\app.zip")
& $compiler /nologo /target:winexe /platform:x64 /codepage:65001 /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/resource:$stage\app.zip,aplicativo.zip" "/out:$output\Mundo-da-Impressora-Setup.exe" "$PSScriptRoot\Instalar.cs"
if ($LASTEXITCODE) { throw 'Falha ao compilar instalador.' }
