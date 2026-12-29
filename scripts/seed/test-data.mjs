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
  user(901, "menor", "Vasco Pires", yearsAgo(14)),
  user(902, "semdata", "Clara Nogueira", null),
  user(903, "organizador2", "Associação Costa Limpa", "1985-04-18", { isOrganizer: true, phone: "912000006" }),
  user(904, "amanha", "Marta Lopes", "1996-03-02", { phone: "913000101" }),
  user(905, "resultado", "Diogo Ramos", "1999-08-21", { phone: "913000102" }),
  user(906, "novo", "Rita Salgado", "2001-11-14"),
  user(907, "falta", "Bruno Seixas", "1993-06-30", { phone: "913000103" }),
  user(908, "cancelada", "Helena Prata", "1988-01-25"),
  user(909, "bloqueado", "Nuno Farinha", "1990-09-09", { isBlocked: true, blockedReason: "Faltaste a 3 limpezas sem avisar." }),
  user(910, "pedido", "Rui Matos", "1987-12-05", { phone: "913000104" }),
  user(911, "pedido2", "Carla Antunes", "1979-02-17", { phone: "913000105" }),
  user(912, "recusado", "Paulo Neves", "1994-07-07")
]

// Pedidos para organizar: 0 à espera, 2 recusado.
export const TEST_REQUESTS = [
  { id: testId(5, 1), user: "pedido", groupName: "Grupo Onda Nova", municipality: "Matosinhos", status: 0, reason: "Limpamos a praia todos os meses e queremos que mais gente se junte." },
  { id: testId(5, 2), user: "pedido2", groupName: "Escola Secundária do Mar", municipality: "Vila do Conde", status: 0, reason: "Queremos levar as turmas do 10.º ano a limpar a praia uma vez por período." },
  { id: testId(5, 3), user: "recusado", groupName: "Amigos do Areal", municipality: "Espinho", status: 2, reason: "Gosto de praia." }
]

// --- Praias (as que não têm campanha ativa aparecem a cinzento no mapa) ---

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
  beach(19, "Praia para eliminar", "Vila do Conde", "Porto", 41.365, -8.7585, "PT11A"),
  // Muito perto umas das outras: no mapa juntam-se numa bola até se aproximar.
  beach(20, "Praia de Leça da Palmeira", "Matosinhos", "Porto", 41.1916, -8.7082, "PT11A"),
  beach(21, "Praia do Homem do Leme", "Porto", "Porto", 41.1604, -8.6876, "PT11A"),
  beach(22, "Praia de Gondarém", "Porto", "Porto", 41.1556, -8.6836, "PT11A"),
  beach(23, "Praia dos Ingleses", "Porto", "Porto", 41.1518, -8.6793, "PT11A"),
  beach(24, "Praia do Carneiro", "Porto", "Porto", 41.1486, -8.6765, "PT11A"),
  beach(25, "Praia de Lavadores", "Vila Nova de Gaia", "Porto", 41.1289, -8.6687, "PT11A"),
  beach(26, "Praia de Salgueiros", "Vila Nova de Gaia", "Porto", 41.1209, -8.6664, "PT11A"),
  beach(27, "Praia da Madalena", "Vila Nova de Gaia", "Porto", 41.1072, -8.6602, "PT11A"),
  beach(28, "Praia de Miramar", "Vila Nova de Gaia", "Porto", 41.0671, -8.6573, "PT11A"),
  beach(29, "Praia da Memória", "Matosinhos", "Porto", 41.2301, -8.7212, "PT11A"),
  beach(30, "Praia de Angeiras", "Matosinhos", "Porto", 41.2622, -8.7272, "PT11A"),
  beach(31, "Praia de Mindelo", "Vila do Conde", "Porto", 41.3107, -8.7402, "PT11A")
]

// --- Campanhas ---

const { praiaEspinho, praiaAzurara, praiaCodicheira, praiaMatosinhos } = IDS.beaches
const waste = Object.fromEntries(WASTE_ADDITIONS.map((t) => [t.name, t.waste.id]))

const PET = IDS.wastes.bottlePet
const GLASS = IDS.wastes.glassBottle
const CAN = IDS.wastes.canAluminium
const PAPER = waste["Papel"]
const BUTTS = waste["Beatas"]
const NETS = waste["Redes de pesca"]
const OTHER = waste["Outros"]
const beachId = (n) => testId(2, n)
const present = { status: 1, attendance: true }
const absent = { status: 1, attendance: false }
const enrolled = { status: 1 }

/*
 * Cada cenário: `people` são contas com nome (ver credenciais.txt); `others` são teste1, teste2, …, dos quais
 * os primeiros `attended` estiveram presentes. `collections`: [índice da praia, resíduo, quantidade, quilos].
 * Estado: 0 planeada, 1 inscrições abertas, 2 inscrições encerradas, 3 em progresso, 4 concluída, 5 cancelada.
 */
