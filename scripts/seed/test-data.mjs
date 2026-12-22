/** Conteúdo dos dados de teste. As datas são em dias a contar de hoje. */
import { IDS } from "./ids.mjs"
import { WASTE_ADDITIONS } from "./waste-additions.mjs"

// Ids com bloco próprio (f1…), para nunca chocarem com os outros seeds nem com dados reais.
export const testId = (kind, n) => `f1000000-000${kind}-4000-8000-${String(n).padStart(12, "0")}`

// --- Contas ---

// Mais de 50, para a lista de inscritos ter segunda página.
export const VOLUNTEER_COUNT = 55

const FIRST_NAMES = ["Inês", "Tiago", "Beatriz", "Rui", "Mariana", "André", "Joana", "Pedro", "Leonor", "Miguel", "Sofia"]
const LAST_NAMES = ["Almeida", "Correia", "Fonseca", "Marques", "Teixeira"]

const user = (n, key, name, birthDate, extra = {}) => ({
  id: testId(1, n), key, name, email: `${key}@demo.pt`, birthDate, phone: null, isAdmin: false, isOrganizer: false, ...extra
})

const yearsAgo = (years) => `${new Date().getFullYear() - years}-01-01`

export const TEST_USERS = [
  ...Array.from({ length: VOLUNTEER_COUNT }, (_, i) =>
    user(i + 1, `teste${i + 1}`, `${FIRST_NAMES[i % 11]} ${LAST_NAMES[i % 5]}`, `${1980 + (i % 25)}-05-10`, {
      phone: `91${String(3000000 + i)}`
    })
  ),
  user(901, "menor", "Vasco Menor", yearsAgo(14)),
  user(902, "semdata", "Clara Sem Data", null),
  user(903, "organizador2", "Associação Costa Limpa", "1985-04-18", { isOrganizer: true, phone: "912000006" })
]

// --- Praias (sem campanha ativa: aparecem a cinzento no mapa) ---

const beach = (n, name, municipality, district, latitude, longitude, nutsCode) => ({
  id: testId(2, n), locationId: testId(3, n), name, municipality, district, latitude, longitude, nutsCode
})

export const TEST_BEACHES = [
  beach(1, "Praia de Moledo", "Caminha", "Viana do Castelo", 41.8495, -8.8665, "PT111"),
  beach(2, "Praia de Ofir", "Esposende", "Braga", 41.5155, -8.7885, "PT112"),
  beach(3, "Praia da Costa Nova", "Ílhavo", "Aveiro", 40.6135, -8.752, "PT191"),
  beach(4, "Praia de Mira", "Mira", "Coimbra", 40.4585, -8.8035, "PT192"),
  beach(5, "Praia da Claridade", "Figueira da Foz", "Coimbra", 40.1475, -8.868, "PT192"),
  beach(6, "Praia da Nazaré", "Nazaré", "Leiria", 39.601, -9.073, "PT1D1"),
  beach(7, "Praia dos Supertubos", "Peniche", "Leiria", 39.3455, -9.3635, "PT1D1"),
  beach(8, "Praia de Ribeira d'Ilhas", "Mafra", "Lisboa", 38.988, -9.4195, "PT1A0"),
  beach(9, "Praia de Carcavelos", "Cascais", "Lisboa", 38.6795, -9.336, "PT1A0"),
  beach(10, "Praia da Costa da Caparica", "Almada", "Setúbal", 38.6435, -9.24, "PT1B0"),
  beach(11, "Praia da Comporta", "Grândola", "Setúbal", 38.3805, -8.803, "PT1C1"),
  beach(12, "Praia de São Torpes", "Sines", "Setúbal", 37.925, -8.806, "PT1C1"),
  beach(13, "Praia da Zambujeira do Mar", "Odemira", "Beja", 37.5235, -8.7875, "PT1C1"),
  beach(14, "Praia da Arrifana", "Aljezur", "Faro", 37.294, -8.866, "PT150"),
  beach(15, "Meia Praia", "Lagos", "Faro", 37.1175, -8.65, "PT150"),
  beach(16, "Praia da Rocha", "Portimão", "Faro", 37.1165, -8.538, "PT150"),
  beach(17, "Praia da Falésia", "Albufeira", "Faro", 37.0855, -8.165, "PT150"),
  beach(18, "Praia de Monte Gordo", "Vila Real de Santo António", "Faro", 37.178, -7.451, "PT150"),
  beach(19, "Praia para eliminar", "Vila do Conde", "Porto", 41.365, -8.7585, "PT11A")
]

// --- Campanhas ---

const { praiaEspinho, praiaAzurara, praiaCodicheira, praiaMatosinhos } = IDS.beaches
const waste = Object.fromEntries(WASTE_ADDITIONS.map((t) => [t.name, t.waste.id]))

