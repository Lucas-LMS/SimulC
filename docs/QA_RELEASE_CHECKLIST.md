# Checklist de QA — Release SimulC Online

**Versão:** `v1.0.0` (`release/simulc-online-1.0`)  
**Data:** 03/12/2026

---

## 1. Verificações Automatizadas

| Verificação | Comando | Resultado |
|---|---|---|
| TypeScript | `npm run typecheck` | Aprovado (`0` erros) |
| Testes unitários e invariantes | `npm test` | Aprovado (`13` arquivos, `112/112` testes) |
| Build GitHub Pages (`/SimulC/`) | `npm run build:pages` | Aprovado (`dist/` gerado sem erros) |

### Cobertura dos novos testes adicionados nesta release
- `client/src/lib/__tests__/visualAnalysis.test.ts` (4 testes): segmentação puramente gráfica sem texto, associação seletiva OCR×visual sem falso vínculo, extração de plantas e divergências de cruzamento.
- `client/src/lib/__tests__/hardening.test.ts` (7 testes): invariantes de centavos em `calculateAll`, normalização de `directPostPercent`, `equityTargetCents = 0` / `monthlyCount = 0`, PRICE×SAC com juros `0%` e `1` centavo, INCC com `0` mensais, `projectClientPriceProfile` e `parseGpmText`.

---

## 2. QA no Navegador (Desktop e Mobile)

- **Desktop (`1366×900`):** todas as rotas principais verificadas (`0` erros de console/página, `0` overflow horizontal, badge `SimulC v1.0.0` visível).
- **Fluxo ponta a ponta (Lead → Triagem → Simulador → CRM → Reload):** criação de lead, preenchimento das 4 etapas da Triagem, simulação vinculada salva, retorno ao CRM, persistência confirmada após `page.reload()` e bloqueio de WhatsApp para lead com `opt-out`.
- **Mobile (`390×844` e `360×800`):** `#inicio`, `#simulador`, `#clientes`, `#dossie` e menu drawer testados com `0` overflow horizontal e `0` erros de console.
- **Pós-correções finais de QA:** corrigido `RecommendationsPage.tsx` (reconhecer renda/ato/FGTS vindos da Triagem mesmo com preferências "Indiferente") e `ClientsPage.tsx` (aplicar bloqueio de `opt-out` também no link `WhatsApp` do cabeçalho da ficha).

---

## 3. Itens / Limitações Documentadas

- **Testes com documentos privados reais no repositório público:** PDFs privados de empreendimentos não são versionados no Git por segurança; a leitura real foi verificada em ambiente local de desenvolvimento.
- **Modo offline de OCR:** depende de cache prévio do worker/idioma do Tesseract ou conexão inicial; demais recursos locais (`localStorage` + `IndexedDB`) operam offline.
