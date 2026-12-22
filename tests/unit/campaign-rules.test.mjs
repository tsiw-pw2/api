import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { hasCampaignStarted, isCampaignFull } from "../../utils/domain.utils.js"

describe("início da campanha (hora de Portugal continental)", () => {
  const at = (startDate, meetingTime, now) => hasCampaignStarted({ startDate, meetingTime }, new Date(now))

  it("no inverno a hora local é a UTC", () => {
    assert.equal(at("2027-01-15", "09:00:00", "2027-01-15T08:59:59Z"), false)
    assert.equal(at("2027-01-15", "09:00:00", "2027-01-15T09:00:00Z"), true)
  })

  it("no verão a hora local está uma hora à frente da UTC", () => {
    assert.equal(at("2027-07-15", "09:00:00", "2027-07-15T07:59:59Z"), false)
    assert.equal(at("2027-07-15", "09:00:00", "2027-07-15T08:00:00Z"), true)
  })

  it("sem hora de encontro começa à meia-noite", () => {
    assert.equal(at("2027-01-15", null, "2027-01-14T23:59:59Z"), false)
    assert.equal(at("2027-01-15", null, "2027-01-15T00:00:00Z"), true)
  })
})

it("vagas: sem limite nunca enche", () => {
  assert.equal(isCampaignFull({ vacancies: null }, 5000), false)
  assert.equal(isCampaignFull({ vacancies: 2 }, 1), false)
  assert.equal(isCampaignFull({ vacancies: 2 }, 2), true)
})
