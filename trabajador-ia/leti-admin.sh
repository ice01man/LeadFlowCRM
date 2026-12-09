#!/bin/bash
# leti-admin: lo único que Leti puede hacer como administrador en la PC.
# Se instala como root en /usr/local/sbin/leti-admin y se habilita en sudo solo para este archivo.
# No recibe comandos libres: solo los subcomandos de abajo.
set -u
set -o pipefail   # si apt falla, el error no queda tapado por el filtro de salida
export DEBIAN_FRONTEND=noninteractive
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
COMPOSE=/opt/leadflow-trabajador/docker-compose.yml

libre() { df -B1 --output=avail / | tail -1; }

case "${1:-}" in
  limpiar)
    antes=$(libre)
    apt-get -y autoremove --purge >/dev/null 2>&1
    apt-get clean
    journalctl --vacuum-time=14d >/dev/null 2>&1
    command -v docker >/dev/null && docker image prune -f >/dev/null 2>&1
    find /tmp -xdev -type f -atime +7 -delete 2>/dev/null
    despues=$(libre)
    echo "Liberado: $(( (despues - antes) / 1048576 )) MB"
    ;;
  seguridad)
    if command -v unattended-upgrade >/dev/null; then
      apt-get update -q 2>&1 && unattended-upgrade -v 2>&1
    else
      echo "Falta unattended-upgrades (sudo apt install unattended-upgrades)"; exit 1
    fi
    ;;
  actualizar)
    # Primero termina lo que haya quedado a medias (un corte, dependencias rotas) y después actualiza.
    dpkg --configure -a 2>&1
    apt-get update -q 2>&1 && apt-get -y -o Dpkg::Options::=--force-confold -f install 2>&1 \
      && apt-get -y -o Dpkg::Options::=--force-confold upgrade 2>&1
    ;;
  smart)
    command -v smartctl >/dev/null || { echo "Falta smartmontools (sudo apt install smartmontools)"; exit 1; }
    for d in /dev/nvme?n1 /dev/sd?; do
      [ -e "$d" ] || continue
      echo "== $d"
      smartctl -H -A "$d" 2>/dev/null | grep -Ei "overall-health|SMART Health Status|Percentage Used|Power_On_Hours|Power On Hours|Reallocated_Sector|Current_Pending|Media and Data Integrity|Temperature:|Available Spare:|Data Units Written"
    done
    ;;
  instalar)
    # Solo programas de la lista que vos armás: /etc/leti-admin/paquetes-permitidos (uno por línea).
    paq="${2:-}"
    LISTA=/etc/leti-admin/paquetes-permitidos
    [[ "$paq" =~ ^[a-z0-9][a-z0-9+.-]{1,60}$ ]] || { echo "Nombre inválido"; exit 2; }
    grep -qxF "$paq" "$LISTA" 2>/dev/null || { echo "$paq no está en $LISTA"; exit 3; }
    apt-get update -qq && apt-get install -y --no-install-recommends "$paq" 2>&1 | tail -15
    ;;
  vaciar-swap)
    # Devuelve a la RAM lo que quedó en el swap. Solo si hay RAM libre de sobra (si no, no lo toca).
    disp=$(awk '/MemAvailable/ {print $2}' /proc/meminfo)
    swt=$(awk '/SwapTotal/ {print $2}' /proc/meminfo); swf=$(awk '/SwapFree/ {print $2}' /proc/meminfo)
    uso=$(( swt - swf ))
    if [ "$uso" -lt 262144 ]; then echo "Swap casi vacío ($(( uso / 1024 )) MB)"; exit 0; fi
    if [ "$disp" -lt $(( uso + 1572864 )) ]; then echo "No hay RAM libre suficiente para vaciar el swap (libre $(( disp / 1024 )) MB, swap $(( uso / 1024 )) MB)"; exit 3; fi
    swapoff -a && swapon -a && echo "Swap vaciado: $(( uso / 1024 )) MB volvieron a la memoria"
    ;;
  reiniciar-ollama)
    docker compose -f "$COMPOSE" restart ollama 2>&1 | tail -5
    ;;
  reiniciar-samba)
    systemctl restart smbd && echo "Samba reiniciado"
    ;;
  reiniciar-trabajador)
    # Se programa unos segundos después, para que el trabajador llegue a avisar que lo hizo.
    systemd-run --on-active=5 --unit="leti-reinicio-$(date +%s)" /bin/systemctl restart leadflow-trabajador >/dev/null 2>&1
    echo "Programado"
    ;;
  reiniciar-pc)
    systemd-run --on-active=60 --unit="leti-reinicio-pc-$(date +%s)" /bin/systemctl reboot >/dev/null 2>&1
    echo "Programado"
    ;;
  *)
    echo "Uso: leti-admin limpiar|seguridad|actualizar|smart|instalar PAQUETE|vaciar-swap|reiniciar-ollama|reiniciar-samba|reiniciar-trabajador|reiniciar-pc" >&2
    exit 2
    ;;
esac
