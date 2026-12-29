# Mariva API

API da Mariva, usada pela [app móvel](https://github.com/tsiw-pw2/mobile) e pelo [site](https://github.com/tsiw-pw2/web).

## Como correr

Precisas de Node.js 22.13 ou mais recente, pnpm (`npm install -g pnpm`) e um projeto no [Supabase](https://supabase.com).

### 1. Instalar

```bash
git clone https://github.com/tsiw-pw2/api.git
cd api
pnpm install
cp .env.example .env
```

### 2. Usar o Supabase

No painel do Supabase, abre **Connect**, escolhe **Session pooler** e copia os valores para o `.env`:

```env
HOST=0.0.0.0

DB_DIALECT=postgres
DB_HOST=(endereço que acaba em pooler.supabase.com)
DB_PORT=5432
DB_USER=postgres.(referência do projeto)
DB_PASSWORD=(palavra-passe da base de dados)
DB_NAME=postgres
DB_SSL=1

JWT_SECRET=(texto aleatório com 32 ou mais caracteres)
REFRESH_TOKEN_SECRET=(outro texto aleatório com 32 ou mais caracteres)
```

O `HOST` não vem no ficheiro: acrescenta-o. É o que deixa o telemóvel chegar à API. O resto pode ficar como está.

### 3. Arrancar

```bash
pnpm run dev
```

A API fica em `http://localhost:3000` e cria as tabelas no primeiro arranque.

### 4. Dados de demonstração

Só numa base de dados nova, noutro terminal:

```bash
pnpm run db:reset-test
pnpm run db:seed-test-data
```

> `db:reset-test` **apaga tudo** o que estiver na base de dados.

Contas: `voluntario@demo.pt`, `organizador@demo.pt` e `admin@demo.pt`. A palavra-passe é o valor de `SEED_DEFAULT_PASSWORD` no `.env`.
