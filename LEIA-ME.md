# Garrancho

Jogo de desenhar e adivinhar para celular. Até 30 pessoas por sala, sem conta e sem instalar nada.

## Publicar na internet

Você precisa de uma conta no GitHub (guarda os arquivos) e outra no Render (deixa o jogo no ar). Os dois têm plano gratuito. É mais fácil pelo computador, e os nomes dos botões podem mudar um pouco.

1. Descompacte o arquivo `garrancho.zip`.
2. No GitHub, crie um repositório novo chamado `garrancho`.
3. Na página do repositório, escolha enviar arquivos (**uploading an existing file**). Arraste todos os arquivos de dentro da pasta e confirme em **Commit changes**.
4. No Render, clique em **New**, depois em **Web Service**, e conecte o repositório `garrancho`.
5. Preencha:
   - Language: `Node`
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: `Free`
6. Crie o serviço e espere terminar. O Render mostra um endereço que termina em `.onrender.com`. Esse é o link do seu jogo.

No plano gratuito, o jogo dorme depois de 15 minutos sem ninguém e leva cerca de um minuto para acordar. Abra o link um pouco antes de chamar a turma. Se o servidor reiniciar, as salas abertas são perdidas.

## Testar no seu Wi-Fi

1. Instale o Node.js (versão 18 ou mais nova) no computador.
2. Abra o terminal na pasta do jogo e rode `npm install` e depois `npm start`.
3. No celular, conectado ao mesmo Wi-Fi, abra o endereço que aparecer no terminal.

Para testar com duas pessoas no mesmo computador, abra a segunda em uma janela anônima.

## Mudar palavras e temas

Edite `palavras.js`. Cada linha é um tema. Copie uma linha para criar outro.

## Pontos

- Quem acerta ganha de 100 a 300 pontos, conforme a rapidez. O primeiro a acertar ganha mais 50.
- Quem desenha ganha até 200, conforme quantas pessoas acertaram.
- Letras aparecem como dica na metade do tempo e perto do fim.
- Com 4 ou mais pessoas adivinhando, quando metade acerta, o tempo cai para 20 segundos.

A fonte Grandstander é livre (licença em `fonte-licenca.txt`).
