// Permissões de cada rota por tipo de pessoa: praias, resíduos, painel e pedidos para organizar.
import { describe, it, before, after } from "node:test"
import { criarPapeis, rotasDe, verificarRota } from "../helpers/rotas.mjs"

describe("permissões: praias, resíduos, painel e pedidos para organizar", () => {
  let c
  before(async () => { c = await criarPapeis() })
  after(() => c.limpar())

  for (const rota of rotasDe("catalogo")) {
    it(`${rota.metodo.toUpperCase()} ${rota.caminho}`, () => verificarRota(c, rota))
  }
})
