# Mundo da Impressora

Sistema web em português para gestão de assistência técnica de impressoras.

## Desenvolvimento local

Requer Node.js 24 ou posterior. Em PowerShell, execute na pasta do projeto:

```powershell
npm ci
npm start
```

Acesse [Mundo da Impressora](http://127.0.0.1:4317/) no navegador. O servidor salva os registros em `data/bancada.sqlite`. A base é iniciada com exemplos. Para criar uma base vazia, defina `BANCADA_DEMO=0` antes da primeira execução ou remova os exemplos pelo painel de alertas.

## Hospedagem online

`npm run build` gera o Worker de produção. A configuração em `.openai/hosting.json` declara a base D1 e o bucket R2, com esquema em `drizzle/`. Os dados de produção são independentes do SQLite local. O painel usa o login da hospedagem. Em caso de compartilhamento com outros perfis, configure o segredo `BANCADA_STAFF_EMAILS` com os e-mails da equipe separados por vírgula antes de ampliar a audiência.

O link individual da OS mostra o status e a versão vigente do orçamento. Para oferecer acompanhamento a clientes externos, configure uma origem HTTPS exclusiva para as rotas de acompanhamento e assets e defina `BANCADA_PUBLIC_URL` com essa origem. O servidor Node oferece um listener de acompanhamento separado por meio de `BANCADA_TRACKING_PORT` e `BANCADA_TRACKING_HOST`. O listener administrativo usa apenas o loopback.

O financeiro registra cobranças, pagamentos, recibos e comissões sobre a mão de obra. Boleto bancário, NF-e e NFS-e exigem integrações específicas.
