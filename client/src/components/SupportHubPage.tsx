import { useMemo, useState } from "react";
import {
  BookOpenCheck,
  Check,
  ClipboardCheck,
  ExternalLink,
  HelpCircle,
  Lock,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { BrokerFaqItem, BrokerStandItem, WorkspaceData } from "../lib/models";
import type { AppToast } from "../pages/Home";
import { buildGoogleMapsUrl, DEFAULT_BROKER_FAQ, PRE_PROPOSAL_CHECKLIST } from "../lib/brokerSupport";
import { createId } from "../lib/storage";

interface Props {
  workspace: WorkspaceData;
  setWorkspace: Dispatch<SetStateAction<WorkspaceData>>;
  onNotify: (toast: AppToast) => void;
}

type SupportTab = "checklist" | "faq" | "stands";

export default function SupportHubPage({ workspace, setWorkspace, onNotify }: Props) {
  const [tab, setTab] = useState<SupportTab>("checklist");
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [faqQuery, setFaqQuery] = useState("");
  const [standQuery, setStandQuery] = useState("");

  const [newFaqCategory, setNewFaqCategory] = useState("Atendimento");
  const [newFaqQuestion, setNewFaqQuestion] = useState("");
  const [newFaqAnswer, setNewFaqAnswer] = useState("");

  const [newStandName, setNewStandName] = useState("");
  const [newStandRegion, setNewStandRegion] = useState("Porto Maravilha / Centro");
  const [newStandAddress, setNewStandAddress] = useState("");
  const [newStandNotes, setNewStandNotes] = useState("");

  const faqItems: BrokerFaqItem[] = workspace.faq ?? DEFAULT_BROKER_FAQ;
  const stands: BrokerStandItem[] = workspace.stands ?? [];

  const completedCount = PRE_PROPOSAL_CHECKLIST.filter((item) => checkedIds[item.id]).length;

  const filteredFaq = useMemo(() => {
    const term = faqQuery.trim().toLocaleLowerCase("pt-BR");
    if (!term) return faqItems;
    return faqItems.filter((item) =>
      `${item.category} ${item.question} ${item.answer}`.toLocaleLowerCase("pt-BR").includes(term),
    );
  }, [faqItems, faqQuery]);

  const filteredStands = useMemo(() => {
    const term = standQuery.trim().toLocaleLowerCase("pt-BR");
    if (!term) return stands;
    return stands.filter((stand) =>
      `${stand.name} ${stand.region} ${stand.address} ${stand.notes ?? ""}`.toLocaleLowerCase("pt-BR").includes(term),
    );
  }, [stands, standQuery]);

  const addFaq = () => {
    if (!newFaqQuestion.trim() || !newFaqAnswer.trim()) return;
    const nextItem: BrokerFaqItem = {
      id: createId("faq"),
      category: newFaqCategory.trim() || "Geral",
      question: newFaqQuestion.trim(),
      answer: newFaqAnswer.trim(),
    };
    setWorkspace((current) => ({
      ...current,
      faq: [nextItem, ...(current.faq ?? DEFAULT_BROKER_FAQ)],
    }));
    setNewFaqQuestion("");
    setNewFaqAnswer("");
    onNotify({ kind: "success", text: "Pergunta adicionada ao seu FAQ interno." });
  };

  const removeFaq = (id: string) => {
    setWorkspace((current) => ({
      ...current,
      faq: (current.faq ?? DEFAULT_BROKER_FAQ).filter((item) => item.id !== id),
    }));
    onNotify({ kind: "info", text: "Item removido do FAQ interno." });
  };

  const resetFaqDefaults = () => {
    if (!window.confirm("Restaurar as perguntas padrão do FAQ interno? Itens personalizados serão substituídos.")) return;
    setWorkspace((current) => ({ ...current, faq: [...DEFAULT_BROKER_FAQ] }));
    onNotify({ kind: "info", text: "FAQ interno restaurado para a base padrão." });
  };

  const addStand = () => {
    if (!newStandName.trim() || !newStandAddress.trim()) return;
    const nextStand: BrokerStandItem = {
      id: createId("stand"),
      name: newStandName.trim(),
      region: newStandRegion.trim() || "Rio de Janeiro",
      address: newStandAddress.trim(),
      notes: newStandNotes.trim() || undefined,
    };
    setWorkspace((current) => ({
      ...current,
      stands: [nextStand, ...(current.stands ?? [])],
    }));
    setNewStandName("");
    setNewStandAddress("");
    setNewStandNotes("");
    onNotify({ kind: "success", text: `Stand "${nextStand.name}" salvo na sua agenda interna.` });
  };

  const removeStand = (id: string) => {
    setWorkspace((current) => ({
      ...current,
      stands: (current.stands ?? []).filter((item) => item.id !== id),
    }));
    onNotify({ kind: "info", text: "Stand removido." });
  };

  return (
    <div className="page-stack support-hub-page">
      <div className="page-heading page-heading-row">
        <div>
          <div className="eyebrow">APOIO CONTEXTUAL AO CORRETOR</div>
          <h1>Apoio interno</h1>
          <p>
            Checklist pré-proposta, FAQ rápido editável e sua lista própria de stands de atendimento — sempre isolados
            das saídas enviadas ao cliente.
          </p>
        </div>
      </div>

      <div className="catalog-caveat">
        <span className="caveat-stamp">
          <Lock size={14} />
        </span>
        <div>
          <strong>Espaço interno exclusivo do corretor.</strong>
          <p>
            Anotações, FAQ e stands cadastrados aqui ficam apenas no seu espaço de trabalho e nunca entram no Modo
            Apresentação, PDF A4, Card PNG ou mensagem de WhatsApp do cliente.
          </p>
        </div>
      </div>

      <div className="support-tabs" role="tablist" aria-label="Seções de apoio interno">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "checklist"}
          className={`status-pill-btn ${tab === "checklist" ? "active" : ""}`}
          onClick={() => setTab("checklist")}
        >
          <ClipboardCheck size={14} /> Checklist pré-proposta ({completedCount}/{PRE_PROPOSAL_CHECKLIST.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "faq"}
          className={`status-pill-btn ${tab === "faq" ? "active" : ""}`}
          onClick={() => setTab("faq")}
        >
          <HelpCircle size={14} /> FAQ rápido ({faqItems.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "stands"}
          className={`status-pill-btn ${tab === "stands" ? "active" : ""}`}
          onClick={() => setTab("stands")}
        >
          <MapPin size={14} /> Stands ({stands.length})
        </button>
      </div>

      {tab === "checklist" && (
        <section className="panel support-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">CONFERÊNCIA ANTES DE APRESENTAR</span>
              <h2>Checklist pré-proposta</h2>
            </div>
            {completedCount > 0 && (
              <button type="button" className="text-button" onClick={() => setCheckedIds({})}>
                <RotateCcw size={13} /> Limpar marcações
              </button>
            )}
          </div>
          <div className="support-checklist">
            {PRE_PROPOSAL_CHECKLIST.map((item) => (
              <label key={item.id} className={`support-check-card ${checkedIds[item.id] ? "done" : ""}`}>
                <input
                  type="checkbox"
                  checked={Boolean(checkedIds[item.id])}
                  onChange={(event) =>
                    setCheckedIds((current) => ({ ...current, [item.id]: event.target.checked }))
                  }
                />
                <div>
                  <strong>{item.label}</strong>
                  <p>{item.detail}</p>
                </div>
              </label>
            ))}
          </div>
        </section>
      )}

      {tab === "faq" && (
        <>
          <div className="catalog-toolbar panel">
            <div className="search-field catalog-search">
              <Search size={16} />
              <input
                value={faqQuery}
                onChange={(event) => setFaqQuery(event.target.value)}
                placeholder="Buscar objeção ou tema (ex.: FGTS, MCMV, ITBI, obra)…"
                aria-label="Buscar no FAQ interno"
              />
            </div>
            <button type="button" className="text-button" onClick={resetFaqDefaults}>
              <RotateCcw size={13} /> Restaurar padrão
            </button>
          </div>

          <div className="support-faq-list">
            {filteredFaq.map((item) => (
              <details className="panel support-faq-card" key={item.id}>
                <summary>
                  <span className="governance-pill tone-neutral">{item.category}</span>
                  <strong>{item.question}</strong>
                </summary>
                <div className="support-faq-body">
                  <p>{item.answer}</p>
                  <button
                    type="button"
                    className="text-button danger-text"
                    onClick={() => removeFaq(item.id)}
                  >
                    <Trash2 size={13} /> Remover
                  </button>
                </div>
              </details>
            ))}
          </div>

          <section className="panel support-form-panel">
            <div className="section-heading">
              <div>
                <span className="eyebrow">PERSONALIZAR REPERTÓRIO</span>
                <h2>Adicionar pergunta ao seu FAQ</h2>
              </div>
            </div>
            <div className="form-grid">
              <label className="form-field">
                <span>Categoria</span>
                <input
                  value={newFaqCategory}
                  onChange={(e) => setNewFaqCategory(e.target.value)}
                  placeholder="Ex.: Crédito, FGTS, Obra"
                />
              </label>
              <label className="form-field">
                <span>Pergunta / objeção *</span>
                <input
                  value={newFaqQuestion}
                  onChange={(e) => setNewFaqQuestion(e.target.value)}
                  placeholder="Ex.: Como funciona a composição de renda?"
                />
              </label>
              <label className="form-field span-2">
                <span>Resposta / roteiro de orientação *</span>
                <textarea
                  rows={3}
                  value={newFaqAnswer}
                  onChange={(e) => setNewFaqAnswer(e.target.value)}
                  placeholder="Escreva sua orientação objetiva (lembrando de confirmar sempre regras oficiais)."
                />
              </label>
            </div>
            <div className="form-footer">
              <span className="small-note">Salvo apenas no seu workspace local/privado.</span>
              <button
                type="button"
                className="button button-primary button-small"
                disabled={!newFaqQuestion.trim() || !newFaqAnswer.trim()}
                onClick={addFaq}
              >
                <Plus size={14} /> Adicionar ao FAQ
              </button>
            </div>
          </section>
        </>
      )}

      {tab === "stands" && (
        <>
          <div className="catalog-toolbar panel">
            <div className="search-field catalog-search">
              <Search size={16} />
              <input
                value={standQuery}
                onChange={(event) => setStandQuery(event.target.value)}
                placeholder="Buscar stand por nome, região ou endereço…"
                aria-label="Buscar stands"
              />
            </div>
            <span className="result-count">{filteredStands.length} stand(s)</span>
          </div>

          {filteredStands.length > 0 ? (
            <div className="support-stands-grid">
              {filteredStands.map((stand) => (
                <article className="panel support-stand-card" key={stand.id}>
                  <div className="support-stand-top">
                    <span className="governance-pill tone-neutral">{stand.region}</span>
                    <button
                      type="button"
                      className="icon-button danger-quiet"
                      aria-label={`Remover stand ${stand.name}`}
                      onClick={() => removeStand(stand.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <h3>{stand.name}</h3>
                  <p className="support-stand-address">
                    <MapPin size={13} /> {stand.address}
                  </p>
                  {stand.notes && <p className="small-note">{stand.notes}</p>}
                  <a
                    className="button button-quiet button-small"
                    href={buildGoogleMapsUrl(stand.address)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Abrir no Google Maps <ExternalLink size={13} />
                  </a>
                </article>
              ))}
            </div>
          ) : (
            <section className="panel catalog-empty">
              <BookOpenCheck size={20} />
              <p>Nenhum stand cadastrado ainda. Adicione abaixo os endereços dos stands que você atende.</p>
            </section>
          )}

          <section className="panel support-form-panel">
            <div className="section-heading">
              <div>
                <span className="eyebrow">AGENDA DE STANDS</span>
                <h2>Cadastrar stand de atendimento</h2>
              </div>
            </div>
            <div className="form-grid">
              <label className="form-field">
                <span>Nome do stand *</span>
                <input
                  value={newStandName}
                  onChange={(e) => setNewStandName(e.target.value)}
                  placeholder="Ex.: Stand Porto Maravilha"
                />
              </label>
              <label className="form-field">
                <span>Região</span>
                <input
                  value={newStandRegion}
                  onChange={(e) => setNewStandRegion(e.target.value)}
                  placeholder="Ex.: Porto/Centro, Zona Norte, Niterói"
                />
              </label>
              <label className="form-field span-2">
                <span>Endereço completo *</span>
                <input
                  value={newStandAddress}
                  onChange={(e) => setNewStandAddress(e.target.value)}
                  placeholder="Rua, número, bairro, cidade - RJ"
                />
              </label>
              <label className="form-field span-2">
                <span>Observações (horário, referência, projetos vinculados)</span>
                <input
                  value={newStandNotes}
                  onChange={(e) => setNewStandNotes(e.target.value)}
                  placeholder="Ex.: Decorado 2Q disponível · estacionamento no local"
                />
              </label>
            </div>
            <div className="form-footer">
              <span className="small-note">Salvo no seu workspace privado para abrir no mapa durante o atendimento.</span>
              <button
                type="button"
                className="button button-primary button-small"
                disabled={!newStandName.trim() || !newStandAddress.trim()}
                onClick={addStand}
              >
                <Check size={14} /> Salvar stand
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
