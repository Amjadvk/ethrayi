import { describe, expect, it } from "vitest";
import { EMPTY, makeBackup, mergeBackup, parseBackup } from "../src/shared/backup";

const person = (id: string, name: string) => ({ id, name, colorIndex: 0 });

describe("on-phone backups", () => {
  it("round-trips through a file", () => {
    const data = { ...EMPTY, people: [person("p1", "Sanu")], me: "p1" };
    const restored = parseBackup(JSON.stringify(makeBackup(data)));
    expect(restored.people).toEqual(data.people);
    expect(restored.me).toBe("p1");
  });

  it("rejects files that aren't backups", () => {
    expect(() => parseBackup("not json")).toThrow("isn't an Ethrayi backup");
    expect(() => parseBackup(JSON.stringify({ app: "other", people: [] }))).toThrow("isn't an Ethrayi backup");
  });

  it("merges by id without losing anything, and keeps who 'you' are", () => {
    const here = { ...EMPTY, people: [person("p1", "Sanu"), person("p2", "Najim")], me: "p1" };
    const backup = makeBackup({ ...EMPTY, people: [person("p2", "Najim K"), person("p3", "Divin")], me: "p9" });
    const merged = mergeBackup(here, backup);
    expect(merged.people.map((p) => p.name)).toEqual(["Sanu", "Najim K", "Divin"]);
    expect(merged.me).toBe("p1");
  });
});
