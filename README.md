# Agenda — Ana Andrade Nail Design
Node 20.6+, Express e SQLite. Sem build.

## Rodar
1. `npm install`
2. `cp .env.example .env` e preencha **ADMIN_PASSWORD** e **SESSION_SECRET** (`openssl rand -hex 32`)
3. `npm run dev` e abra http://localhost:3000. O painel fica em /admin.html

## E-mail (Resend)
1. Crie uma conta em resend.com e gere uma **API Key** (`RESEND_API_KEY`).
2. Verifique seu domínio em Domains. Sem domínio verificado, o Resend só envia para o e-mail da sua conta.
3. Defina `MAIL_FROM` com um endereço desse domínio e, se quiser, `STUDIO_ADDRESS`.
Sem `RESEND_API_KEY` o site agenda normalmente, mas não envia e-mails. O servidor avisa isso ao iniciar.

## Hospedar
Use Render, Railway, Fly.io ou uma VPS, com HTTPS e `NODE_ENV=production`. O arquivo `agenda.db` precisa de disco persistente. Faça backup dele.

## Como evita horário duplicado
O índice único `uq_slot` do SQLite impede duas reservas confirmadas no mesmo dia e hora. Se duas pessoas confirmarem ao mesmo tempo, uma recebe erro 409 e volta para a escolha de horário.

## Ajustes
- Horário de funcionamento: `OPEN_HOUR` e `CLOSE_HOUR` (padrão 9 às 18; o último horário começa às 17h).
- Preços e serviços: `SERV` em `server.js` e `SERV` em `public/index.html`.
- WhatsApp (só no modo sem servidor): `CFG.whatsapp` em `index.html`, formato 55DDDNÚMERO.

## Fluxo de confirmação e cancelamento
- A cliente envia o pedido e o horário já fica **reservado** (pendente) para as outras clientes.
- A Ana confirma em /admin.html. Só então o e-mail de confirmação é enviado.
- A cliente pode cancelar pelo site em até `CANCEL_DAYS` dias (padrão 3) depois de fazer o pedido. Depois disso o cancelamento só pela Ana, por mensagem.
- O prazo conta a partir do momento do pedido. Se preferir contar até X dias antes do atendimento, é só ajustar a regra em `/api/cancel` no `server.js`.

## Login do cliente e privacidade
- O cliente entra com o e-mail: o servidor envia um código de 6 dígitos (via Resend) e a sessão dura 30 dias.
- Todos veem apenas quais horários estão livres ou ocupados (`/api/slots`). Os dados de cada agendamento só aparecem para quem o fez (`/api/my`).
- A cliente pode escolher até 3 serviços por pedido. O pedido ocupa **um horário de 1 hora**, e o valor é a soma dos serviços.
- Ao agendar, o horário é bloqueado na hora e a Ana recebe um e-mail em `ADMIN_EMAIL`. A cliente também pode avisá-la pelo botão do WhatsApp.
- Sem `RESEND_API_KEY`, em desenvolvimento, o código de login aparece no terminal do servidor. Em produção (`NODE_ENV=production`) o login exige o e-mail configurado.

## Publicar na internet (exemplo: Render)
1. Suba a pasta para um repositório no GitHub (o `.gitignore` já protege o `.env` e o banco).
2. No Render: New > Web Service > escolha o repositório. Build: `npm install`. Start: `npm start`.
3. Em Environment, cadastre as variáveis do `.env.example` (sem usar arquivo `.env`) e `NODE_ENV=production`.
4. Em Disks, crie um disco montado em `/var/data` e defina `DB_PATH=/var/data/agenda.db`. Sem disco persistente os agendamentos somem a cada reinício. Esse recurso é pago no Render.
5. O Render dá um endereço `https://nome.onrender.com`. Esse é o link da bio. Dá para ligar um domínio próprio em Settings > Custom Domains.
