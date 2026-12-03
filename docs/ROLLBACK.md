# Guia de Rollback — SimulC

Este documento descreve como restaurar a versão anterior preservada antes da release online (`SimulC 2.3`, commit `e3efe47`) ou reverter uma publicação sem reescrever histórico publicado.

---

## 1. Referências de Backup Preservadas

- **Branch de backup (local e `origin`):** `backup/pre-final-2026-12-03-e3efe47`
- **Tag anotada (local e `origin`):** `simulc-pre-final-2026-12-03-e3efe47`
- **Commit protegido:** `e3efe47`

## 2. Voltar Localmente para o Backup (sem perder histórico)

Para inspecionar ou criar uma nova branch a partir do ponto de backup:

```bash
git fetch origin --tags
git checkout -b recovery/from-backup simulc-pre-final-2026-12-03-e3efe47
```

## 3. Reverter a Branch `main` Publicada (Sem Reescrever Histórico)

Se uma alteração publicada na `main` apresentar regressão no GitHub Pages:

```bash
git checkout main
git pull origin main
git revert --no-commit <commit_ou_range_da_release>
git commit -m "revert: rollback release para estado anterior"
git push origin main
```

O `push` para `main` acionará automaticamente o workflow `.github/workflows/pages.yml` e republicará a versão revertida no GitHub Pages.

> **Importante:** Nunca use `git push --force` na `main` nem remova as referências `backup/pre-final-2026-12-03-e3efe47` e `simulc-pre-final-2026-12-03-e3efe47`.
