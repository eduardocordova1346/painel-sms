# Rotas do painel e da API, comuns aos modos HTTP e HTTPS.
server_tokens off;
client_max_body_size 64k;
limit_req_status 429;

root /usr/share/nginx/html;
index index.html;
include /etc/nginx/sms/headers.inc;

# Renovação do certificado (tem prioridade sobre o bloqueio de arquivos ocultos).
location ^~ /.well-known/acme-challenge/ {
    root /var/www/certbot;
}

location ~ /\. {
    return 404;
}

location / {
    try_files $uri $uri/ =404;
    include /etc/nginx/sms/headers.inc;
    add_header Cache-Control "no-cache" always;
}

# Login: no máximo 10 tentativas por minuto por IP, além do bloqueio feito pela própria API.
location = /api/auth/login {
    limit_req zone=sms_login burst=5 nodelay;
    proxy_pass http://api:3000/auth/login;
    include /etc/nginx/sms-proxy.inc;
}

location /api/ {
    limit_req zone=sms_api burst=40 nodelay;
    proxy_pass http://api:3000/;
    include /etc/nginx/sms-proxy.inc;
}

# Chamado pela SMS Mais (status de entrega); autenticado pelo segredo na URL.
location /webhooks/ {
    limit_req zone=sms_api burst=40 nodelay;
    proxy_pass http://api:3000;
    include /etc/nginx/sms-proxy.inc;
}

location = /health {
    proxy_pass http://api:3000;
    include /etc/nginx/sms-proxy.inc;
}
