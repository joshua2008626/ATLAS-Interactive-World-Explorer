// Learning Hub: topic library (#/learn) and topic pages (#/learn/<id>) with
// visualizations and a knowledge check. All content is bundled in
// data/learning-content.json; landmarks come from data/landmarks.json.
import { icon } from './icons.js';
import { href } from './navigation.js';
import { loadLearning, loadExtras, tryLoadCountries, orUnavailable } from './data.js';
import { getState, recordLesson } from './storage.js';
import { escapeHtml } from './ui.js';
import { shuffle } from './quiz-bank.js';

const PASS_RATIO = 2 / 3;
const fmt = (n) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
const readMinutes = (t) => {
  const words = [t.intro, ...t.sections.flatMap((s) => s.body)].join(' ').split(/\s+/).length;
  return Math.max(2, Math.round(words / 180));
};

function messageView(heading, text) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `<header class="page-head"><span class="eyebrow">Learn</span><h1>Learning Hub</h1></header>
    <div class="empty">${icon('alert-triangle', { size: 40 })}<h3>${escapeHtml(heading)}</h3><p>${escapeHtml(text)}</p><a class="btn" href="${href('home')}">Back to Home</a></div>`;
  return { node: el, title: 'Learning Hub' };
}

/** Lets the global search find topics. Call once the content is loaded. */
export async function topicSearchResults() {
  try {
    const { topics } = await loadLearning();
    return (query) => {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      return topics
        .filter((t) => t.title.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q))
        .slice(0, 5)
        .map((t) => ({ group: 'Learning Hub', label: t.title, sub: t.summary, icon: t.icon, href: href('learn', t.id) }));
    };
  } catch {
    return null;
  }
}

/* ---------- visualizations ---------- */
function barsViz(v) {
  const max = Math.max(...v.items.map((i) => i.value));
  return `<ul class="bars">${v.items
    .map(
      (i, n) => `<li class="bars__row"><div class="bars__label">${escapeHtml(i.label)}</div>
        <div class="bars__track" role="img" aria-label="${escapeHtml(i.label)}: ${fmt(i.value)} ${escapeHtml(v.unit)}"><div class="bars__fill bars__fill--${n % 3}" style="width:${Math.max((i.value / max) * 100, 1.2).toFixed(2)}%"></div></div>
        <div class="bars__value">${fmt(i.value)} ${escapeHtml(v.unit)}</div></li>`
    )
    .join('')}</ul>`;
}

function timezonesViz(v) {
  const pos = (o) => ((o + 12) / 26) * 100;
  return `<div class="tz"><div class="tz__scale" aria-hidden="true"><span>UTC−12</span><span>UTC±0</span><span>UTC+14</span></div>
    <ul class="tz__rows">${v.items
      .map(
        (i) => `<li class="tz__row"><span class="tz__city">${escapeHtml(i.label)}</span>
          <span class="tz__track" role="img" aria-label="${escapeHtml(i.label)}: ${escapeHtml(i.text)}"><span class="tz__zero"></span><span class="tz__dot" style="left:${pos(i.offset).toFixed(2)}%"></span></span>
          <span class="tz__off">${escapeHtml(i.text)}</span></li>`
      )
      .join('')}</ul></div>`;
}

function bandsViz(v) {
  const total = v.items.reduce((s, i) => s + i.degrees, 0);
  return `<div class="bands" role="list">${v.items
    .map(
      (i, n) => `<div class="band band--${n}" role="listitem" style="flex:${(i.degrees / total).toFixed(4)}"><strong>${escapeHtml(i.label)}</strong><span>${escapeHtml(i.range)}</span></div>`
    )
    .join('')}</div>`;
}

