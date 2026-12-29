// Permissões de cada rota por tipo de pessoa: índice, sessões e contas.
import { describe, it, before, after } from "node:test"
import { criarPapeis, rotasDe, verificarRota } from "../helpers/rotas.mjs"

describe("permissões: índice, sessões e contas", () => {
  let c
  before(async () => { c = await criarPapeis() })
  after(() => c.limpar())

  for (const rota of rotasDe("contas")) {
    it(`${rota.metodo.toUpperCase()} ${rota.caminho}`, () => verificarRota(c, rota))
  }
})
