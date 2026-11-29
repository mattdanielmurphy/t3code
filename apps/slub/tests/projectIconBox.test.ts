import { expect, it } from "vite-plus/test";

import { opaqueFitTransform } from "../projectIconBox.ts";

const bitmap = (size: number, left: number, top: number, right: number, bottom: number) => {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) rgba[(y * size + x) * 4 + 3] = 255;
  return rgba;
};

it("leaves an icon that already fills its box alone", () => {
  expect(opaqueFitTransform(bitmap(10, 0, 0, 9, 9), 10)).toBeNull();
});

it("scales an icon with a built-in margin to fill the box", () => {
  expect(opaqueFitTransform(bitmap(10, 1, 1, 8, 8), 10)).toBe(
    "scale(1.250) translate(0.00%, 0.00%)",
  );
});

it("recentres an off-centre icon", () => {
  expect(opaqueFitTransform(bitmap(10, 0, 2, 7, 9), 10)).toBe(
    "scale(1.250) translate(10.00%, -10.00%)",
  );
});

it("ignores empty and nearly empty images", () => {
  expect(opaqueFitTransform(bitmap(10, 5, 5, 4, 4), 10)).toBeNull();
  expect(opaqueFitTransform(bitmap(10, 4, 4, 5, 5), 10)).toBeNull();
});
