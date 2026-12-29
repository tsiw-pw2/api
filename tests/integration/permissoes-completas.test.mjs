// Nenhuma rota fica sem teste de permissões: compara a tabela com as rotas que a API tem mesmo.
import { it } from "node:test"
import assert from "node:assert/strict"
import { ROTAS } from "../helpers/rotas.mjs"

const FICHEIROS = {
  "": "index", "/sessions": "sessions.routes", "/users": "users.routes", "/beaches": "beaches.routes", "/campaigns": "campaigns.routes",
  "/dashboards": "dashboard.routes", "/waste-categories": "waste-categories.routes", "/waste-items": "waste-items.routes",
  "/organizer-requests": "organizer-requests.routes", "/password-resets": "password-resets.routes"
}
const semBarraFinal = (caminho) => caminho.replace(/(.)\/$/, "$1")

it("todas as rotas estão na tabela de permissões, e só essas", async () => {
  const existentes = []
  for (const [base, ficheiro] of Object.entries(FICHEIROS)) {
    const { default: router } = await import(`../../routes/${ficheiro}.js`)
    for (const { route } of router.stack.filter((camada) => camada.route)) {
      for (const metodo of Object.keys(route.methods)) existentes.push(`${metodo} ${semBarraFinal(base + route.path)}`)
    }
  }
  assert.deepEqual(ROTAS.map((r) => `${r.metodo} ${semBarraFinal(r.caminho)}`).sort(), existentes.sort())
})
