# DESIGN.md — Cifra Live

Fonte única do visual. O CSS (`src/index.src.html`) e as cores em SVG/canvas (`COL` em `src/app.js`) são projeções deste arquivo.

## Contexto
- Artefato: app mobile de uso ao vivo (ferramenta de ensaio), tela pequena, olhada de relance, às vezes no escuro.
- Público: violonista que canta e quer seguir cifra + afinação.
- Ação principal: tocar/cantar e ver, sem pensar, onde está na música.
- Adjetivos: tátil, ao vivo, preciso, quente. Essência: **mesa de som à noite**.

## Estética
Equipamento de palco: fundo marrom-preto quente, texto marfim, âmbar de lâmpada de VU como cor de destaque. Medidores com escala de tracinhos (VU), rótulos condensados em caixa-alta como serigrafia de painel.

**Gesto de assinatura:** os medidores usam escala graduada (barra LED do acorde, afinador, velocímetro), nunca barras lisas.

## Tipografia
- Display: Big Shoulders Display 600/700/800 (nomes de acordes, títulos, botões, rótulos). Condensada, legível de longe.
- UI/texto: IBM Plex Sans 400/600.
- Cifra: IBM Plex Mono 400/600 (alinhamento acorde/letra exige monoespaçada).
- Escala (6 passos): 12 / 14 / 16 / 20 / 28 / 40 px. Fontes auto-hospedadas em `fonts/` (sem CDN, privacidade e offline).

## Cor (OKLCH, com hex de reserva)
| Papel | OKLCH | Hex |
|---|---|---|
| fundo | .175 .010 55 | #140f0c |
| superfície | .225 .012 55 | #201a16 |
| painel (HUD) | .20 .011 55 | #1a1511 |
| linha | .31 .013 55 | #362f2a |
| texto | .935 .018 85 | #efe9dc |
| texto suave | .70 .020 75 | #a69d91 |
| destaque (âmbar) | .80 .155 72 | #faab35 |
| tinta sobre destaque | .22 .04 60 | #281606 |
| ok | .79 .17 150 | #5ad87e |
| atenção | .85 .15 90 | #f4c947 |
| erro | .70 .19 28 | #ff6557 |

Distribuição ~60/30/10: neutros quentes / marfim / âmbar. Verde-amarelo-vermelho só para significado (acerto), sempre acompanhado de número ou texto (não depende só de cor).

## Forma
- Espaçamento base 4 px. Dois raios: 6 px (controles, chips, acordes) e 12 px (painéis/diálogos).
- Sem sombras difusas; separação por linhas finas e contraste de superfície.

## Movimento
- Só `transform` e `opacity`; ease-out curto (≤ 450 ms); sem bounce/elástico.
- Agulhas e barras de nível usam `transform`. `prefers-reduced-motion` desliga transições e rolagem suave.

## Componentes e estados
- Botões: caixa-alta condensada; primário âmbar sólido; secundário com linha. Estados: repouso, pressionado (escala .97), foco visível (anel âmbar), ligado (chip âmbar).
- Alvos ≥ 36 px (44 px nos principais). Foco por teclado sempre visível.
- Ícones: sem emoji; texto curto nos botões e SVG próprio nos medidores e diagramas.

## Auditoria anti-genérico (feita)
- [x] Sem Inter/Roboto/system-ui como fonte principal
- [x] Sem roxo/índigo, sem gradiente em texto, sem glassmorphism
- [x] Sem emoji como ícone
- [x] Sem animação de width/left; sem easing elástico
- [x] Cor de destaque vem do conceito (lâmpada VU), não do padrão
- [x] Contraste texto/fundo ≥ 4.5:1 (marfim/âmbar sobre marrom-preto)