function tableViz(v) {
  return `<div class="tablewrap"><table class="data-table"><thead><tr>${v.columns.map((c) => `<th scope="col">${escapeHtml(c)}</th>`).join('')}</tr></thead>
    <tbody>${v.rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${escapeHtml(c)}</th>` : `<td>${escapeHtml(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
}

async function landmarksViz() {
  const [{ landmarks }, data] = await Promise.all([loadExtras(), tryLoadCountries()]);
  const entries = Object.entries(landmarks ?? {}).flatMap(([id, list]) => list.map((l) => ({ id, ...l })));
  if (!entries.length) return `<p class="fineprint">No landmark records are bundled.</p>`;
  entries.sort((a, b) => (a.country ?? a.id).localeCompare(b.country ?? b.id, 'en'));
  return `<div class="grid grid--cards lm-grid">${entries
    .map((l) => {
      const c = data?.byId.get(l.id);
      const inner = `<span class="lm__flag" aria-hidden="true">${escapeHtml(c?.flag ?? '')}</span><h3>${escapeHtml(l.name)}</h3>
        <p class="lm__country">${escapeHtml(c?.name ?? l.country ?? l.id)}</p><p>${escapeHtml(l.description ?? '')}</p>`;
      return c ? `<a class="card card--interactive lm" href="${href('country', c.id)}">${inner}</a>` : `<div class="card lm">${inner}</div>`;
    })
    .join('')}</div>`;
}

async function capitalsViz() {
  const data = await tryLoadCountries();
  if (!data) return `<p class="fineprint">The country dataset is not available, so the capitals list cannot be shown.</p>`;
  const names = data.continents.map((c) => c.name);
  return `<div class="field" style="max-width:260px;margin-bottom:var(--space-3)"><select class="field__select" data-capitals-select aria-label="Continent">
      ${names.map((n) => `<option>${escapeHtml(n)}</option>`).join('')}</select></div><div data-capitals-table></div>`;
}

function renderCapitalsTable(host, data, continent) {
  const rows = data.countries.filter((c) => c.continent === continent).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  host.innerHTML = `<div class="tablewrap"><table class="data-table"><thead><tr><th scope="col">Country</th><th scope="col">Capital</th></tr></thead><tbody>
    ${rows.map((c) => `<tr><th scope="row"><a href="${href('country', c.id)}"><span aria-hidden="true">${escapeHtml(c.flag ?? '')}</span> ${escapeHtml(c.name)}</a></th><td>${escapeHtml(orUnavailable(c.capital))}</td></tr>`).join('')}</tbody></table></div>
    <p class="fineprint">${rows.length} countries in ${escapeHtml(continent)}.</p>`;
}

async function renderViz(v) {
  let body = '';
  if (v.type === 'bars') body = barsViz(v);
  else if (v.type === 'timezones') body = timezonesViz(v);
  else if (v.type === 'bands') body = bandsViz(v);
  else if (v.type === 'table') body = tableViz(v);
  else if (v.type === 'landmarks') body = await landmarksViz();
  else if (v.type === 'capitals') body = await capitalsViz();
  return `<section class="card viz" aria-label="${escapeHtml(v.title)}"><h2>${escapeHtml(v.title)}</h2>${body}${v.caption ? `<p class="fineprint">${escapeHtml(v.caption)}</p>` : ''}</section>`;
}

/* ---------- hub ---------- */
function hubView(topics) {
  const done = new Set(getState().learning.completedTopics);
  const completed = topics.filter((t) => done.has(t.id)).length;
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="page-head"><span class="eyebrow">Learn</span><h1>Learning Hub</h1>
      <p>Twelve short lessons on the physical and human geography of the world. Read a topic, study the figures and take the knowledge check.</p></header>
    <div class="card learn-progress">
      <div><strong>${completed} of ${topics.length}</strong> topics completed
        <p class="fineprint" style="margin:2px 0 0">Pass a topic's knowledge check to mark it complete.</p></div>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${topics.length}" aria-valuenow="${completed}" aria-label="Topics completed"><div class="progress__bar" style="width:${(completed / topics.length) * 100}%"></div></div>
    </div>
    <div class="grid grid--cards topic-grid">
      ${topics
        .map(
          (t, i) => `<a class="card card--interactive topic-card" href="${href('learn', t.id)}">
            <div class="topic-card__top"><div class="card__icon">${icon(t.icon)}</div>${done.has(t.id) ? `<span class="chip chip--teal">${icon('check', { size: 14 })} Completed</span>` : ''}</div>
            <span class="eyebrow">Topic ${i + 1}</span>
            <h3>${escapeHtml(t.title)}</h3>
            <p>${escapeHtml(t.summary)}</p>
            <span class="fineprint">${readMinutes(t)} min read · ${t.check.length} question check</span>
          </a>`
        )
        .join('')}
    </div>`;
  return { node: el, title: 'Learning Hub' };
}

