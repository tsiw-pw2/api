// Permissões de cada rota por tipo de pessoa: eliminar a própria conta.
import { describe, it, before, after } from "node:test"
import { criarPapeis, rotasDe, verificarRota } from "../helpers/rotas.mjs"

describe("permissões: eliminar a própria conta", () => {
  let c
  before(async () => { c = await criarPapeis() })
  after(() => c.limpar())

  for (const rota of rotasDe("eliminar")) {
    it(`${rota.metodo.toUpperCase()} ${rota.caminho}`, () => verificarRota(c, rota))
  }
})
