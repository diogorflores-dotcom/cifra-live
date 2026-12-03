# Cifra Live

PWA para celular: busca cifra (nome, link ou print), modo live com rolagem automática,
acompanhamento dos acordes pelo microfone e medidor de afinação da voz.

## Colocar no ar (2 passos)

1. **Função de busca (Supabase)**
   `supabase functions deploy cifra --no-verify-jwt`
   (código em `supabase/functions/cifra/index.ts`). A URL fica assim:
   `https://<projeto>.supabase.co/functions/v1/cifra`
2. **App**: publique a raiz do repositório (GitHub Pages, branch main, pasta `/`) ou qualquer hospedagem HTTPS estática
   (Netlify Drop, GitHub Pages, Cloudflare Pages). HTTPS é obrigatório para o microfone.
   No celular: abra o link → ⚙ → cole a URL da função → "Adicionar à tela inicial".

## Testes

    node tests/test.js
    node --experimental-strip-types tests/server.test.mts
    python3 tools/build.py   # regenera index.html, sw.js, manifest e ícones na raiz

## Limites conhecidos

- O parser do Cifra Club e a busca por nome não foram testados contra o site real
  (o ambiente de desenvolvimento não alcança o domínio). Se o layout deles mudar, ajuste
  `parseCifraHtml` / `searchSongs` na função.
- Cifra Club não tem API pública; o uso do conteúdo é por sua conta (termos do site e direitos autorais).
- Voz e violão no mesmo microfone se misturam: use fone com microfone perto da boca.
- A afinação compara com o semitom mais próximo, as notas do acorde atual e a tonalidade
  estimada; a melodia exata da música não existe na cifra.

## Tablatura e modo Misto

- **Tab**: lê as linhas de tablatura da cifra, acompanha as notas pelo microfone e respeita "(x4)" ao lado do bloco. "Tocar tab" toca o som esperado.
- **Misto**: junta Acordes e Tab na ordem da música. Os cabeçalhos (`[Intro]`, `[Tab - Final]`...) e a posição dos blocos definem os trechos. Em trecho de acordes segue os acordes; no último acorde, ao ouvir as duas primeiras notas da tab seguinte, passa para a tab; ao fim da tab volta aos acordes do trecho seguinte. Tocar numa tab ou num acorde troca de trecho na hora.

## Voz: alvo, pontuação e som de referência
- A nota cantada é comparada com a nota mais próxima **do tom da música** e o app diz para onde ir ("Alvo G4 → suba ~1 semitom").
- **🔊 Nota alvo / 🔊 Tônica** tocam a nota de referência (o microfone fica mudo enquanto toca; prefira fone).
- **🎤 Calibrar tom**: cante ~12 s de um trecho da música; o app compara as notas cantadas com o tom da cifra e sugere quantos semitons transpor (com nível de confiança e botão Aplicar).
- **Letra** (beta): reconhecimento de fala do navegador (pt-BR) segue as palavras cantadas e destaca a linha atual, mesmo fora de tom; sem "Acordes" ligado, o acorde marcado acompanha a linha. Exige aceitar um aviso: no Chrome o áudio vai ao Google para virar texto. Pode não funcionar junto com Acordes/Voz em alguns celulares (o microfone é disputado).
- **Velocímetros** (🎸 Violão e 🎤 Voz): a agulha mostra a média de assertividade da sessão em tempo real e "agora" mostra os últimos 10 s. Toque no velocímetro para ver o detalhe.
- **🏆 Pontuação** abre o pop-up de assertividade de voz e violão (também aparece ao desligar Voz ou Acordes).

## Segurança e privacidade
- Áudio analisado só no aparelho; nada é gravado nem enviado.
- CSP restritiva, `no-referrer` e `noindex` no app; função de busca só aceita a origem do app, limita 40 pedidos/min por IP, tem timeout e só acessa o Cifra Club.
- Nenhum segredo no repositório (`.gitignore` cobre `.env`, chaves e `supabase/.temp`).
- Aviso legal: as cifras pertencem ao Cifra Club e aos autores; app independente, para estudo pessoal.

## Visual
Identidade "mesa de som à noite" definida em `DESIGN.md` (tokens, tipografia, auditoria anti-genérico). Fontes auto-hospedadas em `fonts/` (Big Shoulders Display, IBM Plex Sans/Mono, licença OFL).
