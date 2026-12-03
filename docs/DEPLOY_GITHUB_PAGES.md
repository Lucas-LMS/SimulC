# Deploy no GitHub Pages — SimulC

**URL Pública:** `https://lucas-lms.github.io/SimulC/`  
**Workflow:** `.github/workflows/pages.yml`

---

## 1. Como o Deploy Funciona

1. Todo `push` para a branch `main` (ou disparo manual via `workflow_dispatch`) aciona o job `build-and-deploy` no GitHub Actions.
2. O workflow instala dependências com `pnpm install --frozen-lockfile` (Node 24 + pnpm 11.25.0).
3. Executa `pnpm build:pages` (`vite build --base=/SimulC/`), gerando `dist/` com todos os assets e workers (`pdf.worker.min.mjs`) resolvidos sob o subpath `/SimulC/`.
4. Publica o artefato `dist/` no ambiente `github-pages` usando `actions/upload-pages-artifact@v3` e `actions/deploy-pages@v4`.

## 2. Roteamento e Assets

- A aplicação usa **hash routing** (`#inicio`, `#triagem`, `#simulador`, `#clientes`, `#catalogo`, `#dossie`, `#importar`, `#biblioteca`, `#apoio`, `#recomendacoes`, `#comparar`, `#configuracoes`), evitando erros `404` em reload no GitHub Pages.
- O arquivo `.nojekyll` na raiz garante que nenhum processamento Jekyll interfira nos assets.

## 3. Como Publicar Novas Atualizações

1. Desenvolver e validar em branch dedicada (`npm run typecheck`, `npm test`, `npm run build:pages`).
2. Fazer merge limpo para `main` (sem `--force`).
3. Executar `git push origin main` e acompanhar a aba **Actions** no GitHub até a conclusão do workflow `Deploy to GitHub Pages`.
