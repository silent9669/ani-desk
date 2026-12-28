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
  assert.equal(batch.length, 12);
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
