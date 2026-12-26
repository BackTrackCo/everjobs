// `settings.md` in the state folder: the person's note and settings at a glance. A view that code writes and never reads. Each line
// shows a saved value, or the default the code applies. Of the person's answers and facts it says only that they are saved.
import path from 'node:path';
import { stateDir, writeTextAtomic } from './paths.mjs';
import { loadState } from './store.mjs';
import { eeoTextOf, placesOf, readProfile, remoteOf } from './profile.mjs';
import { loadPrefs } from './prefs.mjs';
import { loadOverlay, ruleValue } from './overlay.mjs';
import { guardOf } from './guards.mjs';
import { graph } from './graph.mjs';
import { frequencyOf, intervalWords } from './schedule.mjs';
import { MODES, modeKey } from './modes.mjs';
import { delayDays } from './referral.mjs';
import { windowDays } from './events.mjs';
import { FEATURE_NAMES, hasChoice, moneyOf, runningFeatures } from './money.mjs';
import { ycOff } from './yc.mjs';
import { loadAnswers } from './answers.mjs';
import { DEFAULT_RULES, activeDefaults } from './writing.mjs';
import { ruleText, searchedWhere } from './report.mjs';
import { localTime } from './jobsfile.mjs';

export const settingsFilePath = () => path.join(stateDir(), 'settings.md');

const yes = (on) => (on ? 'yes' : 'no');
const onOff = (on) => (on ? 'on' : 'off');
// A value the person never set is marked as the default.
const set = (value, words) => (value === undefined || value === null ? `${words} (default)` : words);

function howIWork(state, profile, overlay) {
  const L = [];
  const add = (name, value, example) => L.push(`- **${name}:** ${value}. "${example}"`);
  const rule = (effect) => ruleValue(overlay, effect);
  const ruled = (effect) => (overlay.rules || []).filter((r) => r.effect === effect);
  const running = runningFeatures(state);
  const freq = frequencyOf(profile);
  add('How often I search', set(profile.frequency, intervalWords(freq)), 'Search every 3 hours.');
  if (freq === 'daily') add('Earliest hour for a daily search', set(profile.sweepHour, `${profile.sweepHour ?? graph().sweep.defaultHour}:00`), 'Search from 9 in the morning.');
  const max = rule('period_max');
  const { first, perRound } = graph().search.recommended;
  const count = max === undefined ? `${first} in the first round, then ${perRound} each round (default)` : max === 'none' || max === null ? 'no limit' : typeof max === 'object' ? ruleText({ effect: 'period_max', value: max }).replace(/^period_max:? /, '') : `${max} each round`;
  add('Jobs each round, and the most I send on my own', count, 'Bring 10 jobs each round.');
  add('How I apply', set(profile.applyMode, MODES[modeKey(profile.applyMode)].name), modeKey(profile.applyMode) === 'attended' ? 'Send them on your own.' : 'Ask me before you send each one.');
  if (modeKey(profile.applyMode) === 'auto') {
    add('Tick legal checkboxes without asking', yes((profile.autoAllow || []).includes('terms')), 'Ask me before you agree to terms.');
    add('Send new answers you write without asking', yes((profile.autoAllow || []).includes('answers')), 'Show me new answers first.');
    const u = profile.unattended || {};
    if (u.minScore !== undefined) add('Lowest score that goes out on its own', u.minScore, 'Only send jobs that score 80 or more.');
    if ((u.excludeLevels || []).length) add('Levels I do not send on my own', u.excludeLevels.join(', '), 'Send senior jobs too.');
    if ((u.hosts || []).length) add('Hiring systems I send on', u.hosts.join(', '), 'Send on any hiring system.');
  }
  const where = { employer: "on the company's own site", site: 'on the job site', ask: 'I ask you each time' };
  add('Where you apply', set((profile.apply || {}).where, where[(profile.apply || {}).where || 'employer']), ((profile.apply || {}).where || 'employer') === 'employer' ? 'Ask me each time where to apply.' : "Apply on the company's own site.");
  add('Sending', state.sendPause ? 'paused' : 'not paused (default)', state.sendPause ? 'Start sending again.' : 'Pause.');
  const fill = ruled('fill_only');
  if (fill.length) add('Filled, never submitted by me', fill.map((r) => guardOf(r)?.name || 'every job').join(', '), 'Remove that fill-only rule.');
  const excluded = ruled('exclude_company').map((r) => guardOf(r)?.name).filter(Boolean);
  add('Companies I never apply to', excluded.length ? excluded.join(', ') : 'none (default)', 'Never apply to Initech.');
  for (const r of ruled('place')) add('Extra place', r.value, 'Remove that extra place.');
  for (const r of ruled('remote')) add('Remote rule', r.value, 'Remove the remote rule.');
  const aiUse = { always: 'tick it', never: 'never tick it' }[rule('ai_use')];
  add('A box that says you used no AI', aiUse || 'I ask you the first time a form requires it (default)', rule('ai_use') === 'never' ? 'Confirm it when a form requires it.' : 'Never confirm that I used no AI.');
  add('How far back I look', set(profile.windowDays, `${profile.windowDays || 14} days`), 'Look back 30 days.');
  if (profile.includeOld) add('Older postings from paid sources', 'kept', 'Leave out old postings.');
  add('Freelance and contract work', set(profile.freelance, { off: 'off', also: 'also searched', only: 'the only work searched' }[profile.freelance || 'off']), profile.freelance && profile.freelance !== 'off' ? 'Stop looking for contract work.' : 'Look for contract work too.');
  add('Hacker News', set(profile.hn, onOff(profile.hn !== false)), profile.hn === false ? 'Read Hacker News again.' : 'Skip Hacker News.');
  add('Y Combinator', set(profile.yc, onOff(!ycOff(profile))), profile.yc === false ? 'Read Y Combinator again.' : 'Skip Y Combinator.');
  add('Events by your target companies', set(profile.events, onOff(profile.events === true)), profile.events === true ? 'Stop watching events.' : 'Watch for events.');
  if (profile.events === true) add('How far ahead I look for events', set(rule('events_window_days'), `${windowDays(overlay)} days`), 'Show events in the next 30 days.');
  for (const f of Object.keys(FEATURE_NAMES)) {
    add(`${FEATURE_NAMES[f][0].toUpperCase()}${FEATURE_NAMES[f].slice(1)} (paid)`, hasChoice(state) ? onOff(running.includes(f)) : 'off (default)', running.includes(f) ? `Turn off ${FEATURE_NAMES[f]}.` : `Turn on ${FEATURE_NAMES[f]}.`);
  }
  if (running.includes('contacts')) {
    const n = rule('contact_count') ?? graph().contacts.recommended;
    add('Hiring managers each week', set(rule('contact_count'), n === 'all' ? 'every fit job' : `your ${n} best jobs`), 'Find hiring managers for 10 jobs a week.');
  }
  const budget = moneyOf(state).budget;
  if (budget) add('Daily spending limit for paid tools', `$${budget.usd}, as I set it`, 'Raise the daily limit.');
  if (running.includes('contacts') || (state.consent || {}).email) add('Intro emails to addresses that posters published', (state.consent || {}).email ? 'sent without asking about each one' : 'each waits for your yes (default)', (state.consent || {}).email ? 'Ask me before each email.' : 'Send those intros without asking.');
  const referrals = Object.entries(profile.referrals || {});
  const status = { pending: 'waiting', in: 'in', without: 'apply without it' };
  add('Companies where someone can refer you', referrals.length ? referrals.map(([k, r]) => `${r.company || k} (${status[r.status] || r.status})`).join(', ') : 'none saved', 'I can get a referral at Initech.');
  if (referrals.length) add('Referral follow-up', set(rule('referral_delay_days'), `after ${delayDays(overlay)} days`), 'Check on my referral after 3 days.');
  add('Writing of answers', running.includes('writing') ? 'a separate paid model writes them' : 'Claude writes them (default)', running.includes('writing') ? 'Turn off better writing.' : 'Turn on better writing.');
  add('Writing sample', (state.consent || {}).excerpts ? 'your approved excerpts go to the writer' : 'not shared (default)', (state.consent || {}).excerpts ? 'Stop sharing my writing sample.' : 'Use my writing sample.');
  add('Built-in writing rules', `${activeDefaults().length} of ${DEFAULT_RULES.length} on${activeDefaults().length === DEFAULT_RULES.length ? ' (default)' : ''}`, 'Show me the writing rules.');
  add('Notifications', rule('notify_off') === undefined ? 'on (default)' : 'off', rule('notify_off') === undefined ? 'Stop the notifications.' : 'Notify me again.');
  add('Quiet hours', rule('notify_quiet_hours') ?? 'none (default)', 'No notifications from 22 to 7.');
  if (state.chrome === 'off') add('Claude in Chrome', 'off', 'Chrome is connected now.');
  return L;
}

