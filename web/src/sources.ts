import type { Anime, Episode, PlayerContext, ProviderAvailability, Source } from "./types";

export type Group = "english" | "vietnamese";
export function supports(source: Source, group: Group) {
  return source.languageGroups?.includes(group) ?? source.languageGroup === group;
}

// Only combine exact titles across providers. Keep ambiguous entries from the
// same provider and separate releases with distinct catalog IDs.
export function groupResults(items: Anime[]) {
  const groups: Anime[][] = [];
  for (const item of items) {
    const title = item.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const group = groups.find((entries) => title &&
      entries[0].title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === title &&
      entries.every((entry) => entry.provider !== item.provider &&
        (!entry.catalogId || !item.catalogId || item.catalogId === entry.catalogId)));
    if (group) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

type ResolutionApi = {
  getEpisodes(provider: string, id: string): Promise<Episode[]>;
  preparePlayback(provider: string, id: string): Promise<PlayerContext["playback"]>;
};

export type TitleSource = Pick<PlayerContext, "anime" | "episodes">;

// Resolve the provider's own episode ID, never a list index or the previous
// source's ID. A stale request must stop before starting another provider.
export async function resolveEpisode(
  api: ResolutionApi, initial: TitleSource, episode: Episode, startTime: number,
  alternatives: () => Promise<ProviderAvailability[]>, attempted: Set<string>,
  active: () => boolean, report: (name: string) => void,
): Promise<PlayerContext> {
  let failure: unknown = new Error("No other source has this episode.");
  async function prepare(source: TitleSource, target: Episode) {
    const playback = await api.preparePlayback(source.anime.provider, target.id);
    return { ...source, episode: target, playback, startTime };
  }
  if (!attempted.has(initial.anime.provider)) {
    attempted.add(initial.anime.provider);
    report(initial.anime.provider);
    try { return await prepare(initial, episode); }
    catch (error) { failure = error; }
  }
  if (episode.number <= 0 || !active()) throw failure;
  for (const option of await alternatives()) {
    if (!active()) break;
    const anime = option.anime;
    if (!anime || option.status !== "available" || attempted.has(anime.provider)) continue;
    attempted.add(anime.provider);
    report(anime.provider);
    try {
      const episodes = await api.getEpisodes(anime.provider, anime.id);
      const matches = episodes.filter((item) => item.number === episode.number);
      if (!active() || matches.length !== 1) continue;
      return await prepare({ anime, episodes }, matches[0]);
    } catch (error) { failure = error; }
  }
  throw failure;
}

// Prefer sources dedicated to the selected language. A multilingual source
// may have a subtitle for only a subset of episodes.
export function sourcesForGroup(sources: Source[], group: Group) {
  return sources.filter((source) => supports(source, group)).sort((a, b) =>
    Number(b.languageGroup === group) - Number(a.languageGroup === group));
}
