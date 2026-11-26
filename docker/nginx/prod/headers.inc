# Cabeçalhos de segurança. Incluído em cada bloco que usa add_header,
# porque um add_header num location descarta os herdados do server.
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "no-referrer" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header Content-Security-Policy "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" always;
# Vazio em HTTP (o Nginx omite cabeçalho vazio); preenchido no servidor HTTPS.
add_header Strict-Transport-Security $hsts always;
