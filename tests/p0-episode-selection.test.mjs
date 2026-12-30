import test from 'node:test';
import assert from 'node:assert/strict';
import { pickEpisode } from '../src/lib/plugin-sources.ts';

const episodes = [
  { season: 1, episode: 1, data: 's1e1' },
  { season: 2, episode: 5, data: 's2e5' },
];

test('selects the exact requested season and episode', () => {
  assert.equal(pickEpisode(episodes, 2, 5), 's2e5');
});

test('does not fall back to the first episode when the requested episode is missing', () => {
  assert.equal(pickEpisode(episodes, 2, 6), null);
});

test('episode-only selection still requires an exact episode number', () => {
  assert.equal(pickEpisode(episodes, undefined, 5), 's2e5');
  assert.equal(pickEpisode(episodes, undefined, 9), null);
});

test('does not guess when no episode number was requested', () => {
  assert.equal(pickEpisode(episodes), null);
});