/* ---------- topic ---------- */
async function topicView(topics, index) {
  const t = topics[index];
  const prev = topics[index - 1];
  const next = topics[index + 1];
  const done = getState().learning.completedTopics.includes(t.id);
  const vizHtml = (await Promise.all(t.viz.map(renderViz))).join('');

  const el = document.createElement('section');
  el.className = 'view lesson';
  el.innerHTML = `
    <a class="back-link" href="${href('learn')}">${icon('arrow-left', { size: 16 })} Learning Hub</a>
    <header class="lesson__head card">
      <div class="card__icon">${icon(t.icon)}</div>
      <div><span class="eyebrow">Topic ${index + 1} of ${topics.length} · ${readMinutes(t)} min read</span>
        <h1>${escapeHtml(t.title)}</h1>
        <p class="lesson__intro">${escapeHtml(t.intro)}</p>
        ${done ? `<span class="chip chip--teal" data-done-chip>${icon('check', { size: 14 })} Completed</span>` : ''}</div>
    </header>

    ${t.sections.map((s) => `<section class="lesson__section"><h2>${escapeHtml(s.heading)}</h2>${s.body.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}</section>`).join('')}

    ${vizHtml}

    <div class="grid grid--two section">
      <section class="card" aria-labelledby="facts-h"><h2 id="facts-h" style="font-size:1.1rem">Important facts</h2>
        <ul class="bullets">${t.facts.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul></section>
      <section class="card" aria-labelledby="take-h"><h2 id="take-h" style="font-size:1.1rem">Key takeaways</h2>
        <ul class="bullets bullets--check">${t.takeaways.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul></section>
    </div>

    <section class="card section check" aria-labelledby="check-h" data-check></section>

    <nav class="lesson__nav" aria-label="Topic navigation">
      ${prev ? `<a class="btn" href="${href('learn', prev.id)}">${icon('arrow-left')} ${escapeHtml(prev.title)}</a>` : '<span></span>'}
      ${next ? `<a class="btn btn--primary" href="${href('learn', next.id)}">${escapeHtml(next.title)} ${icon('arrow-right')}</a>` : `<a class="btn" href="${href('quiz')}">${icon('trophy')} Go to Quiz Arena</a>`}
    </nav>`;

  const capSelect = el.querySelector('[data-capitals-select]');
  if (capSelect) {
    const data = await tryLoadCountries();
    const host = el.querySelector('[data-capitals-table]');
    if (data) {
      renderCapitalsTable(host, data, capSelect.value);
      capSelect.addEventListener('change', () => renderCapitalsTable(host, data, capSelect.value));
    }
  }

  wireCheck(el.querySelector('[data-check]'), t, el);
  return { node: el, title: t.title };
}

