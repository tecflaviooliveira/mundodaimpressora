# Instalação do Mundo da Impressora

## Windows e primeiro acesso

1. Execute `Mundo-da-Impressora-Setup.exe` em um computador Windows x64. O instalador inclui o Node.js e cria o atalho **Mundo da Impressora** no menu Iniciar.
2. O instalador abre a etapa **Instalação · Google Drive** no navegador. Crie o administrador se for a primeira instalação ou entre com o administrador existente. Escolha a conta Google para os backups ou clique em **Configurar depois**. Em uma primeira instalação, a base começa vazia. Os dados ficam em `%LOCALAPPDATA%\MundoDaImpressora\dados\bancada.sqlite`.
3. Para atender celulares, marque **Permitir acesso do celular na rede local confiável** no painel e clique em **Reiniciar servidor**. Se o Windows pedir autorização para o firewall, permita o acesso na rede privada da assistência. Use HTTP local somente em uma rede confiável. Para acesso externo, configure um servidor com HTTPS.
4. Deixe o painel aberto durante o atendimento e os backups. Você pode minimizá-lo. Depois de reiniciar o Windows, abra o atalho novamente.

## Android

1. Transfira `Mundo-da-Impressora.apk` para o celular com Android 6 ou superior. Abra o arquivo e, se solicitado pelo Android, autorize a instalação pelo aplicativo usado para abri-lo.
2. Conecte o celular à mesma rede do computador. Abra **Mundo da Impressora**, digite o endereço completo exibido no painel Windows e toque em **Abrir sistema**. Se o painel exibir vários endereços, escolha o IP da rede usada pelo Wi-Fi.
3. Entre pelo navegador do celular com um usuário cadastrado no sistema. Ordens, financeiro e anexos ficam no servidor e respeitam as permissões de cada usuário. O aplicativo memoriza o endereço para os próximos acessos.

## Autorizar o Google Drive

1. No Google Cloud, selecione seu projeto, habilite a **Google Drive API**, configure o consentimento OAuth e crie um cliente OAuth do tipo **Aplicativo da Web**. Para a instalação local, cadastre o URI de redirecionamento exato `http://127.0.0.1:4317/api/integrations/google/callback`. Em um servidor HTTPS, use o endereço administrativo desse servidor, seguido do mesmo caminho. [Configuração de acesso à API](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
2. No painel Windows, clique em **Configurar servidor**. Preencha `GOOGLE_OAUTH_CLIENT_ID` e `GOOGLE_OAUTH_CLIENT_SECRET` com os valores desse cliente. A instalação local já preenche o endereço de retorno e gera a chave de criptografia. Guarde o arquivo de configuração em local privado.
3. Salve, clique em **Reiniciar servidor** e use **Conectar conta do Google Drive** no painel Windows para retornar à etapa de instalação. Clique em **Conectar conta Google**, escolha a conta na tela do Google e autorize o acesso. Confira o e-mail que aparece como **Conta de sincronização** e clique em **Concluir instalação**. Você também pode acessar essa conexão em **Gestão → Google Drive**. [Permissão drive.file](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
4. Ao conectar, o sistema cria a pasta **Mundo da Impressora** no Drive e inicia o primeiro backup. Confira **Último backup** no painel e o arquivo `.sqlite` na pasta do Drive. O botão **Fazer backup agora** permite testar o envio. O agendamento diário segue as 22h do computador servidor. Se ele estiver desligado, o próximo funcionamento recupera o backup pendente.
5. Para enviar anexos, abra a OS, selecione as fotos ou o PDF e salve o atendimento. A verificação roda a cada minuto e repete envios pendentes após falhas. Os arquivos recebem o número da OS no nome. A sincronização de anexos vai do sistema para o Drive. Alterações feitas diretamente no Drive não são importadas. Cada OS aceita até seis fotos e um PDF de até 5 MB.

## Recuperar uma base

1. Baixe o backup desejado do Drive e feche o painel Windows. Para migrar de uma instalação anterior, encerre o servidor de origem e use uma cópia consistente do SQLite, gerada pela operação de backup do SQLite.
2. Antes de restaurar, preserve a pasta `dados` inteira com outro nome, inclusive eventuais arquivos `-wal` e `-shm`. Crie uma nova pasta `dados` no mesmo local e coloque nela o backup com o nome `bancada.sqlite`.
3. Reabra o painel e confira uma OS conhecida. O backup inclui os cadastros, os usuários, o financeiro e os anexos incorporados às ordens. Faça login novamente e reconecte as integrações. O backup exclui sessões, tokens de serviços externos e autorizações pendentes.

## Gerar os pacotes novamente

- Windows x64 usa `packaging/windows/build.ps1`, Node.js 24+, npm e o compilador C# do .NET Framework 4.x.
- Android usa `packaging/android/build.ps1 -Jdk CAMINHO_JDK -BuildTools CAMINHO_BUILD_TOOLS -AndroidJar CAMINHO_ANDROID_JAR`. Estes pacotes foram compilados com JDK 17, Android Build Tools 35 e plataforma 35.
- Os pacotes finais ficam em `outputs`. A chave de assinatura do Android fica em `%LOCALAPPDATA%\MundoDaImpressoraAssinatura`. O arquivo de senha usa a proteção de credenciais do usuário Windows. Preserve a chave e uma cópia segura e recuperável da senha para assinar atualizações com a mesma identidade.

