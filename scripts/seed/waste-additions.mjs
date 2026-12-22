/**
 * Tipos de resíduo acrescentados ao catálogo inicial (plástico, vidro e metal).
 * Usado pelos dados de demonstração e por `pnpm run db:migrate`, que os junta a uma base já existente.
 * Sem peso médio: não há um valor fiável por unidade, por isso o peso vem de quem regista.
 */
export const WASTE_ADDITIONS = [
  {
    id: "40000000-0000-4000-8000-000000000004",
    name: "Papel",
    waste: { id: "50000000-0000-4000-8000-000000000010", name: "Papel e cartão", unit: "peso" }
  },
  {
    id: "40000000-0000-4000-8000-000000000005",
    name: "Beatas",
    waste: { id: "50000000-0000-4000-8000-000000000011", name: "Beata de cigarro", unit: "unit" }
  },
  {
    id: "40000000-0000-4000-8000-000000000006",
    name: "Redes de pesca",
    waste: { id: "50000000-0000-4000-8000-000000000012", name: "Rede de pesca", unit: "peso" }
  },
  {
    id: "40000000-0000-4000-8000-000000000007",
    name: "Outros",
    waste: { id: "50000000-0000-4000-8000-000000000013", name: "Outro resíduo", unit: "peso" }
  }
]