const SCENARIOS = [
  // --- Hoje e amanhã ---
  {
    // Dura vários dias para continuar "a decorrer" se o teste não for feito no dia em que se corre o script.
    title: "Limpeza de inverno na Azurara", start: -1, end: 21, time: "08:30", endTime: "19:00", status: 3, vacancies: 40, others: 28, attended: 17,
    people: { voluntario: enrolled, teste40: { status: 0 } },
    district: "porto", beaches: [praiaAzurara, praiaCodicheira], meeting: "Bar da praia", bring: "Luvas,Água,Botas",
    description: "Vamos do passadiço até à foz do Ave. Os sacos e as pinças são dados no local.",
    collections: [[0, PET, 120, 21.5], [0, GLASS, 14, 6], [0, CAN, 90, 3.5], [1, BUTTS, 700, 1.5], [1, NETS, 1, 12.5]]
  },
  {
    title: "Manhã no Homem do Leme", start: 1, time: "09:30", endTime: "12:30", status: 1, vacancies: 30, others: 21, people: { amanha: enrolled },
    district: "porto", beaches: [beachId(21)], meeting: "Junto à estátua", bring: "Luvas,Chapéu,Água", description: "Uma manhã curta, boa para quem vem pela primeira vez."
  },
  // --- Acabadas de fechar ---
  {
    title: "Limpeza de dezembro em Matosinhos", start: -1, time: "09:30", endTime: "12:30", status: 4, vacancies: 40, others: 31, attended: 27, comments: 8,
    people: { resultado: present, falta: { status: 1 } },
    district: "porto", beaches: [praiaMatosinhos], meeting: "Junto à Anémona", bring: "Luvas,Água", description: "Depois do temporal ficou muito plástico no areal.",
    collections: [[0, PET, 610, 46], [0, NETS, 3, 14], [0, GLASS, 34, 11], [0, CAN, 210, 8], [0, BUTTS, 2300, 5]]
  },
  {
    title: "Tarde na Praia da Memória", start: -3, time: "14:30", endTime: "17:00", status: 4, others: 9, attended: 8, people: { voluntario: present },
    district: "porto", beaches: [beachId(29)], meeting: "Obelisco da Memória", description: "Os pesos desta limpeza ainda não foram registados."
  },
  // --- Inscrições abertas ---
  {
    title: "Limpeza em Leça da Palmeira", start: 4, time: "10:00", endTime: "13:00", status: 1, vacancies: 25, others: 9,
    district: "porto", beaches: [beachId(20)], meeting: "Farol da Boa Nova", bring: "Luvas,Chapéu,Água,Protetor solar", description: "Zona de rochas: traz calçado que se possa molhar."
  },
  {
    title: "Foz limpa", start: 6, time: "09:00", endTime: "11:30", status: 1, vacancies: 20, others: 19,
    district: "porto", beaches: [beachId(23)], meeting: "Esplanada dos Ingleses", bring: "Luvas,Água", description: "Falta só uma pessoa."
  },
  {
    title: "Ano novo no Carneiro", start: 12, time: "10:00", endTime: "12:00", status: 1, vacancies: 15, others: 15,
    district: "porto", beaches: [beachId(24)], meeting: "Forte de São João", bring: "Luvas", description: "As vagas estão todas ocupadas."
  },
  {
    title: "Gaia pela areia", start: 7, time: "09:30", endTime: "13:00", status: 1, vacancies: 60, others: 24,
    district: "porto", beaches: [beachId(25), beachId(26), beachId(27)], meeting: "Capela de Lavadores", bring: "Luvas,Chapéu,Água,Botas",
    description: "Três praias seguidas a pé, cerca de quatro quilómetros."
  },
  {
    title: "Limpeza em Miramar", start: 13, time: "10:00", endTime: "12:30", status: 1, others: 4,
    district: "porto", beaches: [beachId(28)], meeting: "Capela do Senhor da Pedra", description: "Sem limite de vagas."
  },
  {
    title: "Limpeza de janeiro em Matosinhos", start: 18, time: "09:30", endTime: "12:30", status: 1, vacancies: 40, others: 11, people: { voluntario: { status: 0 } },
    district: "porto", beaches: [praiaMatosinhos], meeting: "Junto à Anémona", bring: "Luvas,Água", description: "A inscrição do voluntário principal espera pela confirmação de quem organiza."
  },
  {
    title: "Matosinhos ao fim da tarde", start: 25, time: "16:00", endTime: "18:00", status: 1, vacancies: 20, others: 2,
    district: "porto", beaches: [praiaMatosinhos], meeting: "Mercado de Matosinhos", description: "Segunda campanha na mesma praia."
  },
  {
    title: "Grande limpeza da Caparica", start: 16, time: "09:00", endTime: "14:00", status: 1, vacancies: 120, others: VOLUNTEER_COUNT,
    district: "setubal", beaches: [beachId(10)], meeting: "Praça da Liberdade", bring: "Luvas,Chapéu,Água,Protetor solar", description: "A maior do ano, com mais de cinquenta pessoas inscritas."
  },
  {
    title: "Dunas da Costa Nova", start: 9, time: "10:00", endTime: "12:30", status: 1, vacancies: 30, others: 5, organizer: "organizador2",
    district: "aveiro", beaches: [beachId(3)], meeting: "Palheiros", bring: "Luvas,Botas", description: "Organizada por outro grupo: a conta organizador não a pode alterar."
  },
  {
    title: "Falésia sem plástico", start: 20, time: "09:00", endTime: "12:00", status: 1, vacancies: 35, others: 14, organizer: "organizador2",
    district: "faro", beaches: [beachId(17)], meeting: "Escadas dos Olhos de Água", bring: "Luvas,Chapéu,Água", description: "Cuidado com a base da arriba."
  },
  // --- Outros estados ---
  {
    title: "Limpeza em Espinho", start: -1, end: 5, time: "09:00", endTime: "18:00", status: 1, others: 6,
    district: "aveiro", beaches: [praiaEspinho], meeting: "Junto ao casino", description: "Começou ontem com as inscrições ainda abertas: já não aceita pessoas."
  },
  {
    title: "Primavera em Mindelo", start: 80, time: "10:00", endTime: "13:00", status: 0, others: 0,
    district: "porto", beaches: [beachId(31)], meeting: "Reserva Ornitológica", description: "Ainda estamos a acertar os pormenores, mas já te podes inscrever."
  },
  {
    title: "Limpeza em Angeiras", start: 3, time: "09:30", endTime: "12:30", status: 5, others: 12, people: { cancelada: enrolled },
    district: "porto", beaches: [beachId(30)], meeting: "Lota de Angeiras", description: "Cancelada por aviso de agitação marítima."
  },
  // Faltas da conta bloqueada
  ...[-30, -44, -58].map((start, i) => ({
    title: ["Manhã em Lavadores", "Salgueiros sem lixo", "Madalena a pé"][i], start, time: "10:00", endTime: "12:30", status: 4, others: 12, attended: 11, people: { bloqueado: absent },
    district: "porto", beaches: [beachId(25 + i)], meeting: "Entrada da praia", description: null,
    collections: [[0, PET, 90, 9.5 + i * 2], [0, OTHER, 5, 4]]
  }))
]

