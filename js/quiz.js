// Quiz Arena UI: setup, play, results, best scores and history.
// Questions come from quiz-bank.js. A quiz that is abandoned (by navigating
// away or quitting) is not recorded.
import { icon } from './icons.js';
import { href } from './navigation.js';
import { tryLoadCountries, loadQuizFacts } from './data.js';
import { createWorldMap } from './map.js';
import { getState, mutate } from './storage.js';
import { escapeHtml, confirmDialog, flagEmojiSupported } from './ui.js';
import { CATEGORIES, DIFFICULTIES, COUNTS, generateQuiz, bestKey, pointsFor, buildSeeds } from './quiz-bank.js';

const catById = new Map(CATEGORIES.map((c) => [c.id, c]));
const config = { category: 'mixed', count: 10, difficulty: 'medium', timer: null };

/* ---------- sound (respects the Sound effects setting) ---------- */
let audio;
function tone(kind) {
  if (!getState().settings.sound) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === 'correct' ? [660, 880] : kind === 'wrong' ? [220, 165] : [440];
    const t0 = audio.currentTime;
    notes.forEach((freq, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.11 + 0.18);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + i * 0.11);
      osc.stop(t0 + i * 0.11 + 0.2);
    });
  } catch {
    /* audio is optional */
  }
}

