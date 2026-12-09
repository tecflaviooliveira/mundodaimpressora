# Mundo da Impressora

Sistema web em português para gestão de assistência técnica de impressoras.

## Desenvolvimento local

Requer Node.js 24 ou posterior. Em PowerShell, execute na pasta do projeto:

```powershell
npm ci
npm start
```

Acesse [Mundo da Impressora](http://127.0.0.1:4317/) no navegador. O servidor salva os registros em `data/bancada.sqlite`. A base é iniciada com exemplos. Para criar uma base vazia, defina `BANCADA_DEMO=0` antes da primeira execução ou remova os exemplos pelo painel de alertas.

No primeiro acesso, crie o usuário administrador e a senha. Em **Gestão → Usuários**, o administrador pode cadastrar contas de administrador ou técnico e alterar o nome de usuário ou senha das contas. Ao trocar uma senha, as sessões ativas dessa conta são encerradas. O perfil técnico não acessa Financeiro, Relatórios nem o faturamento mensal; os dados de cobranças também são filtrados na API. Senhas são armazenadas com hash e as sessões usam cookies HttpOnly.

## Hospedagem online

O site roda como uma aplicação Node.js usando `server.mjs`; o comando de inicialização é `npm start`. Os dados ficam em `data/bancada.sqlite`. Na hospedagem, mantenha esse diretório persistente entre atualizações e configure as variáveis de ambiente pelo painel do servidor. Cada instalação possui seu próprio banco; para transferir cadastros entre instalações, faça uma migração de dados.

O link individual da OS mostra o status e a versão vigente do orçamento. Para oferecer acompanhamento a clientes externos, configure uma origem HTTPS exclusiva para as rotas de acompanhamento e assets e defina `BANCADA_PUBLIC_URL` com essa origem. O servidor Node oferece um listener de acompanhamento separado por meio de `BANCADA_TRACKING_PORT` e `BANCADA_TRACKING_HOST`. O listener administrativo usa apenas o loopback.

O financeiro registra cobranças, pagamentos, recibos e comissões sobre a mão de obra. Boleto bancário, NF-e e NFS-e exigem integrações específicas.

## Gmail e WhatsApp Business

As integrações oficiais usam credenciais exclusivamente no servidor. Configure `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` e `BANCADA_TOKEN_ENCRYPTION_KEY` na hospedagem. O URI de retorno precisa ser exatamente `https://SEU-DOMINIO/api/integrations/google/callback`. No Google Cloud, habilite a Gmail API e permita somente o escopo de envio `https://www.googleapis.com/auth/gmail.send`.

Para WhatsApp Business Cloud API, o administrador cadastra o token de acesso e o ID do telefone em **Gestão → Conectar contas**. O token é verificado pela Meta e guardado criptografado com `BANCADA_TOKEN_ENCRYPTION_KEY`; essa chave precisa ser Base64 de 32 bytes. Use um token de usuário do sistema da Meta com as permissões `whatsapp_business_messaging` e `whatsapp_business_management`. `WHATSAPP_ACCESS_TOKEN` e `WHATSAPP_PHONE_NUMBER_ID` também podem ser definidos na hospedagem para instalações que preferem esse método. Opcionalmente, defina `WHATSAPP_GRAPH_API_VERSION` (padrão `v27.0`). Não publique nem envie tokens pelo chat.
