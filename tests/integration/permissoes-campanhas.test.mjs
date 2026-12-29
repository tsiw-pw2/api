// Permissões de cada rota por tipo de pessoa: campanhas, inscrições, comentários, recolhas e fotografias.
import { describe, it, before, after } from "node:test"
import { criarPapeis, rotasDe, verificarRota } from "../helpers/rotas.mjs"

describe("permissões: campanhas, inscrições, comentários, recolhas e fotografias", () => {
  let c
  before(async () => { c = await criarPapeis() })
  after(() => c.limpar())

  for (const rota of rotasDe("campanhas")) {
    it(`${rota.metodo.toUpperCase()} ${rota.caminho}`, () => verificarRota(c, rota))
  }
})