const fmtDuration = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`);
const fmtDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export async function quizView() {
  const [data, facts] = await Promise.all([tryLoadCountries(), loadQuizFacts()]);
  const el = document.createElement('section');
  el.className = 'view';

  if (!data && !facts.length) {
    el.innerHTML = `<header class="page-head"><span class="eyebrow">Learn</span><h1>Quiz Arena</h1></header>
      <div class="empty">${icon('alert-triangle', { size: 40 })}<h3>No quiz data available</h3><p>Neither data/countries.json nor data/quizzes.json could be loaded.</p><a class="btn" href="${href('home')}">Back to Home</a></div>`;
    return { node: el, title: 'Quiz Arena' };
  }

  const countries = data?.countries ?? [];
  const flagsOk = flagEmojiSupported();
  if (config.timer === null) config.timer = Boolean(getState().settings.quizTimer);

  const baseCtx = { countries, byId: data?.byId ?? new Map(), facts, mapIds: new Set(), flagsOk };
  let mapEngine = null;
  let mapHost = null;
  let session = null;
  let tickId = null;
  let mapFailed = false;

  const stopTimer = () => {
    clearInterval(tickId);
    tickId = null;
  };

  /* ---------- availability ---------- */
  function categoryState(id) {
    if (id === 'facts') return facts.length >= 4 ? { ok: true } : { ok: false, why: 'No fact questions are bundled.' };
    if (!countries.length) return { ok: false, why: 'Needs the country dataset.' };
    if (id === 'flag' && !flagsOk) return { ok: false, why: 'Your system shows flag emoji as letters, so flags cannot be used.' };
    if (id === 'map' && mapFailed) return { ok: false, why: 'The map file is not available.' };
    // Categories generated from dataset fields: unavailable when the dataset has too few values to build questions.
    if (!['map', 'mixed', 'facts', 'flag'].includes(id) && buildSeeds(id, baseCtx).length < 4) return { ok: false, why: 'The dataset does not contain the data this category needs.' };
    return { ok: true };
  }

  async function ensureMap() {
    if (mapEngine || mapFailed || !countries.length) return;
    mapHost = document.createElement('div');
    mapHost.className = 'mini-map quiz-map';
    mapHost.setAttribute('role', 'img');
    mapHost.setAttribute('aria-label', 'World map with one country highlighted');
    try {
      // The host stays detached until a question needs it (see renderQuestion).
      mapEngine = await createWorldMap(mapHost, { countries, wheelZoom: false });
      baseCtx.mapIds = new Set(countries.filter((c) => mapEngine.has(c.id)).map((c) => c.id));
    } catch {
      mapFailed = true;
      mapHost = null;
    }
  }

  /* ---------- setup ---------- */
  function renderSetup() {
    stopTimer();
    session = null;
    const s = getState();
    const key = () => bestKey(config.category, config.difficulty, config.count);
    const best = s.bestScores[key()];
    const recent = [...s.quizHistory].reverse().slice(0, 10);

    el.innerHTML = `
      <header class="page-head"><span class="eyebrow">Learn</span><h1>Quiz Arena</h1>
        <p>Pick a category, choose how many questions and how hard, then test your geography.</p></header>

      <div class="quiz-cats" role="radiogroup" aria-label="Quiz category">
        ${CATEGORIES.map((c) => {
          const st = categoryState(c.id);
          return `<button type="button" class="quiz-cat ${config.category === c.id ? 'is-active' : ''}" role="radio" aria-checked="${config.category === c.id}"
            data-cat="${c.id}" ${st.ok ? '' : 'disabled'}>
            <span class="card__icon">${icon(c.icon)}</span>
            <span class="quiz-cat__title">${escapeHtml(c.title)}</span>
            <span class="quiz-cat__blurb">${escapeHtml(st.ok ? c.blurb : st.why)}</span>
          </button>`;
        }).join('')}
      </div>

      <div class="card quiz-options-card">
        <div class="quiz-opt"><span class="quiz-opt__label" id="lbl-count">Questions</span>
          <div class="seg seg--text" role="radiogroup" aria-labelledby="lbl-count">
            ${COUNTS.map((n) => `<button type="button" role="radio" aria-checked="${config.count === n}" data-count="${n}" aria-pressed="${config.count === n}">${n}</button>`).join('')}
          </div></div>
        <div class="quiz-opt"><span class="quiz-opt__label" id="lbl-diff">Difficulty</span>
          <div class="seg seg--text" role="radiogroup" aria-labelledby="lbl-diff">
            ${Object.entries(DIFFICULTIES).map(([k, v]) => `<button type="button" role="radio" aria-checked="${config.difficulty === k}" data-diff="${k}" aria-pressed="${config.difficulty === k}">${v.label}</button>`).join('')}
          </div></div>
        <label class="quiz-opt quiz-opt--toggle"><input type="checkbox" data-timer ${config.timer ? 'checked' : ''} />
          <span>${icon('clock', { size: 18 })} Countdown timer <small>(${DIFFICULTIES[config.difficulty].seconds}s per question, faster answers earn up to 50% bonus points)</small></span></label>
        <p class="fineprint" style="margin:0">${escapeHtml(DIFFICULTIES[config.difficulty].blurb)} Each correct answer scores ${DIFFICULTIES[config.difficulty].points} points.</p>
        <div class="quiz-start">
          <button class="btn btn--primary" type="button" data-start>${icon('play')} Start quiz</button>
          <span class="quiz-best" data-best>${best !== undefined ? `Your best for this setup: <b>${best} points</b>` : 'No score yet for this setup'}</span>
        </div>
        <p class="notice" data-msg hidden></p>
      </div>

      <section class="section" aria-labelledby="hist-h">
        <div class="section__head"><h2 id="hist-h">Recent quizzes</h2></div>
        ${
          recent.length
            ? `<div class="card" style="padding:0;overflow:hidden"><table class="hist"><thead><tr><th>Date</th><th>Category</th><th>Level</th><th>Score</th><th>Points</th></tr></thead><tbody>
              ${recent
                .map(
                  (h) => `<tr><td>${escapeHtml(fmtDate(h.date))}</td><td>${escapeHtml(catById.get(h.category)?.title ?? h.category)}</td><td>${escapeHtml(DIFFICULTIES[h.difficulty]?.label ?? '')}</td>
                  <td>${h.correct}/${h.total} <span class="chip">${h.percent}%</span></td><td>${h.points}</td></tr>`
                )
                .join('')}</tbody></table></div>`
            : `<div class="empty">${icon('trophy', { size: 40 })}<h3>No quizzes yet</h3><p>Your finished quizzes will appear here, with your best scores saved on this device.</p></div>`
        }
      </section>`;
  }

  function refreshBest() {
    const best = getState().bestScores[bestKey(config.category, config.difficulty, config.count)];
    const node = el.querySelector('[data-best]');
    if (node) node.innerHTML = best !== undefined ? `Your best for this setup: <b>${best} points</b>` : 'No score yet for this setup';
  }

  /* ---------- play ---------- */
  async function start() {
    const msg = el.querySelector('[data-msg]');
    msg.hidden = true;
    const needsMap = config.category === 'map' || config.category === 'mixed';
    const startBtn = el.querySelector('[data-start]');
    startBtn.disabled = true;
    if (needsMap) await ensureMap();
    if (config.category === 'map' && mapFailed) {
      msg.textContent = 'The map file could not be loaded, so Map Identification is unavailable.';
      msg.hidden = false;
      startBtn.disabled = false;
      renderSetup();
      return;
    }
    const quiz = generateQuiz(baseCtx, { category: config.category, difficulty: config.difficulty, count: config.count });
    if (quiz.questions.length < 4) {
      msg.textContent = 'There is not enough data to build this quiz.';
      msg.hidden = false;
      startBtn.disabled = false;
      return;
    }
    session = {
      cfg: { ...config },
      questions: quiz.questions,
      note: quiz.note,
      index: 0,
      answers: [],
      points: 0,
      correct: 0,
      startedAt: Date.now(),
      answered: false,
      remaining: 0,
      saved: null,
    };
    renderQuestion();
  }

  function renderQuestion() {
    const q = session.questions[session.index];
    const total = session.questions.length;
    const cfg = session.cfg;
    const secs = DIFFICULTIES[cfg.difficulty].seconds;
    session.answered = false;
    session.remaining = secs;

    let visual = '';
    if (q.visual?.type === 'flag') visual = `<div class="quiz-flag" role="img" aria-label="A national flag">${escapeHtml(q.visual.flag)}</div>`;
    else if (q.visual?.type === 'clues') visual = `<dl class="facts quiz-clues">${q.visual.clues.map((c) => `<div><dt>${escapeHtml(c.label)}</dt><dd>${escapeHtml(c.value)}</dd></div>`).join('')}</dl>`;
    else if (q.visual?.type === 'map') visual = `<div data-map-slot></div>`;

    el.innerHTML = `
      <div class="quiz-top">
        <div class="quiz-top__row">
          <span class="chip chip--accent">${escapeHtml(catById.get(q.category)?.title ?? '')}</span>
          <span class="quiz-top__count" aria-live="polite">Question ${session.index + 1} of ${total}</span>
          <span class="quiz-top__score">${icon('trophy', { size: 16 })} ${session.points} pts</span>
          <button class="btn btn--ghost" type="button" data-quit>${icon('x')} Quit</button>
        </div>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${session.index}" aria-label="Quiz progress"><div class="progress__bar" style="width:${(session.index / total) * 100}%"></div></div>
        ${cfg.timer ? `<div class="quiz-timer"><span>${icon('clock', { size: 16 })} <b data-secs>${secs}</b>s</span><div class="progress"><div class="progress__bar quiz-timer__bar" data-timerbar style="width:100%"></div></div></div>` : ''}
      </div>
      <div class="card quiz-card">
        <h2 class="quiz-prompt" id="q-prompt">${escapeHtml(q.prompt)}</h2>
        ${visual}
        <div class="quiz-options" role="group" aria-labelledby="q-prompt">
          ${q.options.map((o, i) => `<button type="button" class="quiz-option" data-i="${i}"><kbd aria-hidden="true">${i + 1}</kbd><span>${escapeHtml(o)}</span><span class="quiz-option__mark" aria-hidden="true"></span></button>`).join('')}
        </div>
        <div class="quiz-feedback" role="status" aria-live="polite"></div>
        <div class="quiz-next" hidden><button class="btn btn--primary" type="button" data-next>${session.index + 1 === total ? 'See results' : 'Next question'} ${icon('arrow-right')}</button></div>
      </div>
      ${session.index === 0 && session.note ? `<p class="fineprint">${escapeHtml(session.note)}</p>` : ''}`;

    if (q.visual?.type === 'map' && mapEngine) {
      el.querySelector('[data-map-slot]').appendChild(mapHost);
      mapEngine.reset();
      mapEngine.select(q.visual.countryId, { zoom: q.visual.zoom, notify: false });
    }

    stopTimer();
    if (cfg.timer) {
      const t0 = Date.now();
      tickId = setInterval(() => {
        if (!el.isConnected || !session) return stopTimer();
        const left = Math.max(0, secs - (Date.now() - t0) / 1000);
        session.remaining = left;
        const bar = el.querySelector('[data-timerbar]');
        if (bar) {
          bar.style.width = `${(left / secs) * 100}%`;
          el.querySelector('[data-secs]').textContent = Math.ceil(left);
          bar.classList.toggle('is-low', left / secs < 0.25);
        }
        if (left <= 0) answer(null);
      }, 100);
    }
  }

  function answer(index) {
    if (!session || session.answered) return;
    session.answered = true;
    stopTimer();
    const q = session.questions[session.index];
    const cfg = session.cfg;
    const timedOut = index === null;
    const isCorrect = !timedOut && index === q.answerIndex;
    const gained = isCorrect ? pointsFor(cfg.difficulty, { timed: cfg.timer, remainingFraction: session.remaining / DIFFICULTIES[cfg.difficulty].seconds }) : 0;
    session.points += gained;
    if (isCorrect) session.correct++;
    session.answers.push({ chosen: index, correct: isCorrect, points: gained, timedOut });

    el.querySelectorAll('.quiz-option').forEach((btn, i) => {
      btn.disabled = true;
      const mark = btn.querySelector('.quiz-option__mark');
      if (i === q.answerIndex) {
        btn.classList.add('is-correct');
        mark.innerHTML = icon('check-circle');
      } else if (i === index) {
        btn.classList.add('is-wrong');
        mark.innerHTML = icon('x-circle');
      }
    });
    const verdict = isCorrect ? `Correct! +${gained} points` : timedOut ? `Time's up. The answer is ${q.options[q.answerIndex]}.` : `Not quite. The answer is ${q.options[q.answerIndex]}.`;
    const fb = el.querySelector('.quiz-feedback');
    fb.className = `quiz-feedback ${isCorrect ? 'is-correct' : 'is-wrong'}`;
    fb.innerHTML = `<strong>${escapeHtml(verdict)}</strong><span>${escapeHtml(q.explanation)}</span>`;
    el.querySelector('.quiz-top__score').innerHTML = `${icon('trophy', { size: 16 })} ${session.points} pts`;
    const next = el.querySelector('.quiz-next');
    next.hidden = false;
    next.querySelector('button').focus();
    tone(isCorrect ? 'correct' : 'wrong');
  }

  /* ---------- results ---------- */
  function finish() {
    if (!session.saved) {
      const cfg = session.cfg;
      const total = session.questions.length;
      const percent = Math.round((session.correct / total) * 100);
      const key = bestKey(cfg.category, cfg.difficulty, cfg.count);
      const previous = getState().bestScores[key];
      const entry = {
        id: `${Date.now()}`,
        date: new Date().toISOString(),
        category: cfg.category,
        difficulty: cfg.difficulty,
        count: cfg.count,
        total,
        correct: session.correct,
        percent,
        points: session.points,
        timer: cfg.timer,
        seconds: Math.round((Date.now() - session.startedAt) / 1000),
      };
      mutate((s) => {
        s.quizHistory.push(entry);
        if (previous === undefined || session.points > previous) s.bestScores[key] = session.points;
      });
      session.saved = { entry, previous, isBest: previous === undefined || session.points > previous };
    }
    renderResults();
  }

  function renderResults() {
    const { entry, previous, isBest } = session.saved;
    const cfg = session.cfg;
    const pct = entry.percent;
    const message = pct === 100 ? 'Perfect score!' : pct >= 80 ? 'Excellent work.' : pct >= 60 ? 'Good job. Keep practising.' : pct >= 40 ? 'A decent start. Try again to improve.' : 'Keep exploring. Every round teaches something.';
    const circ = 2 * Math.PI * 52;

    el.innerHTML = `
      <header class="page-head"><span class="eyebrow">${escapeHtml(catById.get(cfg.category)?.title ?? '')} · ${escapeHtml(DIFFICULTIES[cfg.difficulty].label)}</span><h1>Quiz complete</h1></header>
      <div class="card quiz-result">
        <div class="quiz-ring" role="img" aria-label="${pct} percent correct">
          <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" fill="none" stroke="var(--surface-2)" stroke-width="10"/>
            <circle cx="60" cy="60" r="52" fill="none" stroke="var(--accent)" stroke-width="10" stroke-linecap="round" transform="rotate(-90 60 60)" stroke-dasharray="${((pct / 100) * circ).toFixed(1)} ${circ.toFixed(1)}"/></svg>
          <span><b>${pct}%</b><small>${entry.correct} of ${entry.total}</small></span>
        </div>
        <div class="quiz-result__text">
          <h2>${escapeHtml(message)}</h2>
          <p>You scored <b>${entry.points} points</b> in ${escapeHtml(fmtDuration(entry.seconds))}.
            ${isBest ? (previous === undefined ? '<span class="chip chip--teal">First score for this setup</span>' : `<span class="chip chip--teal">New best! Previous: ${previous}</span>`) : `<span class="chip">Best for this setup: ${previous}</span>`}</p>
          <div class="hero__actions" style="margin-top:var(--space-4)">
            <button class="btn btn--primary" type="button" data-again>${icon('rotate-ccw')} Play again</button>
            <button class="btn" type="button" data-setup>Change settings</button>
            <a class="btn" href="${href('progress')}">${icon('bar-chart')} My progress</a>
          </div>
        </div>
      </div>
      <section class="section" aria-labelledby="rev-h"><div class="section__head"><h2 id="rev-h">Review your answers</h2></div>
        <div class="review">
          ${session.questions
            .map((q, i) => {
              const a = session.answers[i];
              const yours = a.chosen === null ? 'No answer (time ran out)' : q.options[a.chosen];
              return `<details class="review__item ${a.correct ? 'is-correct' : 'is-wrong'}">
                <summary>${icon(a.correct ? 'check-circle' : 'x-circle', { size: 18 })}<span><b>${i + 1}.</b> ${escapeHtml(q.visual?.type === 'flag' ? `Flag ${q.visual.flag}` : q.prompt)}</span><span class="review__pts">${a.correct ? `+${a.points}` : '0'}</span></summary>
                <div class="review__body">
                  ${q.visual?.type === 'clues' ? `<p class="fineprint" style="margin:0">${escapeHtml(q.summary)}</p>` : ''}
                  <p><b>Your answer:</b> ${escapeHtml(yours)}</p>
                  ${a.correct ? '' : `<p><b>Correct answer:</b> ${escapeHtml(q.options[q.answerIndex])}</p>`}
                  <p class="fineprint" style="margin:0">${escapeHtml(q.explanation)}</p>
                </div></details>`;
            })
            .join('')}
        </div></section>`;
    el.querySelector('[data-again]').focus();
  }

  /* ---------- events ---------- */
  el.addEventListener('click', async (e) => {
    const t = e.target;
    const cat = t.closest('[data-cat]');
    if (cat && !cat.disabled) {
      config.category = cat.dataset.cat;
      el.querySelectorAll('[data-cat]').forEach((b) => {
        const on = b === cat;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-checked', String(on));
      });
      return refreshBest();
    }
    const count = t.closest('[data-count]');
    if (count) {
      config.count = Number(count.dataset.count);
      el.querySelectorAll('[data-count]').forEach((b) => {
        b.setAttribute('aria-checked', String(b === count));
        b.setAttribute('aria-pressed', String(b === count));
      });
      return refreshBest();
    }
    const diff = t.closest('[data-diff]');
    if (diff) {
      config.difficulty = diff.dataset.diff;
      return renderSetup();
    }
    if (t.closest('[data-start]')) return start();
    if (t.closest('[data-setup]')) return renderSetup();
    if (t.closest('[data-again]')) {
      renderSetup();
      return start();
    }
    if (t.closest('[data-next]')) {
      session.index++;
      return session.index >= session.questions.length ? finish() : renderQuestion();
    }
    const opt = t.closest('.quiz-option');
    if (opt && session && !session.answered) return answer(Number(opt.dataset.i));
    if (t.closest('[data-quit]')) {
      const wasTimed = Boolean(tickId);
      stopTimer();
      const ok = await confirmDialog({ title: 'Quit this quiz?', message: 'Your answers so far will not be saved.', confirmLabel: 'Quit quiz', danger: true });
      if (ok) return renderSetup();
      if (wasTimed && session && !session.answered) {
        // resume with the time that was left
        const secs = DIFFICULTIES[session.cfg.difficulty].seconds;
        const left = session.remaining;
        const resumeAt = Date.now() - (secs - left) * 1000;
        tickId = setInterval(() => {
          if (!el.isConnected || !session) return stopTimer();
          const now = Math.max(0, secs - (Date.now() - resumeAt) / 1000);
          session.remaining = now;
          const bar = el.querySelector('[data-timerbar]');
          if (bar) {
            bar.style.width = `${(now / secs) * 100}%`;
            el.querySelector('[data-secs]').textContent = Math.ceil(now);
          }
          if (now <= 0) answer(null);
        }, 100);
      }
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.matches('[data-timer]')) config.timer = e.target.checked;
  });
  document.addEventListener('keydown', function onKey(e) {
    if (!el.isConnected) return document.removeEventListener('keydown', onKey);
    if (!session || session.answered || e.ctrlKey || e.metaKey || e.altKey) return;
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= 4 && el.querySelector('.quiz-option')) {
      const btn = el.querySelectorAll('.quiz-option')[n - 1];
      if (btn) {
        e.preventDefault();
        answer(n - 1);
      }
    }
  });

  renderSetup();
  if (data && countries.length) ensureMap().then(() => !session && el.isConnected && el.querySelector('[data-cat="map"]') && mapFailed && renderSetup());
  return { node: el, title: 'Quiz Arena' };
}
