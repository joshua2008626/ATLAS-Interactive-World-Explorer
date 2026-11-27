// My Progress dashboard: totals, continent coverage, quiz performance,
// achievements and recent activity. Everything is derived from saved activity.
import { icon } from './icons.js';
import { href } from './navigation.js';
import { tryLoadCountries, loadLearning } from './data.js';
import { getState, subscribe } from './storage.js';
import { escapeHtml, formatNumber } from './ui.js';
import { CATEGORIES, DIFFICULTIES } from './quiz-bank.js';
import { loadAchievements, progressFor, isMet, setAchievementContext } from './achievements.js';

const catTitle = new Map(CATEGORIES.map((c) => [c.id, c.title]));
const dateFmt = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const when = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : dateFmt.format(d);
};

/** Consecutive days with any quiz or lesson activity, counted back from today (or yesterday). */
export function activityStreak(state, now = new Date()) {
  const days = new Set();
  for (const e of [...state.quizHistory, ...state.learning.activity]) {
    const d = new Date(e.date);
    if (!Number.isNaN(d.getTime())) days.add(dayKey(d));
  }
  const cursor = new Date(now);
  if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(cursor))) {
    n++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}

const pct = (v, t) => (t > 0 ? Math.min(100, (v / t) * 100) : 0);
const bar = (v, t, label) =>
  `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${t}" aria-valuenow="${v}" aria-label="${escapeHtml(label)}"><div class="progress__bar" style="width:${pct(v, t).toFixed(1)}%"></div></div>`;
const stat = (label, value, hint) => `<div class="card stat"><span class="stat__label">${escapeHtml(label)}</span><span class="stat__value">${escapeHtml(String(value))}</span><span class="stat__hint">${escapeHtml(hint)}</span></div>`;