export function settingsView(state, profile, overlay, note, answers, now = Date.now()) {
  const search = profile.search || {};
  const places = placesOf(profile);
  const remote = remoteOf(profile);
  const fl = profile.freelance === 'only' ? ' (freelance and contract only)' : profile.freelance === 'also' ? ' (including freelance and contract work)' : '';
  const searching = search.role
    ? [`Searched for ${search.role}${searchedWhere(profile)}${fl}.`, '', ...((search.roleWords || []).length ? [`- Role words: ${search.roleWords.join(', ')}`] : []), `- Places: ${places.length ? places.join(', ') : 'none saved'}`, `- Remote: ${remote === null ? 'not said' : yes(remote)}`]
    : ['No role is saved yet.'];
  const count = (n) => (n ? `${n}` : 'none');
  const saved = [
    `- Resume: ${profile.resumePath || profile.resumeText ? 'saved' : 'none'}`,
    `- Facts about you: ${count(Object.keys(profile.facts || {}).length)}`,
    `- Saved answers: ${count(answers.entries.length)}`,
    `- Demographic answers: ${eeoTextOf(profile) ? 'saved' : 'none'}`,
  ];
  return `${[
    '# Your settings', '', `Written ${localTime(now)}. This file is a view. Tell me what to change.`,
    '', '## Your note', '', ...(note ? note.split('\n').map((l) => `> ${l}`.trimEnd()) : ['No note is saved yet.']),
    '', '## What I search for', '', ...searching,
    '', '## How I work', '', ...howIWork(state, profile, overlay),
    '', '## Saved about you (not shown here)', '', ...saved,
  ].join('\n')}\n`;
}

// A view that cannot be written never stops a command.
export function writeSettingsFile(now = Date.now()) {
  try {
    writeTextAtomic(settingsFilePath(), settingsView(loadState(), readProfile(), loadOverlay(), loadPrefs().note, loadAnswers(), now));
  } catch {}
}
