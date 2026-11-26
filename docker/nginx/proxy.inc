proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
# Sobrescreve (não anexa): o limite de tentativas de login usa este IP e o cliente não pode forjá-lo.
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
# Gerar texto com IA pode levar várias tentativas na OpenAI.
proxy_read_timeout 120s;