export async function progressView() {
  const [data, learning, defs] = await Promise.all([tryLoadCountries(), loadLearning().catch(() => null), loadAchievements().catch(() => null)]);
  if (data) setAchievementContext(data);
  const el = document.createElement('section');
  el.className = 'view';
  let unsubscribe = null;

  function render() {
    const s = getState();
    const quizzes = s.quizHistory;
    const totalCountries = data?.countries.length ?? null;
    const points = quizzes.reduce((a, q) => a + (Number.isFinite(q.points) ? q.points : 0), 0);
    const correct = quizzes.reduce((a, q) => a + (Number.isFinite(q.correct) ? q.correct : 0), 0);
    const asked = quizzes.reduce((a, q) => a + (Number.isFinite(q.total) ? q.total : 0), 0);
    const avg = quizzes.length ? Math.round(quizzes.reduce((a, q) => a + (q.percent ?? 0), 0) / quizzes.length) : null;
    const best = quizzes.length ? Math.max(...quizzes.map((q) => q.percent ?? 0)) : null;
    const streak = activityStreak(s);
    const topicTotal = learning?.topics.length ?? null;
    const doneTopics = learning ? s.learning.completedTopics.filter((id) => learning.topics.some((t) => t.id === id)).length : s.learning.completedTopics.length;

    // continents
    const byCont = new Map();
    if (data) {
      for (const c of data.countries) {
        if (!c.continent) continue; // unknown continent: not counted under any continent
        const row = byCont.get(c.continent) ?? { total: 0, done: 0 };
        row.total++;
        if (s.explored.includes(c.id)) row.done++;
        byCont.set(c.continent, row);
      }
    }
    const contRows = [...byCont.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en'));
    const contDone = contRows.filter(([, r]) => r.done > 0).length;

    // quiz accuracy by category
    const cats = new Map();
    for (const q of quizzes) {
      const row = cats.get(q.category) ?? { correct: 0, total: 0, n: 0 };
      row.correct += q.correct ?? 0;
      row.total += q.total ?? 0;
      row.n++;
      cats.set(q.category, row);
    }
    const lastTen = quizzes.slice(-10);

    // recent activity
    const activity = [
      ...quizzes.map((q) => ({ date: q.date, text: `${catTitle.get(q.category) ?? 'Quiz'} (${DIFFICULTIES[q.difficulty]?.label ?? q.difficulty}): ${q.correct} of ${q.total} correct, ${formatNumber(q.points)} points`, icon: 'trophy' })),
      ...s.learning.activity.map((a) => ({ date: a.date, text: `Knowledge check, ${learning?.topics.find((t) => t.id === a.topicId)?.title ?? a.topicId}: ${a.correct} of ${a.total} correct`, icon: 'book-open' })),
    ]
      .filter((a) => !Number.isNaN(new Date(a.date).getTime()))
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, 10);

    const unlocked = defs ? defs.filter((d) => s.achievements[d.id]) : [];

    el.innerHTML = `
      <header class="page-head"><span class="eyebrow">Dashboard</span><h1>My Progress</h1>
        <p>Everything here is calculated from what you did on this device. Nothing is shared or synced.</p></header>

      <div class="grid grid--stats" aria-label="Summary">
        ${stat('Countries explored', totalCountries ? `${s.explored.length} of ${totalCountries}` : s.explored.length, 'Marked as explored')}
        ${stat('Favorites', s.favorites.length, 'Saved countries')}
        ${stat('Quizzes completed', quizzes.length, quizzes.length ? 'From your quiz history' : 'None finished yet')}
        ${stat('Total points', formatNumber(points), 'Across all quizzes')}
        ${stat('Average score', avg === null ? 'No data yet' : `${avg}%`, 'Mean of finished quizzes')}
        ${stat('Best score', best === null ? 'No data yet' : `${best}%`, 'Highest single quiz')}
        ${stat('Correct answers', asked ? `${formatNumber(correct)} of ${formatNumber(asked)}` : 'No data yet', 'In finished quizzes')}
        ${stat('Continents explored', data && contRows.length ? `${contDone} of ${contRows.length}` : 'Data unavailable', 'At least one country each')}
        ${stat('Topics completed', topicTotal ? `${doneTopics} of ${topicTotal}` : doneTopics, 'Learning Hub')}
        ${stat('Day streak', streak, streak ? 'Days in a row with a quiz or lesson' : 'Take a quiz or lesson to start')}
      </div>

      ${
        data
          ? `<section class="card section" aria-labelledby="cont-h"><h2 id="cont-h" class="card__title">Exploration by continent</h2>
              ${bar(s.explored.length, totalCountries, 'Countries explored')}
              ${contRows.length ? '' : '<p class="fineprint">Continent data is unavailable in the current dataset, so progress is shown for the country total only.</p>'}
              <ul class="prog-list">${contRows.map(([name, r]) => `<li><div class="prog-list__head"><span>${escapeHtml(name)}</span><span class="fineprint">${r.done} of ${r.total}</span></div>${bar(r.done, r.total, `${name} explored`)}</li>`).join('')}</ul>
              ${s.explored.length ? '' : `<p class="fineprint">Nothing explored yet. <a href="${href('countries')}">Browse countries</a> and mark the ones you have studied.</p>`}
            </section>`
          : ''
      }

      <section class="card section" aria-labelledby="perf-h"><h2 id="perf-h" class="card__title">Quiz performance</h2>
        ${
          quizzes.length
            ? `<div class="grid grid--two">
                <div><h3 class="sub-h">Last ${lastTen.length} quiz${lastTen.length === 1 ? '' : 'zes'} (score %)</h3>
                  <ol class="spark" aria-label="Scores of your last quizzes">${lastTen.map((q) => `<li><span class="spark__bar" style="height:${Math.max(q.percent ?? 0, 2)}%" role="img" aria-label="${q.percent}%"></span><span class="spark__v">${q.percent}%</span></li>`).join('')}</ol></div>
                <div><h3 class="sub-h">Accuracy by category</h3>
                  <ul class="prog-list">${[...cats.entries()].map(([id, r]) => `<li><div class="prog-list__head"><span>${escapeHtml(catTitle.get(id) ?? id)}</span><span class="fineprint">${Math.round((r.correct / r.total) * 100)}% · ${r.n} quiz${r.n === 1 ? '' : 'zes'}</span></div>${bar(r.correct, r.total, `${catTitle.get(id) ?? id} accuracy`)}</li>`).join('')}</ul></div>
              </div>`
            : `<div class="empty empty--compact"><p>Finish a quiz to see your scores and accuracy here.</p><a class="btn btn--primary" href="${href('quiz')}">${icon('trophy')} Open Quiz Arena</a></div>`
        }
      </section>

      <section class="section" aria-labelledby="ach-h">
        <div class="section__head"><h2 id="ach-h">Achievements ${defs ? `<span class="chip">${unlocked.length} of ${defs.length} unlocked</span>` : ''}</h2></div>
        ${
          defs
            ? `<div class="ach-grid">${defs
                .map((d) => {
                  const got = s.achievements[d.id];
                  const p = progressFor(d, s);
                  return `<article class="card ach ${got ? 'is-unlocked' : 'is-locked'}">
                    <div class="ach__icon">${icon(d.icon)}</div>
                    <div class="ach__body"><h3>${escapeHtml(d.title)}</h3><p>${escapeHtml(d.description)}</p>
                    ${got ? `<span class="chip chip--teal">${icon('check', { size: 14 })} Unlocked ${escapeHtml(when(got))}</span>` : `<span class="chip">Locked</span>${p && !isMet(p) ? `<span class="fineprint ach__p">${p.value} of ${p.target}</span>${bar(p.value, p.target, `${d.title} progress`)}` : '<span class="fineprint ach__p">Progress needs the country dataset.</span>'}`}
                    </div></article>`;
                })
                .join('')}</div>`
            : `<div class="empty empty--compact"><p>Achievement definitions could not be loaded.</p></div>`
        }
      </section>

      <section class="card section" aria-labelledby="act-h"><h2 id="act-h" class="card__title">Recent activity</h2>
        ${activity.length ? `<ul class="act-list">${activity.map((a) => `<li><span class="act-list__icon">${icon(a.icon, { size: 18 })}</span><span>${escapeHtml(a.text)}</span><time class="fineprint">${escapeHtml(when(a.date))}</time></li>`).join('')}</ul>` : `<p class="fineprint" style="margin:0">No quiz or lesson activity yet. <a href="${href('quiz')}">Start a quiz</a> or <a href="${href('learn')}">read a lesson</a>.</p>`}
      </section>`;
  }

  render();
  return {
    node: el,
    title: 'My Progress',
    afterMount() {
      unsubscribe?.();
      unsubscribe = subscribe(() => (el.isConnected ? render() : unsubscribe?.()));
    },
  };
}
