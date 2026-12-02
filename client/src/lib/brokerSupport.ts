import type { BrokerFaqItem } from "./models";

export interface ChecklistItem {
  id: string;
  label: string;
  detail: string;
}

export const PRE_PROPOSAL_CHECKLIST: ChecklistItem[] = [
  {
    id: "mirror",
    label: "Espelho e tabela oficial conferidos",
    detail: "Confirme unidade disponível, andar/final e validade da tabela vigente antes de apresentar.",
  },
  {
    id: "delivery",
    label: "Data de entrega e prazo de mensais validados",
    detail: "Verifique mês/ano oficial das chaves para evitar fluxo curto ou cronograma divergente.",
  },
  {
    id: "gpm",
    label: "Simulação GPM/PRICE atualizada para o perfil",
    detail: "Projeções proporcionais são apenas referência; confirme financiamento, taxa e 1ª parcela no GPM.",
  },
  {
    id: "capacity",
    label: "Ato, mensais, anuais e evolução de obra alinhados",
    detail: "Valide se o cliente comporta entrada + mensais + juros de obra e despesas de documentação.",
  },
  {
    id: "disclaimer",
    label: "Aviso de estimativa preservado na saída",
    detail: "Nunca prometa aprovação bancária, subsídio, uso de FGTS ou reserva sem formalização oficial.",
  },
];

/** Base operacional própria e editável pelo corretor (redação original, uso interno). */
export const DEFAULT_BROKER_FAQ: BrokerFaqItem[] = [
  {
    id: "faq-mcmv-sbpe",
    category: "Crédito",
    question: "Qual a diferença prática entre MCMV e SBPE na simulação?",
    answer:
      "O MCMV possui faixas de renda, tetos de avaliação e condições próprias definidas pelo programa habitacional; o SBPE atende imóveis ou rendas fora desses limites com regras de mercado. O enquadramento efetivo depende sempre da análise bancária (GPM/Caixa).",
  },
  {
    id: "faq-fgts",
    category: "FGTS",
    question: "O FGTS reduz o valor do ato na entrada?",
    answer:
      "No fluxo do SimulC, o FGTS não é abatido automaticamente da entrada/ato. O eventual uso para amortização ou composição bancária depende dos requisitos vigentes do agente financeiro e da validação documental.",
  },
  {
    id: "faq-evolucao-obra",
    category: "Obra",
    question: "Como explicar a Evolução de Obra (Juros de Obra)?",
    answer:
      "No crédito associativo na planta, o banco cobra mensalmente encargos proporcionais ao avanço físico da obra após a assinatura do contrato bancário, em paralelo às parcelas com a construtora. Oriente o cliente a reservar folga no orçamento mensal.",
  },
  {
    id: "faq-documentacao",
    category: "Custos extras",
    question: "ITBI e RGI estão incluídos no valor da unidade?",
    answer:
      "Não. Despesas cartorárias e impostos (ITBI + RGI) são custos separados do preço do imóvel e variam conforme município, faixa de valor e eventuais campanhas promocionais de documentação. Confirme a regra vigente da campanha.",
  },
  {
    id: "faq-tabela-direta",
    category: "Fluxo",
    question: "Quando apresentar a Tabela Direta?",
    answer:
      "A Tabela Direta separa um percentual pré-chaves (ex.: 55%) e um saldo pós-chaves (ex.: 45%) direto com a construtora, sem depender de financiamento bancário imediato. Sempre confirme a elegibilidade e as condições de correção do pós-chaves na mesa.",
  },
  {
    id: "faq-espelho",
    category: "Operação",
    question: "O catálogo do SimulC garante disponibilidade da unidade?",
    answer:
      "Não. O catálogo do SimulC é uma base local de apoio à simulação. Preço, campanha, unidade exata e estoque precisam ser confirmados no espelho oficial antes de formalizar qualquer proposta.",
  },
];

export const buildGoogleMapsUrl = (address: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address.trim())}`;
