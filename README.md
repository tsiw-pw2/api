# Mariva API

API REST da **Mariva**, a plataforma que junta voluntários e organizadores em limpezas de praias. Serve a [app móvel](https://github.com/tsiw-pw2/mobile) e o [site](https://github.com/tsiw-pw2/web), que partilham as contas e os dados.

Feita com Node.js, Express 5 e Sequelize 6, com MySQL ou Postgres (Supabase). Ponto de entrada: [`app.js`](app.js).

No código e nas rotas, uma limpeza chama-se `campaign` (campanha).

---

## Padrão académico (PW II)

| Área | Implementação |
| ---- | ------------- |
| Recursos | `/campaigns`, `/beaches`, `/users`, `/sessions`, … |
| Verbos | GET, POST, **PATCH** (parcial), DELETE |
| Erros | `{ success: false, message, errors, links? }` — 401 inclui `links.login`, 404 `links.index` |
| Listagens | `{ data, page?, pageSize?, total?, links }` com `next`/`prev`; `links.create` só se o actor pode criar |
| Recurso | JSON + `links` — `update`/`delete` **apenas** quando a acção é permitida (hypermedia estrito) |
| Índice | `GET /` — público: `sessions`, `users` (POST); autenticado: relações filtradas por papel (`roleHasCapability`) |
| Perfil | `GET|PATCH /users/me` (atalho); resposta com `links.self` → `/users/{id}` e `links.me` → `/users/me`; `PATCH /users/me/password`; `PATCH /users/me/avatar` (multipart) |
| Sessões | `POST /sessions`, `GET/PATCH|DELETE /sessions/current` (refresh em cookie `httpOnly`) |

Utils principais: `error.utils.js`, `response.utils.js`, `hypermedia.permissions.js`, `domain.utils.js`, `auth.js`.

**Vistas admin de utilizador:** `GET /users/:id/registrations` e `GET /users/:id/organized-campaigns` são coleções de leitura (`omitCreate` — sem `links.create` enganador). Cada item expõe a URI canónica em `/campaigns/...` (inscrição ou campanha). `GET /users/:id` inclui `links.registrations` e `links.organizedCampaigns`.

---

## Como correr

### 1. Pré-requisitos

- Node.js 22.9 ou mais recente
- pnpm (`npm install -g pnpm`)
- MySQL 8.x (ou MariaDB compatível com `utf8mb4`), ou um projeto no Supabase
- Uma base de dados vazia só para o projeto

### 2. Instalar e configurar

```bash
git clone https://github.com/tsiw-pw2/api.git
cd api
pnpm install
cp .env.example .env
```

Cria a base de dados:

```bash
mysql -u root -p -e "CREATE DATABASE limpeza_praias_mobile CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
```

Não uses o nome `limpeza_praias`: o `db:seed-test-data` e o `db:migrate` recusam-no, para proteger a base original.

Preenche o `.env`:

| Variável | Notas |
| -------- | ----- |
| `JWT_SECRET` | Obrigatória. Texto aleatório com 32 caracteres ou mais |
| `REFRESH_TOKEN_SECRET` | Outro texto aleatório, com 32 caracteres ou mais |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` | Ligação à base de dados |
| `DB_NAME` | `limpeza_praias_mobile` |
| `HOST` | `0.0.0.0` para usar a app no telemóvel. Não vem no `.env.example`: acrescenta a linha. Sem ela, só o próprio computador chega à API |
| `DB_DIALECT` | `mysql` (por defeito) ou `postgres` |
| `DB_SSL` | `1` para o Supabase |
| `JWT_EXPIRES_IN` | Duração do token de acesso: `1d` no `.env.example`, 15 minutos se a apagares |
| `CLIENT_URL` | Endereço do site, `http://localhost:5173` em desenvolvimento |
| `CLOUDINARY_*` | Opcional. Sem elas, as fotografias de perfil ficam na pasta `uploads/` |
| `EMAIL_ENABLED`, `SMTP_*` | Opcional. Sem email, o código para recuperar a palavra-passe aparece no terminal da API |
| `SEED_DEFAULT_PASSWORD` | Palavra-passe das contas de demonstração (`Demo2026!`, se não a mudares) |

Para gerar cada texto aleatório:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

#### Usar o Supabase

1. No Supabase, cria um projeto na região da Europa e guarda a palavra-passe da base de dados.
2. No botão **Connect**, escolhe **Session pooler**. Funciona em redes só com IPv4, ao contrário da ligação direta.
3. Copia os valores para o `.env`:

| Variável | Valor |
| -------- | ----- |
| `DB_DIALECT` | `postgres` |
| `DB_HOST` | O endereço que acaba em `pooler.supabase.com` |
| `DB_PORT` | `5432` |
| `DB_USER` | `postgres.` seguido da referência do projeto |
| `DB_PASSWORD` | A palavra-passe da base de dados |
| `DB_NAME` | `postgres` |
| `DB_SSL` | `1` |

4. Arranca a API uma vez: cria as tabelas. Para dados de demonstração, corre `pnpm run db:reset-test` e `pnpm run db:seed-test-data`. **Apagam tudo o que lá estiver.**

As tabelas ficam com Row Level Security ligado e sem políticas: a API pública do Supabase não mostra nada, e só esta API lê e escreve. Os testes automáticos nunca devem correr contra o Supabase: usa sempre uma base local com `DB_NAME` próprio.

### 3. Arrancar a API

```bash
pnpm run dev
```

No primeiro arranque, o Sequelize cria as tabelas. A API está pronta quando aparece `API listening on http://…:3000`.

| De onde | Endereço |
| ------- | -------- |
| No próprio computador | `http://127.0.0.1:3000` |
| No telemóvel, com `HOST=0.0.0.0` | `http://IP-DO-COMPUTADOR:3000`, na mesma rede Wi-Fi |

A porta muda-se com `PORT`. Para confirmar que responde:

```bash
curl -s http://127.0.0.1:3000/campaigns/public-map
```

Se o telemóvel não chegar à API, confirma o `HOST`, a rede Wi-Fi e a firewall do computador.

### 4. Dados de demonstração

A API não insere dados sozinha. Com ela já arrancada uma vez, abre outro terminal na pasta `api` e escolhe um conjunto.

**Para a app móvel** (recomendado): contas e limpezas em todas as situações, com datas de hoje.

```bash
pnpm run db:reset-test
pnpm run db:seed-test-data
```

**Para o site:** 22 contas, 6 praias, 7 campanhas em todos os estados, inscrições, comentários e recolhas com histórico.

```bash
pnpm run db:seed
```

> `db:reset-test` e `db:seed` **apagam tudo** o que estiver na base de dados.

| Comando | O que faz | Apaga dados? |
| ------- | --------- | ------------ |
| `db:reset-test` | Deixa uma conta por cargo, as praias e os resíduos, sem limpezas | Sim, tudo |
| `db:seed-test-data` | Acrescenta as contas e limpezas de teste. Repetir repõe-nas com datas de hoje; com `-- --remove`, retira-as | Só o que foi feito dentro das limpezas de teste |
| `db:seed` | Repõe o conjunto do site | Sim, tudo |
| `db:refresh-dates` | Atualiza as datas das campanhas do `db:seed` | Não |
| `db:migrate` | Acrescenta colunas e tipos de resíduo em falta a uma base antiga | Não |

Com `NODE_ENV=production`, os comandos de dados só correm com `SEED_ALLOW=1`.

---

## Backup e restauro da base de dados

Para recriar o sistema noutro servidor (esquema + dados), existem duas abordagens complementares.

### Opção A — Dump MySQL (recomendado para migração)

Exportar a base completa (estrutura e dados):

```bash
mysqldump -u root -p \
  --single-transaction \
  --routines \
  --triggers \
  --default-character-set=utf8mb4 \
  limpeza_praias_mobile > limpeza_praias_backup.sql
```

Restaurar noutro servidor:

```bash
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS limpeza_praias_mobile CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root -p limpeza_praias_mobile < limpeza_praias_backup.sql
```

Depois do restauro, configurar o `.env` no novo servidor e arrancar a API (`pnpm run dev` ou `pnpm start`). **Não** é necessário correr o seed se o dump incluir todos os dados.

### Opção B — Esquema via API + seed (recriação a partir do código)

Útil quando não há dump disponível:

1. Criar uma base vazia
2. Configurar `.env` e correr `pnpm run dev` (cria tabelas via `sync`)
3. Correr `pnpm run db:seed` (repõe dados de demonstração)

### Tabelas de referência (lookup)

O dump inclui automaticamente as tabelas de catálogo/referência:

| Tabela | Conteúdo |
| ------ | -------- |
| `tipo_residuo` | Categorias de resíduo (Plástico, Vidro, Metal, …) |
| `residuo` | Itens do catálogo (Garrafa PET, Lata de alumínio, …) |
| `localizacao_praia` | Distritos, concelhos e freguesias partilhados por praias |

Estas tabelas são também repostas pelo `db:seed`. As restantes tabelas contêm dados operacionais e de sessão. As fotografias não estão no dump: copia também a pasta `uploads/`.

### Backup apenas de dados de referência

Se precisares de exportar só o catálogo (sem campanhas nem utilizadores):

```bash
mysqldump -u root -p limpeza_praias_mobile \
  tipo_residuo residuo localizacao_praia \
  > limpeza_praias_lookup.sql
```

---

## Acesso ao sistema

### Endereços

| Serviço | URL (desenvolvimento) | Notas |
| ------- | --------------------- | ----- |
| API REST | `http://127.0.0.1:3000` | Índice: `GET /` |
| Frontend | valor de `CLIENT_URL` no `.env` | Por defeito `http://localhost:5173` |

Autenticação nas rotas protegidas: cabeçalho `Authorization: Bearer <token>` (obtido via `POST /sessions`).

### Contas de demonstração

A palavra-passe de todas é o valor de `SEED_DEFAULT_PASSWORD` no `.env` (`Demo2026!`, se não o mudares).

**Depois de `db:reset-test` e `db:seed-test-data`:**

| Email | Para ver |
| ----- | -------- |
| `voluntario@demo.pt` | Bilhete com QR para hoje, histórico e impacto |
| `resultado@demo.pt` | Resultado da limpeza de ontem |
| `novo@demo.pt` | A app sem nada feito |
| `organizador@demo.pt` | Criar limpezas, ler QR, pesar e terminar |
| `admin@demo.pt` | Pedidos, pessoas e números |

**Depois de `db:seed`:**

| Email | Perfil | Notas |
| ----- | ------ | ----- |
| `admin@demo.pt` | Administrador | Gestão de utilizadores, categorias de resíduo, dashboard |
| `organizador@demo.pt` | Organizador (Matosinhos) | Campanhas, praias, recolhas, dashboard |
| `organizador2@demo.pt` | Organizador (Espinho) | Campanha aberta a inscrições |
| `voluntario1@demo.pt` | Voluntário | Já inscrita em «Limpeza de Verão - Espinho» |
| `voluntario2@demo.pt` | Voluntário | Pode auto-inscrever-se na campanha Espinho |
| `voluntario3@demo.pt` … `voluntario15@demo.pt` | Voluntário | Contas extra (nomes portugueses) |
| `bloqueado@demo.pt` | — | Conta bloqueada (login recusado com 403) |

Comentários de campanha só ficam disponíveis **após conclusão** (estado «concluída»). Para demo de comentários, usar a campanha «Limpeza de Primavera - Vila do Conde».

Login via API:

```bash
curl -s -X POST http://127.0.0.1:3000/sessions \
  -H "Content-Type: application/json" \
  -d '{"email":"organizador@demo.pt","password":"Demo2026!"}'
```

### Credenciais de infraestrutura

| Componente | Onde configurar | Exemplo (dev) |
| ---------- | --------------- | ------------- |
| MySQL ou Supabase | `.env` → `DB_*` | `root` / (definido localmente) |
| JWT | `.env` → `JWT_SECRET`, `REFRESH_TOKEN_SECRET` | Segredos ≥ 32 caracteres |
| Cloudinary | `.env` → `CLOUDINARY_*` | Opcional |

**Nunca commitar o ficheiro `.env`** — usar `.env.example` como modelo.

---

## Endpoints (resumo)

Base: `http://127.0.0.1:3000`. Começa por **`GET /`**.

| Área | Rotas |
| ---- | ----- |
| Índice | `GET /` |
| Sessão | `POST /sessions`, `GET/PATCH/DELETE /sessions/current` |
| Palavra-passe esquecida | `POST /password-resets` pede o código, `PATCH /password-resets` troca a palavra-passe |
| Conta | `POST /users`, `GET/PATCH/DELETE /users/me`, `PATCH /users/me/password`, `PATCH /users/me/avatar`, `GET /users/me/impact` (só presenças confirmadas), `GET /users/me/registrations` |
| Utilizadores (admin) | `GET /users`, `GET/PATCH /users/:id`, `GET /users/:id/registrations`, `GET /users/:id/organized-campaigns` |
| Pedidos para organizar | `POST /organizer-requests`, `GET /organizer-requests/me`; admin: `GET /organizer-requests`, `PATCH /organizer-requests/:id` |
| Campanhas, sem sessão | `GET /campaigns/public-map`, `GET /campaigns/public/:id`, `GET /campaigns/public/:id/calendar.ics` |
| Campanhas | `GET/POST /campaigns`, `GET/PATCH/DELETE /campaigns/:id` |
| Dentro de uma campanha | `/campaigns/:id/` com `registrations`, `comments`, `waste-collections`, `photos` e `check-ins` (presença pela localização) |
| Catálogo | `/beaches`, `/waste-items`, `/waste-categories` |
| Números | `GET /dashboards/overview` (organizador e admin), `GET /dashboards/attention` (admin) |

**Lista de campanhas.** Aceita `page`, `pageSize` (10 por omissão, 100 no máximo), `q`, `status`, `scope`, `district`, `beach`, `from` e `to`. Vem da data mais distante para a mais próxima; com `order=soonest`, ao contrário.

**Recolhas de resíduos.** Quem tem a inscrição confirmada regista desde o início da campanha até ela ser dada por concluída. Só quem a gere edita ou elimina. O campo `clientId` (UUID do envio) evita que um pedido repetido some duas vezes.

Rotas protegidas: cabeçalho `Authorization: Bearer <token>`.

---

## Testes

São 305 testes, em 34 ficheiros. Leem a base de dados do `.env`, por isso usa sempre uma base local só para testes, e **nunca o Supabase**.

1. Cria uma base local e põe o nome dela em `DB_NAME`.
2. Arranca a API uma vez, para criar as tabelas, e corre `pnpm run db:seed`.
3. Corre os testes:

```bash
pnpm test
```

| Comando | O que corre |
| ------- | ----------- |
| `pnpm test` | Tudo |
| `pnpm run test:unit` | Só os unitários |
| `pnpm run test:integration` | Só os de integração |

---

## Exemplo de erro

Todos os erros têm a mesma forma:

```json
{
  "success": false,
  "message": "Validation failed",
  "errors": { "email": ["Invalid email"] }
}
```

Um 401 inclui também `links.login`, com o endereço para iniciar sessão.
