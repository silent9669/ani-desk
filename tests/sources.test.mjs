import assert from "node:assert/strict";
import { test } from "node:test";
import { groupResults, resolveEpisode, sourcesForGroup, supports } from "../web/src/sources.ts";

const show = (provider, catalogId = 123) => ({ provider, title: "Test Show", id: provider + "-a", catalogId });
const episode = { number: 2, id: "first:2" };
const initial = { anime: show("first"), episodes: [episode] };
const alternatives = async () => ["first", "missing", "second"].map(provider => ({
  anime: show(provider), status: "available", provider,
}));

test("groups matching sources while retaining distinct catalog and source IDs", () => {
  const results = groupResults([show("first"), show("second"), show("third", 42), show("first")]);
  assert.deepEqual(results.map(group => group.length), [2, 1, 1]);
  assert.equal(supports({ languageGroups: ["english", "vietnamese"] }, "vietnamese"), true);
  assert.equal(supports({ languageGroup: "english" }, "vietnamese"), false);
});

test("resolves the same episode on another source and preserves resume position", async () => {
  const calls = [];
  const api = {
    async preparePlayback(provider, id) {
      calls.push([provider, id]);
      if (provider === "first") throw Error("offline");
      return { sessionId: "ok" };
    },
    async getEpisodes(provider) {
      return provider === "missing" ? [{ number: 1, id: "missing:1" }] : [{ number: 2, id: "next-id" }];
    },
  };
  const result = await resolveEpisode(api, initial, episode, 81, alternatives, new Set(), () => true, () => {});
  assert.equal(result.startTime, 81);
  assert.equal(result.anime.provider, "second");
  assert.deepEqual(calls, [["first", "first:2"], ["second", "next-id"]]);
});

test("cancellation and ambiguous specials cannot open another stream", async () => {
  for (const active of [false, true]) {
    const api = {
      async getEpisodes() { return [episode, episode]; },
      async preparePlayback() { throw Error("unexpected playback"); },
    };
    await assert.rejects(resolveEpisode(api, initial, episode, 0, alternatives,
      new Set(["first"]), () => active, () => {}), /No other source/);
  }
});

test("Vietnamese sources precede multilingual fallbacks", () => {
  const multi = { name: "Miruro", languageGroup: "english", languageGroups: ["english", "vietnamese"] };
  const vi = { name: "AnimeHay", languageGroup: "vietnamese" };
  assert.deepEqual(sourcesForGroup([multi, vi], "vietnamese"), [vi, multi]);
  assert.deepEqual(sourcesForGroup([multi, vi], "english"), [multi]);
});
