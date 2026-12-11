param(
  [string]$Jdk = $env:JAVA_HOME,
  [Parameter(Mandatory=$true)][string]$BuildTools,
  [Parameter(Mandatory=$true)][string]$AndroidJar
)
$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = $Jdk
function Run($exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE) { throw "Falha em $exe ($LASTEXITCODE)" }
}
$stage = Join-Path $env:TEMP ("mdi-apk-" + [guid]::NewGuid())
$output = Join-Path $PSScriptRoot '..\..\outputs'
$keyDir = Join-Path $env:LOCALAPPDATA 'MundoDaImpressoraAssinatura'
New-Item -ItemType Directory -Force $stage,"$stage\classes","$stage\dex",$output,$keyDir | Out-Null
$key = Join-Path $keyDir 'release.p12'
$passfile = Join-Path $keyDir 'senha.dpapi'
if (!(Test-Path $key)) {
  if (Test-Path $passfile) { throw 'Recupere a chave de assinatura antes de continuar.' }
  $env:MDI_SIGN_PASS = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  ConvertTo-SecureString $env:MDI_SIGN_PASS -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $passfile
  Run "$Jdk\bin\keytool.exe" @('-genkeypair','-alias','mundodaimpressora','-keyalg','RSA','-keysize','3072','-validity','10000','-storetype','PKCS12','-keystore',$key,'-storepass:env','MDI_SIGN_PASS','-dname','CN=Mundo da Impressora')
} else {
  $secret = Get-Content $passfile | ConvertTo-SecureString
  $env:MDI_SIGN_PASS = ([Net.NetworkCredential]::new('', $secret)).Password
}
try {
  Run "$Jdk\bin\javac.exe" @('-encoding','UTF-8','-source','8','-target','8','-bootclasspath',"$AndroidJar;$BuildTools\core-lambda-stubs.jar",'-d',"$stage\classes","$PSScriptRoot\ServidorActivity.java")
  Run "$Jdk\bin\jar.exe" @('cf',"$stage\classes.jar",'-C',"$stage\classes",'.')
  Run "$BuildTools\d8.bat" @('--lib',$AndroidJar,'--min-api','23','--output',"$stage\dex","$stage\classes.jar")
  Run "$BuildTools\aapt2.exe" @('link','-I',$AndroidJar,'--manifest',"$PSScriptRoot\AndroidManifest.xml",'-o',"$stage\base.apk")
  Push-Location "$stage\dex"
  try { Run "$BuildTools\aapt.exe" @('add',"$stage\base.apk",'classes.dex') } finally { Pop-Location }
  Run "$BuildTools\zipalign.exe" @('-f','4',"$stage\base.apk","$stage\aligned.apk")
  $apk = Join-Path $output 'Mundo-da-Impressora.apk'
  Run "$BuildTools\apksigner.bat" @('sign','--ks',$key,'--ks-pass','env:MDI_SIGN_PASS','--out',$apk,"$stage\aligned.apk")
  Run "$BuildTools\apksigner.bat" @('verify','--verbose',$apk)
} finally { Remove-Item Env:MDI_SIGN_PASS -ErrorAction SilentlyContinue }
