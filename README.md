# Painel SMS

Aplicação pessoal para enviar SMS com uma mensagem, o link de uma música ou os dois. O envio é feito pela API paga da [SMS Mais](https://smsmais.com/doc/); os textos podem ser escritos à mão ou gerados por agentes de IA (OpenAI).

## O que ela faz

- **Envio de SMS**: mensagem, link de música ou ambos, para um contato cadastrado ou um número avulso. Valida o limite de 160 caracteres antes de enviar.
- **Cadastros**: destinatários e músicas. Links do YouTube são encurtados automaticamente para `youtu.be`.
- **Histórico**: cada envio com o status na SMS Mais e o status de entrega da operadora.
- **Agentes de IA**: personas que escrevem o texto do SMS ocupando o máximo de caracteres disponível. Sabem a hora do envio (bom dia, boa tarde, boa noite) e não repetem o que já escreveram.
- **Agendamentos**: envio de mensagens prontas em uma data e hora, ou em dias da semana fixos, sempre no horário de Brasília.
- **Login**: senha única, guardada só como hash, com bloqueio após tentativas erradas. Opcional em desenvolvimento, obrigatória em produção.

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Linguagem | TypeScript sobre Node.js 24 |
| HTTP | Fastify 5 (sem framework de aplicação) |
| Banco de dados | PostgreSQL 17 |
| Acesso ao banco | Prisma 6 (ORM e migrations) |
| Validação | Zod 4 |
| Painel | HTML, CSS e JavaScript puros, sem etapa de build |
| Servidor web | Nginx (serve o painel e faz proxy para a API) |
| Ambiente | Docker e Docker Compose |
| Testes | `node:test`, o executor nativo do Node |
| SMS | API da SMS Mais |
| IA | API da OpenAI (geração de texto e embeddings) |

Não há Redis nem fila: os agendamentos ficam no Postgres e um relógio interno da API os verifica a cada 30 segundos.

## Como iniciar

Pré-requisitos: Git, Docker e Docker Compose.

Clone o repositório e entre na pasta:

```bash
git clone git@github.com:eduardocordova1346/painel-sms.git
cd painel-sms
```

Sem chave SSH no GitHub, use `https://github.com/eduardocordova1346/painel-sms.git`.

Crie o arquivo de configuração:

```bash
cp .env.example .env
```

Preencha no `.env`:

| Variável | Para quê |
|---|---|
| `WEBHOOK_SECRET` | Segredo da URL do webhook de entrega. Gere com `openssl rand -hex 24`. |
| `SMSMAIS_TOKEN` | Token da SMS Mais. Em desenvolvimento, use o de homologação (`sbx_...`), que não cobra. |
| `OPENAI_API_KEY` | Chave da OpenAI, necessária só para os agentes. |

As demais variáveis já vêm com valores que funcionam em desenvolvimento.

Suba o ambiente:

```bash
docker compose up -d
```

O painel fica em **http://localhost:8088**. As migrations do banco são aplicadas sozinhas na subida.

O código em `src/` e os arquivos de `web/` são recarregados ao salvar. Mudanças no `.env` exigem recriar a API:

```bash
docker compose up -d --force-recreate api
```

### Portas locais

| Serviço | Endereço |
|---|---|
| Painel e API | `127.0.0.1:8088` (a API fica sob `/api`) |
| PostgreSQL | `127.0.0.1:5433` |

## Comandos úteis

| Tarefa | Comando |
|---|---|
| Ver logs da API | `docker compose logs -f api` |
| Rodar os testes | `npm test` |
| Checar tipos | `npm run typecheck` |
| Criar migration após editar `prisma/schema.prisma` | `docker compose exec api npx prisma migrate dev --name nome_da_mudanca` |
| Gerar o hash da senha do painel | `npm run hash-password` |
| Parar tudo | `docker compose down` |

`npm test` e `npm run typecheck` rodam na máquina, fora do Docker, e precisam de `npm install` uma vez.

## Estrutura

```
src/
  domain/          Regras de negócio puras: mensagem, telefone, agente, agendamento, relógio
  application/     Casos de uso: enviar SMS, gerar texto, agendar, registrar entrega
  contracts/       Interfaces que a aplicação exige: provedor de SMS, IA, repositórios
  infrastructure/  Implementações: SMS Mais, OpenAI, Prisma, hash de senha
  http/            Servidor Fastify, rotas e autenticação
  cli/             Utilitário para gerar o hash da senha
  main.ts          Único lugar que conhece as classes concretas e as liga
web/               Painel (index.html, app.js, style.css)
prisma/            Schema do banco e migrations
docker/            Dockerfile da API e configurações do Nginx
tests/             Testes automatizados
```

A regra de dependência é de fora para dentro: `domain` não importa nada das outras camadas, e `application` depende só de `domain` e `contracts`. Trocar o provedor de SMS ou de IA é criar uma classe nova em `infrastructure/` que implemente o contrato e mudar a linha correspondente em `main.ts`.

## Banco de dados

| Tabela | Conteúdo |
|---|---|
| `recipients` | Destinatários |
| `songs` | Músicas |
| `messages` | Cada SMS enviado, com status e número usado |
| `delivery_events` | Atualizações de entrega recebidas da SMS Mais |
| `agents` | Personas de IA |
| `generations` | Textos que cada agente gerou, com o vetor usado para detectar repetição |
| `schedules` | Agendamentos |
| `schedule_runs` | Resultado de cada execução de agendamento |

O schema fica em `prisma/schema.prisma`. É o único arquivo editado à mão; as migrations são geradas a partir dele.

## Regras que valem a pena conhecer

- **160 caracteres**: limite da SMS Mais para texto e link somados. Acima disso o envio é barrado antes de sair.
- **Celular**: precisa ter DDD e 9 dígitos. Celular antigo de 8 dígitos ganha o nono automaticamente; telefone fixo é recusado.
- **Idempotência**: o id da mensagem é enviado à SMS Mais como `ext_id`, então reenviar uma mensagem não a duplica.
- **Fuso horário**: todo horário de negócio é calculado em `America/Sao_Paulo`, independentemente do relógio do servidor.
- **IA não envia sozinha**: o agente só escreve o texto; o envio e o agendamento são sempre de mensagens que alguém aprovou.
- **Repetição**: cada texto gerado é comparado por semelhança de significado com todo o histórico do agente; se for parecido demais, é recusado e reescrito.
- **Agendamento atrasado**: se o servidor estiver fora do ar e voltar mais de uma hora depois do horário marcado, o envio é pulado e registrado.

## API

Todas as rotas ficam sob `/api` no Nginx e exigem sessão quando o painel tem senha, exceto `/health`, `/auth/*` e o webhook.

| Grupo | Rotas |
|---|---|
| Mensagens | `POST /messages`, `GET /messages`, `GET /messages/:id`, `POST /messages/:id/sync`, `POST /messages/:id/retry`, `GET /balance` |
| Cadastros | `GET POST /recipients`, `PUT DELETE /recipients/:id`, `GET POST /songs`, `DELETE /songs/:id` |
| Agentes | `GET POST /agents`, `PUT DELETE /agents/:id`, `POST /agents/:id/generate`, `GET /agents/:id/generations`, `GET /generations/unsent`, `DELETE /generations/:id` |
| Agendamentos | `GET POST /schedules`, `PUT DELETE /schedules/:id`, `POST /schedules/:id/active`, `GET /schedules/:id/runs` |
| Autenticação | `GET /auth/session`, `POST /auth/login`, `POST /auth/logout` |
| Webhook | `POST /webhooks/smsmais/<WEBHOOK_SECRET>` (fora de `/api`) |

## Produção

O passo a passo de deploy em VPS está em [DEPLOY.md](DEPLOY.md): swap, `.env` do servidor, senha do painel, HTTPS e operação. A configuração de produção fica em `docker-compose.prod.yml` e foi dimensionada para um servidor de 1 GB de RAM.
