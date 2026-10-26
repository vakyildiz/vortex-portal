#!/bin/bash
# Vortex Portal'ı bu Mac'e kurar:
#  - Node.js var mı diye bakar
#  - Açılışta kendiliğinden çalışması için LaunchAgent yazar
#  - Portalı tarayıcıda açar
# Veritabanı bu klasörde, yerel diskte durur. Bulut klasöründen çalıştırmayın.
set -u
cd "$(dirname "$0")/.."
UYGULAMA="$PWD"
PORT="${VORTEX_PORT:-7311}"

echo
echo "  Vortex Portal kurulumu"
echo "  ------------------------------------------------"
echo "  Klasör: $UYGULAMA"
echo

if ! command -v node >/dev/null 2>&1; then
  echo "  [!] Node.js bulunamadı."
  echo "      https://nodejs.org adresinden LTS sürümünü kurun, sonra bu dosyayı tekrar çalıştırın."
  echo
  read -r -p "  Kapatmak için Enter'a basın." _
  exit 1
fi

ANA=$(node -p "process.versions.node.split('.')[0]")
if [ "$ANA" -lt 22 ]; then
  echo "  [!] Node.js sürümü eski ($(node -v)). 22 ya da üstü gerekiyor."
  echo
  read -r -p "  Kapatmak için Enter'a basın." _
  exit 1
fi
echo "  Node.js: $(node -v)"

# Port doluysa kurmayiz: baska bir portal ya da program orada calisiyordur
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo
  echo "  [!] $PORT portu zaten kullanımda. Orada başka bir program çalışıyor."
  echo "      Başka bir port için:  VORTEX_PORT=7312 \"$0\""
  echo
  read -r -p "  Kapatmak için Enter'a basın." _
  exit 1
fi

NODE_YOLU="$(command -v node)"
PLIST="$HOME/Library/LaunchAgents/com.vortex.portal.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLISTSON
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.vortex.portal</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_YOLU</string>
    <string>$UYGULAMA/server.mjs</string>
    <string>--ag</string>
    <string>--port</string>
    <string>$PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$UYGULAMA</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$UYGULAMA/data/portal.log</string>
  <key>StandardErrorPath</key><string>$UYGULAMA/data/portal.log</string>
</dict>
</plist>
PLISTSON

launchctl unload "$PLIST" 2>/dev/null
launchctl load "$PLIST" 2>/dev/null

echo
echo "  Kuruldu. Bilgisayar her açıldığında portal kendiliğinden çalışır."
echo "  ------------------------------------------------"
echo "  Portal:     http://127.0.0.1:$PORT"
echo "  Ofis ağı:   http://$(hostname):$PORT   ← personele bu adresi verin"
ipconfig getifaddr en0 2>/dev/null | sed 's/^/              http:\/\//;s/$/:'"$PORT"'   (ad çalışmazsa)/'
echo
echo "  Durdurmak için:  launchctl unload $PLIST"
echo

sleep 3
open "http://127.0.0.1:$PORT"