/* ---------- knowledge check ---------- */
function wireCheck(host, topic, root) {
  let qs;
  let answered;
  let correct;

  function begin() {
    qs = topic.check.map((q) => ({ ...q, options: shuffle(q.options) }));
    answered = new Array(qs.length).fill(null);
    correct = 0;
    render();
  }

  function render() {
    const doneCount = answered.filter((a) => a !== null).length;
    host.innerHTML = `
      <h2 id="check-h">Knowledge check</h2>
      <p class="fineprint" style="margin-top:0">Answer all ${qs.length} questions. Getting ${Math.ceil(qs.length * PASS_RATIO)} or more right completes this topic.</p>
      ${qs
        .map((q, qi) => {
          const a = answered[qi];
          return `<fieldset class="cq" data-q="${qi}"><legend>${qi + 1}. ${escapeHtml(q.prompt)}</legend>
            <div class="cq__options">${q.options
              .map((o, oi) => {
                const cls = a === null ? '' : o === q.answer ? 'is-correct' : oi === a ? 'is-wrong' : '';
                return `<button type="button" class="quiz-option ${cls}" data-o="${oi}" ${a !== null ? 'disabled' : ''}><span>${escapeHtml(o)}</span>
                  <span class="quiz-option__mark" aria-hidden="true">${a !== null && o === q.answer ? icon('check-circle') : a === oi && o !== q.answer ? icon('x-circle') : ''}</span></button>`;
              })
              .join('')}</div>
            ${a !== null ? `<p class="cq__why ${q.options[a] === q.answer ? 'is-correct' : 'is-wrong'}" role="status"><strong>${q.options[a] === q.answer ? 'Correct.' : `Not quite. The answer is ${escapeHtml(q.answer)}.`}</strong> ${escapeHtml(q.explanation)}</p>` : ''}
          </fieldset>`;
        })
        .join('')}
      <div class="cq__summary" data-summary role="status" aria-live="polite"></div>`;
    if (doneCount === qs.length) showSummary();
  }

  function showSummary() {
    const total = qs.length;
    const passed = correct >= Math.ceil(total * PASS_RATIO);
    const newly = recordLesson(topic.id, correct, total, passed);
    const box = host.querySelector('[data-summary]');
    box.className = `cq__summary ${passed ? 'is-correct' : 'is-wrong'}`;
    box.innerHTML = `<strong>You answered ${correct} of ${total} correctly.</strong>
      <span>${passed ? (newly ? 'Topic completed. It now shows as completed in the Learning Hub.' : 'Well done. This topic is already marked complete.') : 'Review the lesson above and try again to complete this topic.'}</span>
      <button class="btn" type="button" data-retry>${icon('rotate-ccw')} Try again</button>`;
    if (passed && !root.querySelector('[data-done-chip]')) {
      root.querySelector('.lesson__head .eyebrow')?.insertAdjacentHTML('afterend', '');
      root.querySelector('.lesson__intro')?.insertAdjacentHTML('afterend', `<span class="chip chip--teal" data-done-chip>${icon('check', { size: 14 })} Completed</span>`);
    }
    box.querySelector('[data-retry]').focus();
  }

  host.addEventListener('click', (e) => {
    const opt = e.target.closest('[data-o]');
    if (opt) {
      const qi = Number(opt.closest('[data-q]').dataset.q);
      if (answered[qi] !== null) return;
      const oi = Number(opt.dataset.o);
      answered[qi] = oi;
      if (qs[qi].options[oi] === qs[qi].answer) correct++;
      render();
      host.querySelector(`[data-q="${qi}"] .quiz-option.is-correct`)?.focus?.();
      return;
    }
    if (e.target.closest('[data-retry]')) {
      begin();
      host.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  });
  begin();
}

/* ---------- entry ---------- */
export async function learnView({ params }) {
  let content;
  try {
    content = await loadLearning();
  } catch {
    return messageView('Learning content is not available', 'data/learning-content.json could not be loaded.');
  }
  const topics = content.topics;
  if (!params[0]) return hubView(topics);
  const index = topics.findIndex((t) => t.id === params[0]);
  if (index < 0) return messageView('Topic not found', `There is no topic called "${params[0]}".`);
  return topicView(topics, index);
}
