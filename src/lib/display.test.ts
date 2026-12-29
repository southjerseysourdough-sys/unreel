import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSize, formatTime, parseTime } from "./display.ts";

test("times are written the way people read them", () => {
  assert.equal(formatTime(0), "0:00.000");
  assert.equal(formatTime(83.4), "1:23.400");
  assert.equal(formatTime(59.9996), "1:00.000");
  assert.equal(formatTime(3683.05, 0), "1:01:23");
  assert.equal(formatTime(-1, 0), "0:00");
});

test("typed times are read in every common form", () => {
  assert.equal(parseTime("83.4"), 83.4);
  assert.equal(parseTime(" 1:23.4 "), 83.4);
  assert.equal(parseTime("1:01:23"), 3683);
  assert.equal(parseTime("1:23,5"), 83.5);
});

test("times that make no sense are refused", () => {
  for (const bad of ["", "abc", "1:75", "1:2:3:4", "-5", "1:", ":", ".", "1e3"]) {
    assert.equal(parseTime(bad), null, bad);
  }
});

test("a written time can be read back", () => {
  for (const seconds of [0, 1.5, 59.999, 3600, 5025.678]) {
    assert.equal(parseTime(formatTime(seconds)), seconds);
  }
});

test("sizes are short", () => {
  assert.equal(formatSize(512), "512 B");
  assert.equal(formatSize(1_500_000), "1.5 MB");
  assert.equal(formatSize(999_600), "1.0 MB");
  assert.equal(formatSize(42_000_000_000), "42 GB");
});