// Estado: 0 planeada, 1 inscrições abertas, 2 inscrições encerradas, 3 em progresso, 4 concluída, 5 cancelada.
const SCENARIOS = [
  {
    title: "Teste 01 · Inscrições abertas", start: 7, status: 1, vacancies: 30, others: 3,
    district: "aveiro", beaches: [praiaEspinho], meeting: "Entrada da praia, junto ao casino",
    description: "Traz luvas e água. Os sacos são dados no local."
  },
  {
    title: "Teste 02 · Última vaga", start: 10, status: 1, vacancies: 2, others: 1,
    district: "porto", beaches: [praiaMatosinhos], meeting: "Rotunda da Anémona", description: "Falta só uma pessoa."
  },
  {
    title: "Teste 03 · Sem vagas", start: 12, status: 1, vacancies: 2, others: 2,
    district: "porto", beaches: [praiaMatosinhos], meeting: "Rotunda da Anémona", description: "As vagas estão todas ocupadas."
  },
  {
    title: "Teste 04 · Inscrição por confirmar", start: 14, status: 1, vacancies: 20, others: 4, othersPending: 2, viewer: { status: 0 },
    district: "porto", beaches: [praiaCodicheira], meeting: "Parque de estacionamento da praia",
    description: "A inscrição do voluntário espera pela confirmação do organizador."
  },
  {
    title: "Teste 05 · A decorrer", start: -1, end: 30, status: 3, others: VOLUNTEER_COUNT, viewer: { status: 1 },
    district: "porto", beaches: [praiaAzurara, praiaCodicheira], meeting: "Bar da praia da Azurara",
    description: "Campanha para testar a presença e o registo de recolhas.",
    collections: [
      [0, IDS.wastes.bottlePet, 120, 3.4],
      [0, IDS.wastes.glassBottle, 14, null],
      [1, waste["Beatas"], 300, 0.06],
      [1, waste["Redes de pesca"], 1, 12.5]
    ]
  },
  {
    title: "Teste 06 · Já começou", start: -1, end: 5, status: 1, others: 2,
    district: "aveiro", beaches: [praiaEspinho], meeting: "Entrada da praia", description: "Começou ontem com as inscrições ainda abertas."
  },
  {
    title: "Teste 07 · Planeada", start: 40, status: 0, others: 0,
    district: "porto", beaches: [praiaMatosinhos], meeting: "Mercado de Matosinhos", description: "As inscrições ainda não abriram."
  },
  {
    title: "Teste 08 · Cancelada", start: 20, status: 5, others: 3, viewer: { status: 1 },
    district: "aveiro", beaches: [praiaEspinho], meeting: "Entrada da praia", description: "Cancelada por previsão de mau tempo."
  },
  {
    title: "Teste 09 · Concluída, com presença", start: -20, status: 4, others: 12, viewer: { status: 1, attendance: true }, comments: 12,
    district: "porto", beaches: [praiaAzurara, praiaMatosinhos], meeting: "Bar da praia da Azurara",
    description: "Conta para o impacto do voluntário e aceita comentários.",
    collections: [
      [0, IDS.wastes.bottlePet, 210, 5.2],
      [0, waste["Papel"], 1, 4],
      [1, IDS.wastes.canAluminium, 95, 1.6],
      [1, waste["Outros"], 3, 7.25]
    ]
  },
  {
    title: "Teste 10 · Concluída, com falta", start: -35, status: 4, others: 6, viewer: { status: 1, attendance: false },
    district: "porto", beaches: [praiaCodicheira], meeting: "Parque de estacionamento da praia", description: "Não conta para o impacto do voluntário.",
    collections: [[0, IDS.wastes.glassBottle, 40, 15]]
  },
  {
    title: "Teste 11 · De outro organizador", start: 9, status: 1, vacancies: 15, others: 5, organizer: "organizador2",
    district: "porto", beaches: [praiaAzurara], meeting: "Marginal", description: "O organizador principal não a pode alterar."
  }
]

// Campanhas antigas, para as listas e o histórico terem mais do que uma página e o painel ter vários meses.
const HISTORY_BEACHES = [[praiaEspinho, "aveiro"], [praiaAzurara, "porto"], [praiaCodicheira, "porto"], [praiaMatosinhos, "porto"]]
const HISTORY = Array.from({ length: 18 }, (_, i) => {
  const [beachId, district] = HISTORY_BEACHES[i % 4]
  return {
    title: `Limpeza anterior ${String(i + 1).padStart(2, "0")}`, start: -50 - i * 9, status: 4, others: 4 + (i % 6),
    viewer: { status: 1, attendance: i % 3 !== 2 }, district, beaches: [beachId], meeting: "Entrada da praia", description: null,
    collections: [
      [0, IDS.wastes.bottlePet, 40 + i * 5, Math.round((1 + i * 0.13) * 1000) / 1000],
      [0, waste["Papel"], 1, 2 + (i % 4)]
    ]
  }
})

export const TEST_CAMPAIGNS = [...SCENARIOS, ...HISTORY].map((c, i) => ({ id: testId(4, i + 1), ...c }))

export const TEST_COMMENTS = [
  "Boa organização no ponto de encontro. Em duas horas limpámos toda a zona do passadiço.",
  "Encontrámos muitas tampas junto às dunas. Vale a pena repetir na primavera.",
  "Os contentores do parque ficaram cheios. Da próxima vez convém pedir mais um.",
  "Havia sacos e luvas para toda a gente.",
  "Gostei de ver famílias a participar.",
  "Sugiro começar mais cedo, antes da maré alta."
]
