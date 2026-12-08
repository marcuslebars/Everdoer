import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Claude's structured outputs (`output_config.format`) reject numeric and length limits in the
 * JSON schema with a 400 for the whole request: "For 'integer' type, properties maximum, minimum
 * are not supported". That silently broke call reviews, lead analysis and the catalog import.
 * Limits belong in the field descriptions and in the zod schema that parses the reply.
 */
const AI_DIR = path.resolve(__dirname, "../server/ai");
const BANNED = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "maxItems"];

describe("structured-output JSON schemas", () => {
  const files = readdirSync(AI_DIR).filter((name) => name.endsWith(".ts") && readFileSync(path.join(AI_DIR, name), "utf8").includes("output_config"));

  it("finds the modules that use structured outputs", () => {
    expect(files.length).toBeGreaterThan(3);
  });

  it.each(files)("%s uses no keyword the API rejects", (name) => {
    const source = readFileSync(path.join(AI_DIR, name), "utf8");
    for (const word of BANNED) expect(source, `${name} has "${word}:" in a JSON schema`).not.toMatch(new RegExp(`\\b${word}:\\s`));
  });
});
