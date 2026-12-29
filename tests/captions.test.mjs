import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asVtt,
  cueBatch,
  translationEndpoint,
} from "../web/src/caption-tools.ts";
test("SRT conversion retains timestamps and Vietnamese punctuation", () => {
  const body = asVtt("1\r\n00:00:00,200 --> 00:00:02,900\r\nXin chào, bạn!");
  assert.match(
    body,
    /WEBVTT\n\n1\n00:00:00.200 --> 00:00:02.900\nXin chào, bạn!/,
  );
  assert.throws(() => asVtt("not a subtitle"));
});
test("look ahead after a seek without retranslating completed cues", () => {
  const cues = Array.from({ length: 100 }, (_, i) => ({
    startTime: i,
    endTime: i + 1,
    text: String(i),
  }));
  const batch = cueBatch(cues, 70, new Map([[cues[72], "done"]]));
  assert.equal(batch[0].text, "70");
  assert.equal(batch.length, 24);
  assert.equal(batch.includes(cues[72]), false);
});
test("offline caption translations never leave the machine", () => {
  assert.throws(() =>
    translationEndpoint("https://example.net/translate", true),
  );
  assert.throws(() =>
    translationEndpoint("http://example.net/translate", false),
  );
  assert.equal(
    translationEndpoint("http://localhost:5000/translate", true),
    "http://localhost:5000/translate",
  );
});

import { languageCode, bestTrack } from "../web/src/caption-tools.ts";
test("prefer matching dialogue over signs and normalize English / Vietnamese labels", () => {
  for (const label of [
    "vi-VN",
    "vie",
    "Tiếng Việt",
    "Vietsub",
    "Vietnamese (CC)",
  ])
    assert.equal(languageCode(label), "vi");
  assert.equal(languageCode("English - Full Subtitles"), "en");
  assert.equal(languageCode("Unknown"), "und");
  const en = { language: "en", label: "English" };
  const vi = { language: "vi", label: "Tiếng Việt" };
  const signs = { language: "vi", label: "Vietnamese - Signs/Songs" };
  assert.equal(bestTrack([en, signs], "vi"), en);
  assert.equal(bestTrack([en, signs, vi], "vi"), vi);
  assert.equal(bestTrack([], "en"), null);
});

import { cueAtTop } from "../web/src/caption-tools.ts";
import { bubbleBox } from "../web/src/page-tools.ts";
test("only cues authored near the top move above the picture", () => {
  assert.equal(cueAtTop({ line: "auto", snapToLines: true }), false);
  assert.equal(cueAtTop({ line: -2, snapToLines: true }), false);
  assert.equal(cueAtTop({ line: 0, snapToLines: true }), true);
  assert.equal(cueAtTop({ line: 90, snapToLines: false }), false);
  assert.equal(cueAtTop({ line: 10, snapToLines: false }), true);
});
test("translated bubbles stay on the page", () => {
  const { frame } = bubbleBox(
    { x: 0.95, y: 0.96, w: 0.05, h: 0.04, text: "A long translated line of dialogue" },
    [1000, 1400],
  );
  assert.ok(frame.x >= 0 && frame.x + frame.width <= 1000);
  assert.ok(frame.y >= 0 && frame.y + frame.height <= 1400);
});

import { firstComplete } from "../web/src/caption-tools.ts";
test("translation falls back until every cue has a line", async () => {
  const seen = [];
  const job = { from: "en", to: "vi", lines: ["I am\ngoing", "Stop"] };
  const services = [
    async () => { throw new Error("HTTP 429"); },
    async () => ["merged into one"],
    async () => ["ok", " "],
    async ({ lines }) => { seen.push(...lines); return ["Tôi đi ", "Dừng"]; },
    async () => assert.fail("must stop at the first complete result"),
  ];
  assert.deepEqual(await firstComplete(services, job), ["Tôi đi", "Dừng"]);
  assert.deepEqual(seen, ["I am going", "Stop"]);
  await assert.rejects(firstComplete(services.slice(0, 2), job), /HTTP 429/);
});