// Limpezas anteriores, para o impacto, o histórico, o painel e as listas terem vários meses e mais do que uma página.
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
const HISTORY_BEACHES = [
  [praiaMatosinhos, "porto", "Matosinhos"], [praiaEspinho, "aveiro", "Espinho"], [praiaAzurara, "porto", "Azurara"], [praiaCodicheira, "porto", "Codicheira"], [beachId(20), "porto", "Leça"]
]
const monthOf = (days) => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return MONTHS[date.getMonth()]
}
const HISTORY = Array.from({ length: 20 }, (_, i) => {
  const [id, district, place] = HISTORY_BEACHES[i % 5]
  const start = -17 - i * 11
  const others = 10 + ((i * 7) % 24)
  return {
    title: `Limpeza de ${monthOf(start)} em ${place}`, start, time: "09:30", endTime: "12:30", status: 4, others, attended: others - (i % 4),
    organizer: i % 6 === 5 ? "organizador2" : undefined,
    // A conta principal esteve em metade, faltou a duas; as outras têm um percurso mais curto.
    people: {
      ...(i % 2 === 0 ? { voluntario: i === 8 || i === 14 ? absent : present } : {}),
      ...(i < 6 && i % 3 === 0 ? { resultado: present } : {}),
      ...(i < 8 && i % 4 === 1 ? { pedido: present } : {}),
      ...(i === 2 ? { pedido2: present, amanha: present } : {})
    },
    district, beaches: [id], meeting: "Entrada da praia", bring: "Luvas,Água", description: null, comments: i % 5 === 0 ? 12 : 0,
    collections: [
      [0, PET, 180 + i * 12, 14 + ((i * 5) % 23)],
      [0, GLASS, 12 + i, 3 + ((i * 3) % 8)],
      [0, CAN, 60 + i * 4, 1.5 + (i % 5)],
      ...(i % 2 ? [[0, PAPER, 4, 1 + (i % 3)]] : [[0, NETS, 2, 6 + ((i * 4) % 15)]]),
      [0, BUTTS, 500 + i * 40, 0.8 + (i % 4) * 0.4]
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
