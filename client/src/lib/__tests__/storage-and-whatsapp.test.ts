import { describe, expect, it, vi } from "vitest";
import { initialPortfolio } from "../../data/portfolio";
import { calculateAll } from "../calculator";
import {
  MAX_CLOUD_BYTES,
  MAX_DOC_RAW_TEXT_CHARS,
  buildCloudWorkspaceEnvelope,
  mergeRemotePreservingLocalRawText,
} from "../firebase";
import type { WorkspaceData } from "../models";
import {
  MAX_BACKUP_FILE_BYTES,
  consumeBackupParseWarnings,
  emptyWorkspace,
  parseBackupFile,
  parseBackupFileDetailed,
  sanitizeWorkspace,
  sanitizeWorkspaceDetailed,
} from "../storage";
import { formatWhatsappHref, generateWhatsAppMessage } from "../whatsapp";

describe("storage hardening (sanitizeWorkspace & parseBackupFile)", () => {
  it("normalizes clients, units, simulations, and documents while dropping corrupted items", () => {
    const report = sanitizeWorkspaceDetailed({
      clients: [
        null,
        { id: "", name: "Sem ID" },
        {
          id: "c1",
          name: "Maria Silva",
          contactHistory: [
            { id: "h1", date: "2026-12-01", channel: "whatsapp", summary: "Enviou simulação" },
            { id: "h2", date: "2026-12-01", channel: "invalid_channel", summary: "Ruim" },
            null,
          ],
        },
        {
          id: "c2",
          name: "João",
          phone: 12345,
          notes: null,
          updatedAt: "invalid-date",
          contactHistory: "not-an-array",
        },
      ],
      portfolio: [
        { id: "u-bad-1", project: "Projeto" }, // missing typology
        { id: "u-bad-2", project: "Projeto", typology: "" }, // empty typology
        {
          id: "u1",
          project: "Trendy Cachambi",
          typology: "2Q c/ vaga",
          priceCents: Number.NaN,
          areaM2: 47,
        },
      ],
      simulations: [
        { id: "s-nan-year", actDate: { year: Number.NaN, month: 11 } },
        { id: "s-bad-month", actDate: { year: 2026, month: 13 } },
        {
          id: "s1",
          actDate: { year: 2026, month: 12 },
          annualFactor: 0,
          priceOverrideCents: Number.NaN,
          manualAmounts: {
            caixaMonthlyCents: 1200_00,
            caixaAnnualCents: { a1: 5000_00, bad: Number.NaN },
            directMonthlyCents: Number.POSITIVE_INFINITY,
          },
        },
      ],
      documents: [
        { id: "d-bad" },
        { id: "d1", name: "Tabela.pdf" },
      ],
    });

    expect(report.discardedCount).toBe(7);
    expect(report.warnings.length).toBeGreaterThan(0);

    const { workspace } = report;
    expect(workspace.clients).toHaveLength(2);
    expect(workspace.clients[0].phone).toBe("");
    expect(workspace.clients[0].notes).toBe("");
    expect(Number.isFinite(Date.parse(workspace.clients[0].updatedAt))).toBe(true);
    expect(workspace.clients[0].contactHistory).toHaveLength(1);
    expect(workspace.clients[1].phone).toBe("");
    expect(workspace.clients[1].notes).toBe("");
    expect(Number.isFinite(Date.parse(workspace.clients[1].updatedAt))).toBe(true);
    expect(workspace.clients[1].contactHistory).toBeUndefined();

    expect(workspace.portfolio).toHaveLength(1);
    expect(workspace.portfolio[0].priceCents).toBeUndefined();
    expect(workspace.portfolio[0].areaM2).toBe(47);

    expect(workspace.simulations).toHaveLength(1);
    expect(workspace.simulations[0].annualFactor).toBe(4);
    expect(workspace.simulations[0].priceOverrideCents).toBeNull();
    expect(workspace.simulations[0].financingLine).toBe("");
    expect(workspace.simulations[0].financingSystem).toBe("");
    expect(workspace.simulations[0].financingRate).toBe("");
    expect(workspace.simulations[0].financingNotes).toBe("");
    expect(workspace.simulations[0].manualAmounts).toEqual({
      caixaMonthlyCents: 1200_00,
      caixaAnnualCents: { a1: 5000_00 },
    });

    expect(workspace.documents).toHaveLength(1);
    expect(workspace.documents[0].rawText).toBe("");
    expect(workspace.documents[0].candidatePrices).toEqual([]);
  });

  it("blocks XSS mimeTypes on materials and malformed https:// driveLinks", () => {
    const clean = sanitizeWorkspace({
      clients: [],
      portfolio: [],
      simulations: [],
      documents: [],
      driveLinks: {
        booksUrl: "https://",
        tabelasUrl: "https://drive.google.com/drive/folders/tabelas",
        masterplansUrl: "javascript:alert(1)",
        videosUrl: "http://drive.google.com/insecure",
      },
      materials: [
        {
          id: "xss-html",
          name: "evil.html",
          category: "outros",
          projectKey: "Geral",
          storagePath: "local:xss-html",
          sizeBytes: 128,
          mimeType: "text/html",
          uploadedAt: "2026-12-01T10:00:00Z",
        },
        {
          id: "xss-svg",
          name: "evil.svg",
          category: "outros",
          projectKey: "Geral",
          storagePath: "local:xss-svg",
          sizeBytes: 128,
          mimeType: "image/svg+xml",
          uploadedAt: "2026-12-01T10:00:00Z",
        },
        {
          id: "bad-size",
          name: "neg.pdf",
          category: "books",
          projectKey: "Geral",
          storagePath: "local:bad-size",
          sizeBytes: -5,
          mimeType: "application/pdf",
          uploadedAt: "2026-12-01T10:00:00Z",
        },
        {
          id: "missing-date",
          name: "nodate.pdf",
          category: "books",
          projectKey: "Geral",
          storagePath: "local:missing-date",
          sizeBytes: 100,
          mimeType: "application/pdf",
        },
        {
          id: "ok-video",
          name: "tour.mp4",
          category: "videos",
          projectKey: "The Pier",
          storagePath: "users/u1/materials/videos/tour.mp4",
          sizeBytes: 1024,
          mimeType: "video/mp4",
          uploadedAt: "2026-12-01T10:00:00Z",
        },
        {
          id: "ok-pdf",
          name: "book.pdf",
          category: "books",
          projectKey: "The Pier",
          storagePath: "users/u1/materials/books/book.pdf",
          sizeBytes: 2048,
          mimeType: "application/pdf",
          uploadedAt: "2026-12-01T10:00:00Z",
        },
      ],
    });

    expect(clean.driveLinks).toEqual({
      tabelasUrl: "https://drive.google.com/drive/folders/tabelas",
    });
    expect(clean.materials?.map((m) => m.id)).toEqual(["ok-video", "ok-pdf"]);
  });

  it("allows safe PDF/image/video MIMEs and rejects text/html and SVG", async () => {
    const { isSafeMaterialMime } = await import("../storage");
    expect(isSafeMaterialMime("application/pdf")).toBe(true);
    expect(isSafeMaterialMime("image/jpeg")).toBe(true);
    expect(isSafeMaterialMime("image/png")).toBe(true);
    expect(isSafeMaterialMime("image/webp")).toBe(true);
    expect(isSafeMaterialMime("video/mp4")).toBe(true);
    expect(isSafeMaterialMime("video/webm")).toBe(true);
    expect(isSafeMaterialMime("text/html")).toBe(false);
    expect(isSafeMaterialMime("image/svg+xml")).toBe(false);
    expect(isSafeMaterialMime("application/javascript")).toBe(false);
  });

  it("rejects oversized backup files before calling file.text() and rejects invalid JSON/envelopes", async () => {
    const textSpy = vi.fn().mockResolvedValue("{}");
    const oversizedFile = {
      size: MAX_BACKUP_FILE_BYTES + 1,
      text: textSpy,
    } as unknown as File;

    await expect(parseBackupFile(oversizedFile)).rejects.toThrow("20 MB");
    expect(textSpy).not.toHaveBeenCalled();

    const invalidJsonFile = {
      size: 10,
      text: async () => "{not-valid-json",
    } as unknown as File;
    await expect(parseBackupFile(invalidJsonFile)).rejects.toThrow("JSON válido");

    const wrongKindFile = {
      size: 100,
      text: async () => JSON.stringify({ kind: "other", version: 1, workspace: emptyWorkspace() }),
    } as unknown as File;
    await expect(parseBackupFile(wrongKindFile)).rejects.toThrow("backup válido");

    const partialCorruptedBackup = {
      size: 500,
      text: async () =>
        JSON.stringify({
          kind: "cury-fluxo-backup",
          version: 1,
          workspace: {
            clients: [{ id: "c1", name: "Ana" }, { bad: true }],
            portfolio: [],
            simulations: [],
            documents: [],
          },
        }),
    } as unknown as File;

    const detailed = await parseBackupFileDetailed(partialCorruptedBackup);
    expect(detailed.summary.clients).toBe(1);
    expect(detailed.summary.discardedCount).toBe(1);
    expect(detailed.warnings.length).toBeGreaterThan(0);

    const compat = await parseBackupFile(partialCorruptedBackup);
    expect(compat.clients).toHaveLength(1);
    expect(consumeBackupParseWarnings().length).toBeGreaterThan(0);
    expect(consumeBackupParseWarnings()).toEqual([]);
  });
});

