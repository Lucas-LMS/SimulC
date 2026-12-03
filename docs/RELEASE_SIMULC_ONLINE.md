# SimulC Online — Notas de Release (`v1.0.0`)

**Data:** 03/12/2026  
**Branch de release:** `release/simulc-online-1.0`  
**Base anterior preservada:** `backup/pre-final-2026-12-03-e3efe47` / tag `simulc-pre-final-2026-12-03-e3efe47` (`e3efe47`)

---

## 1. Visão Geral da Versão Publicada

Esta release consolida todas as evoluções do SimulC (2.0, 2.1, 2.2 e 2.3), com hardening completo de cálculo financeiro, CRM, Triagem Guiada 2.0, Dossiê Inteligente de Empreendimentos, persistência local/backup e publicação no GitHub Pages (`/SimulC/`).

## 2. Módulos Integrados e Utilizáveis

- **Dashboard & CRM (`#inicio`, `#clientes`):** carteira de leads com pontuação de prioridade explicável, radar de follow-up vencido/do dia, exportação `.ics`, motivo de perda, detecção de duplicidade na criação manual e importação, e controle de opt-out de WhatsApp (o botão de WhatsApp abre rascunho sem registrar envio falso automaticamente).
- **Triagem Guiada 2.0 & Recomendações (`#triagem`, `#recomendacoes`):** fluxo em 4 etapas com rascunho persistente, termômetro de bolso e ligação direta com Recomendações (cruzando preferências e capacidade financeira mesmo quando preferências estão em "Indiferente").
- **Simulador Caixa & Tabela Direta (`#simulador`, `#comparar`):** cálculo em centavos inteiros com invariantes validados, ajuste de parcela final (`finalMonthlyCents`) consistente entre tela, WhatsApp, Card PNG e PDF editorial, sensibilidade INCC, PRICE × SAC, documentação RJ e proteção contra valores negativos/fora da faixa.
- **Catálogo & Biblioteca Privada (`#catalogo`, `#biblioteca`, `#importar`):** agrupamento por empreendimento, governança de tabelas, importação de tabelas/GPM via PDF/imagem e armazenamento local em IndexedDB.
- **Dossiê Inteligente & Masterplan Viewer (`#dossie`):** leitura corrigida de materiais locais em IndexedDB (removendo o prefixo `"local:"`), suporte a plantas em PDF e imagem, segmentação visual RGBA + OCR `bbox`, revisão humana (`Confirmar`/`Rejeitar`), leitura estruturada de plantas (`planta_unidade` / `planta_area_comum`) e cruzamento Book × Masterplan × Plantas × Tipologias.
- **Offline, Backup & Firebase opcional (`#configuracoes`):** indicador discreto de versão (`SimulC v1.0.0`) e conectividade real (`navigator.onLine`), backup JSON com validação de schema e snapshot automático pré-restauração em IndexedDB.

## 3. Limitações Conhecidas (Aplicação Web Estática)

- **OCR (`tesseract.js`):** o download inicial dos arquivos de idioma/WASM do Tesseract ocorre via CDN na primeira execução online; após cache do navegador funciona offline, mas sem cache prévio o OCR em imagens/PDFs escaneados exige conexão.
- **Enriquecimento OSM e Sync Firebase:** consultas ao OpenStreetMap e sincronização na nuvem exigem conexão ativa; o restante da aplicação opera 100% offline no navegador.
- **Segmentação visual de masterplans:** baseada em heurísticas de cor/compacidade, mantendo regiões puramente visuais como `hipotese` até revisão humana.
