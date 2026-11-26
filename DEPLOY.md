# Deploy em VPS

Testado num ambiente limitado a 1 GB de RAM, sem swap: build, subida, HTTPS e redeploy.

## Pré-requisitos

- VPS com Docker e Docker Compose instalados.
- Um domínio apontando para o IP do VPS (necessário para o HTTPS).
- Portas 80 e 443 liberadas no firewall.

## 1. Swap (recomendado em 1 GB)

O build passou sem swap no teste, mas ele usa toda a memória disponível. O swap dá folga:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 2. Código e configuração

```bash
git clone https://github.com/eduardocordova1346/painel-sms.git && cd painel-sms
cp .env.production.example .env
chmod 600 .env
```

Preencha o `.env`. Para os segredos (`POSTGRES_PASSWORD`, `SESSION_SECRET`, `WEBHOOK_SECRET`):

```bash
openssl rand -hex 32
```

A senha do Postgres aparece duas vezes: em `POSTGRES_PASSWORD` e dentro da `DATABASE_URL`.

## 3. Senha do painel

O `.env` guarda só o hash da senha. Gere com:

```bash
docker compose -f docker-compose.prod.yml build api
docker compose -f docker-compose.prod.yml run --rm --no-deps api node dist/cli/hash-password.js
```

Digite a senha (mínimo de 12 caracteres; ela não aparece na tela) e cole a linha `PANEL_PASSWORD_HASH=...` no `.env`.

## 4. Subir

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

As migrations do banco são aplicadas sozinhas. Nesse momento o painel responde só em HTTP.

## 5. HTTPS

Com `DOMAIN` preenchido no `.env` e o domínio já apontando para o VPS:

```bash
docker compose -f docker-compose.prod.yml run --rm certbot certonly --webroot -w /var/www/certbot -d SEU_DOMINIO
docker compose -f docker-compose.prod.yml restart nginx
```

O Nginx detecta o certificado ao reiniciar, passa a servir HTTPS e redireciona o HTTP. Não use o painel antes disso: sem HTTPS a senha trafega sem criptografia.

Renovação automática (o certificado vale 90 dias), no `crontab -e` do servidor:

```
0 4 * * 1 cd /caminho/do/sms && docker compose -f docker-compose.prod.yml run --rm certbot renew -q && docker compose -f docker-compose.prod.yml restart nginx
```

## 6. Webhook de entrega

No painel da SMS Mais, cadastre a URL de callback:

```
https://SEU_DOMINIO/webhooks/smsmais/<WEBHOOK_SECRET>
```

## Atualizar a aplicação

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml restart nginx
```

## Operação

| Tarefa | Comando |
|---|---|
| Ver logs | `docker compose -f docker-compose.prod.yml logs -f api` |
| Ver memória | `docker stats --no-stream` |
| Backup do banco | `docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U sms sms > backup.sql` |
| Trocar a senha do painel | Gere um novo hash (passo 3), troque no `.env` e rode `up -d`. Todas as sessões caem. |
| Liberar um IP bloqueado por tentativas | Espere 15 minutos ou rode `restart api` |
| Limpar cache de build | `docker builder prune -f` |

## O que protege o painel

- Senha guardada só como hash (scrypt); a API não sobe em produção sem ela.
- Sessão em cookie `HttpOnly`, `SameSite=Strict` e `Secure`, válida por 7 dias.
- Login bloqueado por 15 minutos após 5 senhas erradas do mesmo IP, mais o limite de 10 tentativas por minuto no Nginx.
- Banco sem porta publicada; API sem root, com sistema de arquivos somente leitura.
- HTTPS com HSTS e cabeçalhos de segurança (CSP, anti-clickjacking).