describe("firebase cloud envelope limit and rawText merge", () => {
  it("enforces 820 KB limit on the full { workspace, updatedAt } envelope", () => {
    expect(MAX_CLOUD_BYTES).toBe(820_000);
    const bigWorkspace: WorkspaceData = {
      ...emptyWorkspace(),
      clients: Array.from({ length: 1_500 }, (_, i) => ({
        id: `c-${i}`,
        name: `Cliente ${i}`,
        phone: "21999990000",
        incomeIndividualCents: null,
        incomeFamilyCents: null,
        incomeComposition: "",
        oldestBuyerAge: null,
        availableActCents: null,
        monthlyCapacityCents: null,
        annualCapacityCents: null,
        desiredTermMonths: null,
        fgtsBalanceCents: null,
        fgtsTimeYears: null,
        notes: "A".repeat(450),
        updatedAt: "2026-12-01T10:00:00Z",
      })),
    };

    expect(() => buildCloudWorkspaceEnvelope(bigWorkspace, "2026-12-01T10:00:00Z")).toThrow("820 KB");
  });

  it("preserves full local rawText when remote has truncated text with matching id and importedAt", () => {
    const fullText = "Linha de tabela oficial\n".repeat(700); // > 12_000 chars
    expect(fullText.length).toBeGreaterThan(MAX_DOC_RAW_TEXT_CHARS);

    const local: WorkspaceData = {
      ...emptyWorkspace(),
      documents: [
        {
          id: "doc-1",
          name: "Tabela.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1000,
          importedAt: "2026-12-01T10:00:00.000Z",
          tableDate: "2026-12-01",
          source: "Cury",
          rawText: fullText,
          note: "",
          status: "draft",
          candidatePrices: [],
        },
        {
          id: "doc-2",
          name: "Reimportado.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1000,
          importedAt: "2026-12-01T09:00:00.000Z",
          tableDate: "2026-12-01",
          source: "Cury",
          rawText: fullText,
          note: "",
          status: "draft",
          candidatePrices: [],
        },
      ],
    };

    const envelope = buildCloudWorkspaceEnvelope(local);
    const remote: WorkspaceData = {
      ...envelope.workspace,
      documents: [
        envelope.workspace.documents[0],
        {
          ...envelope.workspace.documents[1],
          importedAt: "2026-12-02T11:00:00.000Z", // different importedAt
        },
        {
          id: "doc-3",
          name: "TruncadoSemSufixo.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1000,
          importedAt: "2026-12-01T08:00:00.000Z",
          tableDate: "2026-12-01",
          source: "Cury",
          rawText: "X".repeat(MAX_DOC_RAW_TEXT_CHARS),
          note: "",
          status: "draft",
          candidatePrices: [],
        },
      ],
    };

    local.documents.push({
      id: "doc-3",
      name: "TruncadoSemSufixo.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      importedAt: "2026-12-01T08:00:00.000Z",
      tableDate: "2026-12-01",
      source: "Cury",
      rawText: "X".repeat(MAX_DOC_RAW_TEXT_CHARS + 500),
      note: "",
      status: "draft",
      candidatePrices: [],
    });

    const merged = mergeRemotePreservingLocalRawText(remote, local);
    expect(merged.documents[0].rawText).toBe(fullText);
    expect(merged.documents[1].rawText).not.toBe(fullText);
    expect(merged.documents[2].rawText).toBe("X".repeat(MAX_DOC_RAW_TEXT_CHARS + 500));
  });
});

