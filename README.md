# Mundo da Impressora

Sistema web em português para gestão de assistência técnica de impressoras.

## Desenvolvimento local

Requer Node.js 24 ou posterior. Em PowerShell, execute na pasta do projeto:

```powershell
npm ci
npm start
```

Acesse [Mundo da Impressora](http://127.0.0.1:4317/) no navegador. O servidor salva os registros em `data/bancada.sqlite`. A base é iniciada com exemplos. Para criar uma base vazia, defina `BANCADA_DEMO=0` antes da primeira execução ou remova os exemplos pelo painel de alertas.

No primeiro acesso, crie o usuário administrador e a senha. Depois, o administrador pode cadastrar usuários técnicos em **Gestão → Usuários**. O perfil técnico não acessa Financeiro, Relatórios nem o faturamento mensal; os dados de cobranças também são filtrados na API. Senhas são armazenadas com hash e as sessões usam cookies HttpOnly.

## Hospedagem online

O projeto continua no GitHub e a Netlify usa `netlify.toml` para publicar `public/`, servir as rotas da aplicação e executar a Function `netlify/functions/api.mjs`. A cada push para a branch de produção conectada, a Netlify instala as dependências, valida a Function e publica o site.

O backend online usa Netlify Database (Postgres), criado pelo pacote `@netlify/database`. O deploy aplica as migrações de `netlify/database/migrations/`. A conta Netlify precisa estar em um plano com créditos para habilitar o banco; no plano Free, o site estático pode abrir, mas os dados e o login não funcionarão sem um banco persistente. O SQLite em `data/bancada.sqlite` continua sendo apenas local e não é enviado ao GitHub.

Os dados online ficam separados dos dados locais. Para levar cadastros já existentes do SQLite para a produção, faça uma migração de dados aprovada antes de começar a usar a base online.

O link individual da OS mostra o status e a versão vigente do orçamento. Para oferecer acompanhamento a clientes externos, configure uma origem HTTPS exclusiva para as rotas de acompanhamento e assets e defina `BANCADA_PUBLIC_URL` com essa origem. O servidor Node oferece um listener de acompanhamento separado por meio de `BANCADA_TRACKING_PORT` e `BANCADA_TRACKING_HOST`. O listener administrativo usa apenas o loopback.

O financeiro registra cobranças, pagamentos, recibos e comissões sobre a mão de obra. Boleto bancário, NF-e e NFS-e exigem integrações específicas.
