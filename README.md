<p align="center"><img src="docs/icon.png" width="128" alt=""></p>
<h1 align="center">Fulano</h1>
<p align="center">Conhece alguém que resolve? Esse.</p>

Um assistente de IA para Mac que roda no seu computador. Ele conversa, cria documentos, mexe em arquivos, executa comandos e usa o navegador, com modelos abertos pelo [Ollama](https://ollama.com). Não precisa de conta nem de chave de API.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/chat-dark.png">
  <img src="docs/chat-light.png" alt="Fulano criando uma planilha de gastos">
</picture>

## O que ele faz

- **Documentos:** cria Word, PDF, Excel e PowerPoint, e lê os que você anexar.
- **Computador:** executa comandos e lê, busca, cria e edita arquivos.
- **Navegador:** abre sites, pesquisa e preenche campos numa janela separada do Chrome, sem os seus logins.
- **Voz:** transcreve com Whisper no próprio Mac e responde em voz alta.
- **Habilidades:** instruções prontas para tarefas comuns. Dá para editar e criar as suas.
- **Conversas em paralelo:** uma continua trabalhando enquanto você usa outra.

## Instalar

Você precisa de um Mac com macOS 14 ou mais novo, [Homebrew](https://brew.sh) e cerca de 10 GB livres. O Google Chrome é necessário para o navegador e para criar PDFs.

```sh
git clone https://github.com/rafael-guimaraes/fulano.git
cd fulano
./install.sh
```

O instalador baixa o que faltar, incluindo o modelo: `qwen3.5:9b` em Macs com 16 GB de memória ou mais, `qwen3.5:4b` nos outros. Para usar outro, escolha um com suporte a ferramentas:

```sh
FULANO_MODEL=nome-do-modelo ./install.sh
```

Testado em um MacBook M5 com 16 GB.

## Segurança

O Fulano executa comandos de verdade no seu Mac.

| Modo | O que acontece |
|---|---|
| Perguntar | Pede permissão para tudo |
| Automático | Faz sozinho o que reconhece como seguro e pergunta no resto |
| Liberar tudo | Não pergunta nada |

Nos Ajustes, dá para bloquear ações destrutivas em qualquer modo. A verificação reconhece padrões conhecidos e não é uma sandbox: confira o que aprova e tenha backup.

Modelos pequenos erram e inventam. Confira números, datas e fontes.

## Privacidade

O modelo e a transcrição rodam no Mac. As conversas ficam em `~/Library/Application Support/Fulano`. O que sai para a internet são os sites que ele abre e os comandos que acessam a rede.

## Desenvolver

```sh
npm ci
npm test
./build.sh
```

| Caminho | Conteúdo |
|---|---|
| `server.mjs` | Servidor local, ferramentas e conexão com o Ollama |
| `risk.mjs` | Classificação de risco das ações |
| `documents.mjs` | Criação e leitura de documentos |
| `skills/` | Habilidades, uma por arquivo |
| `web/` | Interface e ciclo do agente |
| `native/` | Janela, microfone, fala e ícone, em Swift |

## Licença

[MIT](LICENSE)