describe("whatsapp formatting & sanitization", () => {
  it("formats wa.me hrefs correctly including DDD 55 (RS), leading zeros, and +55", () => {
    expect(formatWhatsappHref("55999990000", "Olá")).toBe("https://wa.me/5555999990000?text=Ol%C3%A1");
    expect(formatWhatsappHref("021999990000", "Oi")).toBe("https://wa.me/5521999990000?text=Oi");
    expect(formatWhatsappHref("+55 21 99999-0000", "Oi")).toBe("https://wa.me/5521999990000?text=Oi");
    expect(formatWhatsappHref("552133334444", "Oi")).toBe("https://wa.me/552133334444?text=Oi");
    expect(formatWhatsappHref("", "Oi")).toBe("https://wa.me/?text=Oi");
  });

  it("supports hideIncome option and sanitizes deliveryText, financingLine, and financingSystem", () => {
    const unit = initialPortfolio[0];
    const calculation = calculateAll({
      priceCents: 300_000_00,
      incomeCents: 10_000_00,
      financingAmountCents: 240_000_00,
      firstPriceInstallmentCents: 2_100_00,
      actDate: { year: 2026, month: 11 },
      deliveryDate: { year: 2029, month: 6 },
      monthlyCount: 30,
      annualPayments: [{ id: "a1", year: 2027, month: 12, amountCents: null }],
      annualFactor: 4,
      robustActCents: 15_000_00,
      availableActCents: 20_000_00,
      directPrePercent: 55,
      includeDirect: true,
      actualShortFlowConfirmed: false,
    });

    const baseCtx = {
      client: null,
      property: unit,
      priceCents: 300_000_00,
      deliveryDate: null,
      deliveryIsPremise: false,
      priceIsPremise: false,
      actDate: { year: 2026, month: 11 },
      deliveryText: "Entrega *2029*\nLinha injected",
      monthsCount: null,
      calculation,
      financingTermMonths: 360,
      financingLine: "MCMV\n_injeção_",
      financingSystem: "PRICE ~fake~",
      financingRate: "8%",
      firstPriceInstallmentCents: 2_100_00,
      incomeCents: 10_000_00,
      includeFGTSNote: false,
      mode: "ambas" as const,
    };

    const withIncome = generateWhatsAppMessage(baseCtx);
    expect(withIncome).toContain("Renda familiar:");
    expect(withIncome).toContain("% da renda");
    expect(withIncome).toContain("Entrega 2029 Linha injected");
    expect(withIncome).toContain("MCMV injeção · PRICE fake");

    const hiddenIncome = generateWhatsAppMessage(baseCtx, true);
    expect(hiddenIncome).not.toContain("Renda familiar:");
    expect(hiddenIncome).not.toContain("% da renda");

    const hiddenIncomeViaCtx = generateWhatsAppMessage({ ...baseCtx, hideIncome: true });
    expect(hiddenIncomeViaCtx).not.toContain("Renda familiar:");
    expect(hiddenIncomeViaCtx).not.toContain("% da renda");
  });
});
