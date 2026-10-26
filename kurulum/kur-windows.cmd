@echo off
chcp 65001 >nul
setlocal
title Vortex Portal - Kurulum

rem Vortex Portal'i bu Windows bilgisayara kurar:
rem  - Node.js var mi diye bakar
rem  - Baslangicta kendiliginden acilmasi icin kisayol koyar
rem  - Masaustune "Vortex Portal" kisayolu koyar
rem Veritabani bu klasorde, yerel diskte durur. Bulut klasorunden calistirmayin.

cd /d "%~dp0.."
set "UYGULAMA=%CD%"

echo.
echo   Vortex Portal kurulumu
echo   ------------------------------------------------
echo   Klasor: %UYGULAMA%
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [!] Node.js bulunamadi.
  echo       https://nodejs.org adresinden "LTS" surumunu kurun,
  echo       sonra bu dosyayi tekrar calistirin.
  echo.
  pause
  exit /b 1
)

set "ANA="
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "ANA=%%v"
if not defined ANA (
  echo   [!] Node.js surumu okunamadi. Komut satirinda "node -v" calisiyor mu bakin.
  echo.
  pause
  exit /b 1
)
if %ANA% LSS 22 (
  echo   [!] Node.js surumu eski. 22 ya da ustu gerekiyor.
  node -v
  echo       https://nodejs.org adresinden guncelleyin.
  echo.
  pause
  exit /b 1
)
echo   Node.js: 
node -v

rem Port doluysa kurmayiz: baska bir program orada calisiyor olabilir
netstat -ano | findstr "LISTENING" | findstr ":7311 " >nul
if not errorlevel 1 (
  echo.
  echo   [!] 7311 portu zaten kullanimda. Orada baska bir program calisiyor.
  echo       Once onu kapatin, sonra bu dosyayi tekrar calistirin.
  echo.
  pause
  exit /b 1
)

rem Baslatici: cift tiklanabilir ve zamanlayicidan cagrilabilir
> "%UYGULAMA%\kurulum\vortex-baslat.cmd" (
  echo @echo off
  echo chcp 65001 ^>nul
  echo title Vortex Portal
  echo cd /d "%UYGULAMA%"
  echo node server.mjs --ag
)

rem Oturum acilinca kendiliginden calissin
set "BASLANGIC=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
> "%BASLANGIC%\Vortex Portal.cmd" (
  echo @echo off
  echo cd /d "%UYGULAMA%"
  echo start "" /min cmd /c "node server.mjs --ag"
)

rem Masaustu kisayolu: internet kisayosu (.url). VBS ve cscript kurumsal
rem bilgisayarlarda engelli olabiliyor, bu yontem her zaman calisir.
> "%USERPROFILE%\Desktop\Vortex Portal.url" (
  echo [InternetShortcut]
  echo URL=http://127.0.0.1:7311
)

if not exist "%USERPROFILE%\Desktop\Vortex Portal.url" (
  echo   [bilgi] Masaustu kisayolu olusturulamadi ^(OneDrive yonlendirmesi olabilir^).
  echo           Portali tarayiciya http://127.0.0.1:7311 yazarak acabilirsiniz.
)

echo.
echo   Kuruldu.
echo   ------------------------------------------------
echo   Portal su adresten acilir:  http://127.0.0.1:7311
echo   Ayni agdaki diger bilgisayarlar icin bu makinenin adi ya da IP'si:
ipconfig | findstr /i "IPv4"
echo.
echo   Simdi baslatiliyor. Bu pencereyi kapatmayin; portal kapanir.
echo.
start "" http://127.0.0.1:7311
call "%UYGULAMA%\kurulum\vortex-baslat.cmd"
