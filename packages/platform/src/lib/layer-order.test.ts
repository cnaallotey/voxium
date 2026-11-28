import type { Architecture } from "@voxium/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArchitectureEditor } from "../components/architecture-editor";
import { moveItem, orderFromPositions, positionsFor } from "./layer-order";

describe("the layer order of the editor", () => {
  const layers = ["ui", "services", "data"];

  it("moves a layer and writes each field's place, by the layer's place in the draft", () => {
    expect(moveItem(layers, 2, 0)).toEqual(["data", "ui", "services"]);
    expect(moveItem(layers, 0, 2)).toEqual(["services", "data", "ui"]);
    expect(moveItem(layers, 1, 1)).toEqual(layers);
    expect(moveItem(layers, 5, 0)).toEqual(layers);
    expect(positionsFor(layers, ["data", "ui", "services"])).toEqual([2, 3, 1]);
  });

  it("follows the fields only while they hold each place once", () => {
    expect(orderFromPositions(layers, [2, 3, 1])).toEqual(["data", "ui", "services"]);
    expect(orderFromPositions(layers, [1, 1, 3])).toBeNull();
    expect(orderFromPositions(layers, [1, 2, 0])).toBeNull();
    expect(orderFromPositions(layers, [1, 2, Number.NaN])).toBeNull();
    expect(orderFromPositions(layers, [1, 2])).toBeNull();
    // Writing the order and reading it back gives the same order.
    const order = ["services", "data", "ui"];
    expect(orderFromPositions(layers, positionsFor(layers, order))).toEqual(order);
  });

  it("is sent by the same fields with or without scripts: the server renders the form alone", () => {
    const arch: Architecture = {
      version: 1,
      modules: { ui: { paths: ["src/ui/**"] }, services: { paths: ["src/services/**"] }, data: { paths: ["src/data/**"] } },
      layers,
      rules: [],
      exceptions: [],
    };
    const html = renderToStaticMarkup(createElement(ArchitectureEditor, { arch, edits: { layers: ["data", "ui", "services"] } }));
    expect(html).not.toContain("board");
    expect(html).not.toContain('type="button"');
    expect(html).toContain('name="l0.pos"');
    expect(html).toMatch(/name="l2.pos"[^>]*value="1"/);
  });
});
