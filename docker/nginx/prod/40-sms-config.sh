#!/bin/sh
# Escolhe a configuração do Nginx ao subir: HTTPS se já existe certificado
# para o domínio, senão HTTP (necessário para emitir o primeiro certificado).
set -eu

DOMAIN="${DOMAIN:-}"
if [ -n "$DOMAIN" ] && [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  MODE=https
else
  MODE=http
fi

sed "s/__DOMAIN__/${DOMAIN:-_}/g" "/etc/nginx/sms/$MODE.conf" > /etc/nginx/conf.d/default.conf
echo "sms: nginx em modo $MODE (dominio: ${DOMAIN:-nenhum})"
if [ "$MODE" = http ]; then
  echo "sms: AVISO - sem HTTPS a senha do painel trafega sem criptografia. Emita o certificado antes de usar."
fi
