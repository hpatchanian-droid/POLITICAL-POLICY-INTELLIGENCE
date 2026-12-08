import { describe, expect, it } from "vitest";
import { normalizeFederalStatus, normalizeQuebecStage } from "@/lib/legislation/status";

describe("normalizeFederalStatus", () => {
  const house = (statusName: string, extra: Partial<Parameters<typeof normalizeFederalStatus>[0]> = {}) =>
    normalizeFederalStatus({ statusName, isHouseBill: true, isSessionOngoing: true, ...extra });

  it("only reports Royal Assent when the source says so", () => {
    expect(house("Royal assent received")).toBe("royal_assent");
    expect(house("At third reading in the Senate", { receivedRoyalAssent: true })).toBe("royal_assent");
    expect(house("Awaiting royal assent")).toBe("passed");
  });

  it("never treats Royal Assent as in force", () => {
    expect(house("Royal assent received")).not.toBe("in_force");
  });

  it("maps stages in the originating chamber", () => {
    expect(house("At second reading in the House of Commons")).toBe("introduced");
    expect(house("At consideration in committee in the House of Commons")).toBe("in_committee");
    expect(house("At report stage in the House of Commons")).toBe("under_consideration");
  });

  it("recognizes passage to the other chamber for both House and Senate bills", () => {
    expect(house("At second reading in the Senate")).toBe("passed_one_chamber");
    expect(normalizeFederalStatus({ statusName: "At second reading in the House of Commons", isHouseBill: false, isSessionOngoing: true })).toBe("passed_one_chamber");
  });

  it("marks bills from a prorogued/dissolved session as died on the order paper", () => {
    expect(house("At second reading in the House of Commons", { isSessionOngoing: false })).toBe("died_on_order_paper");
  });

  it("handles terminal and special statuses", () => {
    expect(house("Defeated at second reading in the House of Commons")).toBe("defeated");
    expect(house("Bill not proceeded with")).toBe("not_proceeded");
    expect(house("Outside the Order of Precedence")).toBe("outside_order_of_precedence");
  });

  it("defaults unknown wording to under consideration, never to passed", () => {
    expect(house("Some new wording we have never seen")).toBe("under_consideration");
  });
});

describe("normalizeQuebecStage", () => {
  it.each([
    ["Sanction", "royal_assent"],
    ["Adoption", "passed"],
    ["Prise en considération du rapport de commission", "under_consideration"],
    ["Étude détaillée en commission", "under_consideration"],
    ["Adoption du principe", "in_committee"],
    ["Consultations particulières", "introduced"],
    ["Présentation", "introduced"],
  ])("%s → %s", (stage, expected) => {
    expect(normalizeQuebecStage(stage)).toBe(expected);
  });
});
