/* Plex De Ribs — Wrapped
 *
 * Fetches one viewer's frozen year and builds the deck. Every card declares the
 * date it is "about"; the scrub bar reads that to place its playhead, so the
 * header is a real index of the year rather than a progress meter.
 */

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const MONTHS_LONG = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const deck = document.getElementById('deck');
const dotsNav = document.querySelector('[data-dots]');

boot();

async function boot() {
  const year = Number(location.pathname.split('/').filter(Boolean).pop());
  const token = new URLSearchParams(location.search).get('t');

  if (!Number.isInteger(year)) return showState('That link looks wrong', 'The address is missing a year. Open the link from your email again.');
  if (!token) return showState('This link is missing its key', 'Wrapped links are personal. Open the one from your email rather than typing the address in.');

  let data;
  try {
    const res = await fetch(`/api/public/wrapped/${year}?t=${encodeURIComponent(token)}`);
    if (res.status === 401) return showState('This link did not open', 'Tap the link straight from your email — copying it by hand can drop characters off the end. If it still will not open, ask for a fresh one.');
    if (res.status === 404) {
      const body = await res.json().catch(() => ({}));
      return body.error === 'no_wrapped'
        ? showState(`Nothing to show for ${year}`, 'You did not play anything on the server this year, so there is no Wrapped to build.')
        : showState(`${year} is not ready yet`, 'This year has not been put together. Check back once it has.');
    }
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
  } catch {
    return showState('Could not load your Wrapped', 'The server did not answer. Refresh the page to try again.');
  }

  document.title = `${data.brand.name} — ${data.year} Wrapped`;
  document.documentElement.style.setProperty('--accent', data.brand.accent);
  document.querySelector('[data-brand]').textContent = data.brand.name;
  buildTicks();
  render(data);
}

// --- Cards -------------------------------------------------------------------

function render(d) {
  const v = d.viewer;
  const first = (v.name || '').trim().split(/\s+/)[0] || v.name;
  const cards = [];

  cards.push({
    at: 0,
    label: `${d.year}`,
    html: `<section class="card card--title">
      <img class="wrapped-banner" src="/wrapped-banner.png" alt="Server De Ribs — holiday banner" data-anim="1" />
      <p class="title__brand" data-anim="1">${esc(d.brand.name)} · Wrapped</p>
      <div class="monogram" data-anim="2" aria-hidden="true">${esc(d.viewerInitials || '?')}</div>
      <h1 class="title__lockup" data-anim="3">
        <span class="title__year">${d.year}</span>
        <span class="title__hello" style="--name-len:${Math.max(first.length, 5)}">${esc(first)}</span>
      </h1>
      <p class="lede" data-anim="4">This one's yours. Scroll on.</p>
    </section>`
  });

  cards.push(...quizCards(v));

  cards.push({
    at: 0.5,
    label: 'The whole year',
    html: `<section class="card">
      <p class="eyebrow" data-anim="1">${esc(fmtRange(d.rangeStart, d.rangeEnd))}</p>
      <h2 class="huge" data-anim="2"><span class="num" data-count="${hoursOf(v.watched)}">0</span><span class="unit">hours watched</span></h2>
      <p class="lede" data-anim="3">Across <strong>${v.plays.toLocaleString()} plays</strong> on ${esc(d.brand.name)}.${
        v.funComparison ? ` That's <strong>${esc(v.funComparison)}</strong>.` : ''
      }</p>
    </section>`
  });

  cards.push({
    at: 0.5,
    label: 'Where you placed',
    html: `<section class="card">
      <p class="eyebrow" data-anim="1">Among ${v.activeViewers} viewers</p>
      <h2 class="big" data-anim="2">${v.rank === 1 ? 'You watched the most' : `Number ${v.rank}`}</h2>
      <div class="trio" data-anim="3">
        ${cell(`#${v.rank}`, `of ${v.activeViewers}`)}
        ${cell(`${v.sharePct}%`, 'of the server')}
        ${cell(String(v.daysActive), 'days with a play')}
      </div>
    </section>`
  });

  // Written once when the snapshot was built; absent when AI copy is off, and
  // the deck simply doesn't include this card.
  if (v.aiHeadline || v.aiBlurb) {
    cards.push({
      at: 0.5,
      label: v.aiHeadline || 'Your year',
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">Your year, in a word</p>
        ${v.aiHeadline ? `<h2 class="big" data-anim="2">${esc(v.aiHeadline)}</h2>` : ''}
        ${v.aiBlurb ? `<p class="lede lede--wide" data-anim="3">${esc(v.aiBlurb)}</p>` : ''}
      </section>`
    });
  }

  if (v.byMonth?.some((n) => n > 0)) {
    const peak = v.peakMonth?.month ?? -1;
    const max = Math.max(...v.byMonth, 1);
    cards.push({
      at: peak >= 0 ? (peak + 0.5) / 12 : 0.5,
      label: 'Month by month',
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">${peak >= 0 ? `Busiest in ${MONTHS_LONG[peak]}` : 'Month by month'}</p>
        <h2 class="mid" data-anim="2">The shape of your year</h2>
        <div class="shape" data-anim="3" data-shape>
          ${v.byMonth.map((n, i) => `<div class="shape__bar${i === peak ? ' is-peak' : ''}" data-h="${n > 0 ? Math.max(4, Math.round((n / max) * 100)) : 1}" title="${MONTHS_LONG[i]}: ${n} plays"></div>`).join('')}
        </div>
        <div class="shape__labels" data-anim="3">${MONTHS.map((m) => `<span>${m[0]}</span>`).join('')}</div>
      </section>`
    });
  }

  if (v.persona && v.peakHour) {
    cards.push({
      at: 0.5,
      label: v.persona,
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">Peak hour · ${esc(hourLabel(v.peakHour.hour))}</p>
        <h2 class="big" data-anim="2">${esc(v.persona)}</h2>
        <p class="lede" data-anim="3">More of your plays started at <strong>${esc(hourLabel(v.peakHour.hour))}</strong> than any other hour of the day.</p>
      </section>`
    });
  }

  if (v.topShows?.length) {
    cards.push({
      at: 0.5,
      label: 'Your shows',
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">${v.distinctShows} shows in all</p>
        <h2 class="mid" data-anim="2">Your top shows</h2>
        <ol class="rank" data-anim="3">
          ${v.topShows.slice(0, 5).map((x, i) => row(i, x.title, `${x.plays} eps`)).join('')}
        </ol>
      </section>`
    });
  }

  if (v.topMovies?.length) {
    cards.push({
      at: 0.5,
      label: 'Your movies',
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">${v.distinctMovies} movies in all</p>
        <h2 class="mid" data-anim="2">Your top movies</h2>
        <ol class="rank" data-anim="3">
          ${v.topMovies.slice(0, 5).map((x, i) => row(i, x.title, x.watched)).join('')}
        </ol>
      </section>`
    });
  }

  if (v.biggestBinge) {
    cards.push({
      at: dayFraction(v.biggestBinge.date),
      label: longDate(v.biggestBinge.date),
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">${esc(longDate(v.biggestBinge.date))}</p>
        <h2 class="huge" data-anim="2"><span class="num" data-count="${v.biggestBinge.episodes}">0</span><span class="unit">episodes in one day</span></h2>
        <p class="lede" data-anim="3">All of them <strong>${esc(v.biggestBinge.title)}</strong>. That was your biggest sitting of the year.</p>
      </section>`
    });
  }

  if (v.longestStreak) {
    cards.push({
      at: dayFraction(v.longestStreak.start),
      label: `${v.longestStreak.days}-day run`,
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">${esc(longDate(v.longestStreak.start))} – ${esc(longDate(v.longestStreak.end))}</p>
        <h2 class="huge" data-anim="2"><span class="num" data-count="${v.longestStreak.days}">0</span><span class="unit">days in a row</span></h2>
        <p class="lede" data-anim="3">You played something every single day for ${v.longestStreak.days} days. That was your longest run of the year.</p>
      </section>`
    });
  }

  if (v.longestDay) {
    cards.push({
      at: dayFraction(v.longestDay.date),
      label: longDate(v.longestDay.date),
      html: `<section class="card">
        <p class="eyebrow" data-anim="1">${esc(longDate(v.longestDay.date))}</p>
        <h2 class="big" data-anim="2">Your longest day</h2>
        <p class="lede" data-anim="3"><strong>${esc(v.longestDay.watched)}</strong> of watching, across ${v.longestDay.plays} plays. Nothing else came close.</p>
      </section>`
    });
  }

  if (v.discoveries?.length) cards.push({ at: 1, label: 'Before the hype', html: `<section class="card">
    <p class="eyebrow">Early on this server</p><h2 class="mid" data-anim="1">You were there<br>before the hype.</h2>
    <ul class="discoveries">${v.discoveries.slice(0,3).map(x => `<li><strong>${esc(x.title)}</strong><p>You started ${esc(longDate(x.firstDate))}. It reached its third viewer ${esc(longDate(x.breakoutDate))}.</p><span>${x.viewers} viewers in the recorded year</span></li>`).join('')}</ul>
  </section>` });

  const s = d.server;
  for (const award of s.awards || []) cards.push({ at: 1, label: award.title, html: `<section class="card award-card">
    <p class="eyebrow">The ${d.year} server awards</p><h2 class="mid" data-anim="1">${esc(award.title)}</h2>
    <button type="button" class="wrapped-button" data-award aria-expanded="false">Open the envelope</button>
    <div class="award-result" hidden><p class="award-winner">${award.winners.map(esc).join(' &amp; ')}</p><p class="lede">${esc(award.detail)}</p></div>
  </section>` });
  cards.push({
    at: 1,
    label: 'Everyone',
    html: `<section class="card">
      <p class="eyebrow" data-anim="1">Everyone together</p>
      <h2 class="mid" data-anim="2">The server's year</h2>
      <div class="trio" data-anim="3">
        ${cell(s.watched, 'watched')}
        ${cell(s.plays.toLocaleString(), 'plays')}
        ${cell(String(s.activeViewers), 'viewers')}
      </div>
      ${s.aiLine ? `<p class="lede lede--wide" data-anim="4">${esc(s.aiLine)}</p>` : ''}
      ${s.topShows?.length ? `<ol class="rank" data-anim="4">${s.topShows.slice(0, 3).map((x, i) => row(i, x.title, `${x.plays} eps`)).join('')}</ol>` : ''}
    </section>`
  });

  cards.push({ at: 1, label: 'Your collectible', html: `<section class="card collectible-section">
    <p class="eyebrow">The closing credits / yours to keep</p><h2 class="mid">Your player card.</h2>
    <canvas id="player-card" width="1500" height="2100" role="img" aria-label="Your downloadable Wrapped trading card"></canvas>
    <label class="privacy-toggle"><input type="checkbox" id="hide-titles"> Hide titles and AI nickname on my card</label>
    <button type="button" class="wrapped-button" id="download-card">Download PNG</button><p class="download-status" role="status"></p>
  </section>` });

  cards.push({
    at: 1,
    label: 'Fin',
    html: `<section class="card">
      <p class="eyebrow" data-anim="1">That was ${d.year}</p>
      <h2 class="big" data-anim="2">See you next year,<br /><span class="title__name" style="--name-len:${Math.max(first.length, 6)}">${esc(first)}</span></h2>
      <p class="outro__note" data-anim="3">
        ${esc(d.brand.name)} · ${esc(fmtRange(d.rangeStart, d.rangeEnd))}<br />
        ${d.partial ? 'History does not reach back to January, so this covers what the server has.' : 'Counted from every play on the server.'}
      </p>
    </section>`
  });

  deck.innerHTML = cards.map((c) => c.html).join('');
  wire(cards);
  wireExtras(d);
}

// --- Behaviour ---------------------------------------------------------------

function wire(cards) {
  const els = [...deck.querySelectorAll('.card')];

  // Which card is in view. `is-live` can't answer this: it is additive, so that
  // a card already animated in doesn't replay when you scroll back to it.
  // Declared first — everything below reads it.
  let current = 0;

  dotsNav.hidden = false;
  dotsNav.innerHTML = els
    .map((_, i) => `<button type="button" aria-label="${esc(cards[i].label)}" data-go="${i}"></button>`)
    .join('');
  dotsNav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    const i = Number(b.dataset.go);
    // Smooth-scrolling nine screens takes seconds and shows mostly empty gaps
    // between cards. Nearby jumps glide; distant ones cut.
    const far = Math.abs(i - current) > 2;
    current = i;
    els[i].scrollIntoView({ behavior: REDUCED || far ? 'auto' : 'smooth', block: 'start', inline: 'nearest' });
  });
  const dots = [...dotsNav.querySelectorAll('button')];

  const fill = document.querySelector('[data-scrub-fill]');
  const head = document.querySelector('[data-scrub-head]');
  const label = document.querySelector('[data-scrub-label]');
  const ticks = [...document.querySelectorAll('[data-scrub-ticks] span')];

  // Activate the first card up front. The observer's initial callback can land
  // before layout settles (web fonts, the freshly written innerHTML), and a
  // missed first fire leaves the opening card invisible with no second chance.
  activate(0);

  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const i = els.indexOf(en.target);
        if (i >= 0) activate(i);
      }
    },
    // The deck is the scroll container, so intersections are measured against
    // it rather than the document viewport.
    { root: deck, threshold: 0.55 }
  );

  function activate(i) {
    const card = els[i];
    if (!card) return;
    current = i;
    card.classList.add('is-live');
    countUp(card);
    growBars(card);

    const pct = Math.max(0, Math.min(1, cards[i].at)) * 100;
    fill.style.width = `${pct}%`;
    head.style.left = `${pct}%`;
    label.textContent = cards[i].label;
    ticks.forEach((t, m) => t.classList.toggle('is-past', (m / 12) * 100 <= pct));
    dots.forEach((dd, k) => dd.setAttribute('aria-current', String(k === i)));
  }
  els.forEach((el) => io.observe(el));

  // Arrow keys and Page Up/Down move card to card, like a slide deck.
  deck.addEventListener('keydown', (e) => {
    if (e.target.closest('button, input, a, select, textarea')) return;
    const next = ['ArrowDown', 'PageDown', ' '].includes(e.key) ? current + 1
      : ['ArrowUp', 'PageUp'].includes(e.key) ? current - 1
      : e.key === 'Home' ? 0
      : e.key === 'End' ? els.length - 1
      : null;
    if (next == null || next < 0 || next >= els.length) return;
    e.preventDefault();
    // Claim the target immediately. Smooth scrolling resolves well after the
    // keypress, so without this a held arrow key re-aims at the same card.
    current = next;
    els[next].scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start', inline: 'nearest' });
  });
  deck.focus({ preventScroll: true });
}

/** Counts a number up when its card arrives. Skipped entirely under reduced motion. */
function countUp(card) {
  for (const el of card.querySelectorAll('[data-count]')) {
    if (el.dataset.done) continue;
    el.dataset.done = '1';
    const target = Number(el.dataset.count) || 0;
    if (REDUCED || target <= 0) { el.textContent = target.toLocaleString(); continue; }

    const dur = 1100;
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      // Ease-out cubic: fast first, settling — reads like a counter landing.
      el.textContent = Math.round(target * (1 - (1 - p) ** 3)).toLocaleString();
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

function growBars(card) {
  for (const bar of card.querySelectorAll('.shape__bar')) {
    if (bar.dataset.done) continue;
    bar.dataset.done = '1';
    const h = `${bar.dataset.h}%`;
    if (REDUCED) { bar.style.height = h; continue; }
    const i = [...bar.parentElement.children].indexOf(bar);
    setTimeout(() => { bar.style.height = h; }, i * 48);
  }
}

function buildTicks() {
  document.querySelector('[data-scrub-ticks]').innerHTML = MONTHS.map((m) => `<span>${m[0]}</span>`).join('');
}

function showState(heading, body) {
  deck.innerHTML = `<div class="state">
    <h1 class="state__h">${esc(heading)}</h1>
    <p class="state__p">${esc(body)}</p>
  </div>`;
  document.querySelector('.scrub').style.display = 'none';
}

// --- Helpers -----------------------------------------------------------------

const cell = (v, l) => `<div class="trio__cell"><div class="trio__v">${esc(v)}</div><div class="trio__l">${esc(l)}</div></div>`;
const row = (i, title, right) =>
  `<li class="rank__row"><span class="rank__n">${String(i + 1).padStart(2, '0')}</span><span class="rank__t">${esc(title)}</span><span class="rank__v">${esc(right)}</span></li>`;

/** "1098h 9m" -> 1098. The card counts whole hours; minutes don't read at that size. */
function hoursOf(watched) {
  const m = /(\d+)\s*h/.exec(watched || '');
  if (m) return Number(m[1]);
  const mm = /(\d+)\s*m/.exec(watched || '');
  return mm ? Math.max(1, Math.round(Number(mm[1]) / 60)) : 0;
}

function dayFraction(iso) {
  const [y, m, d] = (iso || '').split('-').map(Number);
  if (!y || !m || !d) return 0.5;
  const start = Date.UTC(y, 0, 1);
  return Math.min(1, Math.max(0, (Date.UTC(y, m - 1, d) - start) / (Date.UTC(y + 1, 0, 1) - start)));
}

function longDate(iso) {
  const [, m, d] = (iso || '').split('-').map(Number);
  return m && d ? `${MONTHS_LONG[m - 1]} ${d}` : iso || '';
}

function fmtRange(a, b) {
  return `${longDate(a)} – ${longDate(b)}`;
}

function hourLabel(h) {
  if (h === 0) return 'midnight';
  if (h === 12) return 'noon';
  return h < 12 ? `${h}am` : `${h - 12}pm`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}


// Questions precede every answer-bearing card. Tied results are all accepted.
function quizCards(v) {
  const questions = [];
  if (v.topShows?.length >= 2) {
    const max = Math.max(...v.topShows.map(x => x.plays));
    const options = v.topShows.slice(0,4).map(x => ({ text: x.title, correct: x.plays === max }));
    if (options.some(x => !x.correct)) questions.push({ question: 'Which show ruled your year?', options, answer: `${v.topShows.filter(x => x.plays === max).map(x => x.title).join(' & ')} — ${max} episode plays.` });
  }
  if (v.byMonth?.filter(n => n > 0).length >= 2) {
    const max = Math.max(...v.byMonth);
    const winners = v.byMonth.flatMap((n,i) => n === max ? [i] : []);
    const others = v.byMonth.map((n,i) => i).filter(i => !winners.includes(i)).slice(0, 3);
    if (others.length) questions.push({ question: 'When did you watch the most?', options: [winners[0], ...others].map(i => ({ text: MONTHS_LONG[i], correct: v.byMonth[i] === max })), answer: `${winners.map(i => MONTHS_LONG[i]).join(' & ')} — ${max} plays.` });
  }
  return questions.map((q,i) => {
    // Stable shuffle makes the top-ranked answer less predictable without changing facts.
    const options = q.options.slice();
    const shift = (v.userId + i) % options.length;
    options.push(...options.splice(0, shift));
    return { at: 0, label: `Guess ${i+1}`, html: `<section class="card quiz-card">
      <p class="eyebrow">Before we roll the tape / ${i+1} of ${questions.length}</p>
      <h2 class="mid">${esc(q.question)}</h2><p class="lede">Take a guess. The receipts are coming.</p>
      <div class="quiz-options">${options.map(o => `<button type="button" class="wrapped-button" data-guess="${o.correct}">${esc(o.text)}</button>`).join('')}</div>
      <p class="quiz-feedback" role="status"></p><p class="quiz-answer" hidden>${esc(q.answer)}</p>
    </section>` };
  });
}

function wireExtras(d) {
  deck.querySelectorAll('[data-guess]').forEach(button => button.addEventListener('click', () => {
    const card = button.closest('.quiz-card');
    card.querySelectorAll('[data-guess]').forEach(b => { b.disabled = true; if (b.dataset.guess === 'true') b.classList.add('is-correct'); });
    card.querySelector('.quiz-feedback').textContent = button.dataset.guess === 'true' ? 'You know yourself. Nailed it.' : 'Plot twist! Here’s what the history says.';
    card.querySelector('.quiz-answer').hidden = false;
  }));
  deck.querySelectorAll('[data-award]').forEach(button => button.addEventListener('click', () => {
    button.setAttribute('aria-expanded','true'); button.textContent = 'The envelope is open'; button.disabled = true;
    const result = button.nextElementSibling; result.hidden = false; result.setAttribute('role','status');
  }));
  const canvas = document.getElementById('player-card');
  const hide = document.getElementById('hide-titles');
  let banner;
  const image = new Image();
  const bannerReady = new Promise(resolve => {
    image.onload = () => { banner = image; draw(); resolve(); };
    image.onerror = () => resolve();
  });
  const draw = () => drawPlayerCard(canvas, d, hide.checked, banner);
  image.src = '/wrapped-banner.png';
  hide.addEventListener('change', draw); draw();
  document.fonts.ready.then(draw);
  document.getElementById('download-card').addEventListener('click', async () => {
    await Promise.all([bannerReady, document.fonts.ready]);
    draw();
    canvas.toBlob(blob => {
      const status = deck.querySelector('.download-status');
      if (!blob) { status.textContent = 'Could not create your image. Please try again.'; return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `wrapped-${d.year}.png`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status.textContent = 'Your PNG is ready. Share the image wherever you like.';
    }, 'image/png');
  });
}

function drawPlayerCard(canvas, d, hideTitles, banner) {
  const ctx = canvas.getContext('2d');
  const v = d.viewer;
  const cream='#f5eedc', navy='#18354c', red='#b83b32', muted='#6b716c';
  ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);ctx.scale(canvas.width/1000,canvas.height/1400);
  function rect(x,y,w,h,fill){ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);}
  function rule(x,y,x2,y2,color=navy,width=2){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();}
  function text(value,x,y,size,color=navy,max=850,font='Arial',weight=700,align='left'){
    const t=String(value??'');ctx.fillStyle=color;ctx.textAlign=align;ctx.font=`${weight} ${size}px ${font}`;
    while(ctx.measureText(t).width>max&&size>12){size--;ctx.font=`${weight} ${size}px ${font}`;}
    ctx.fillText(t,x,y);ctx.textAlign='left';
  }
  rect(0,0,1000,1400,cream);
  // Flat printing inks, wide paper borders, and a lightly speckled card stock.
  let seed=926;for(let i=0;i<7000;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const x=seed%1000;seed=(Math.imul(seed,1664525)+1013904223)>>>0;ctx.fillStyle=i%2?'#78644e0a':'#ffffff25';ctx.fillRect(x,seed%1400,1.2,1.2);}
  rect(35,35,930,1330,navy);rect(42,42,916,1316,cream);
  rect(59,59,882,22,red);
  text('THE ANNUAL COLLECTION',74,118,19,navy,640,'Arial',700);
  text(d.year,925,119,25,red,200,'Georgia',700,'right');
  // The user's supplied banner is included intact, without generative changes.
  if(banner) ctx.drawImage(banner,64,137,872,291);
  else {rect(64,150,872,245,navy);text(d.brand.name,500,290,65,cream,800,'Georgia',700,'center');}
  // A classic away jersey: the number is the viewer's actual rank by plays.
  rect(64,430,872,399,'#e5e4d6');
  text('HOME CLUB',92,467,15,muted,270,'Arial',700);
  text('RANKED BY PLAYS',908,467,14,muted,300,'Arial',700,'right');
  function jerseyPath() {
    ctx.beginPath();
    [[390,491],[450,478],[468,496],[532,496],[550,478],[610,491],
      [736,552],[697,625],[641,600],[650,755],[350,755],[359,600],
      [303,625],[264,552]].forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.closePath();
  }
  ctx.save();ctx.translate(5,7);jerseyPath();ctx.fillStyle='#18354c18';ctx.fill();ctx.restore();
  jerseyPath();ctx.fillStyle='#faf6e8';ctx.fill();ctx.strokeStyle=navy;ctx.lineWidth=3;ctx.stroke();
  ctx.save();jerseyPath();ctx.clip();
  for(let x=270;x<740;x+=19)rule(x,478,x,758,'#18354c30',1.5);
  // Ribbed cuffs, collar, and stitched hems keep it recognizably a uniform.
  rule(274,544,312,621,navy,12);rule(726,544,688,621,navy,12);
  rule(282,540,320,616,red,3);rule(718,540,680,616,red,3);
  rule(350,742,650,742,'#18354c55',1);
  ctx.restore();
  ctx.beginPath();ctx.moveTo(450,479);ctx.quadraticCurveTo(500,537,550,479);ctx.strokeStyle=navy;ctx.lineWidth=10;ctx.stroke();
  ctx.beginPath();ctx.moveTo(451,484);ctx.quadraticCurveTo(500,538,549,484);ctx.strokeStyle=red;ctx.lineWidth=3;ctx.stroke();
  rect(381,535,238,38,'#faf6e8');
  text(v.name.toUpperCase(),500,564,27,navy,224,'Arial',900,'center');
  const jerseyNumber = Number.isInteger(v.rank) && v.rank > 0 ? String(v.rank) : '—';
  // Cream keyline separates the navy athletic numerals from the pinstripes.
  ctx.font='900 148px Arial';
  let numberSize=148;
  while(ctx.measureText(jerseyNumber).width>238 && numberSize>30){numberSize--;ctx.font=`900 ${numberSize}px Arial`;}
  ctx.textAlign='center';ctx.lineJoin='round';ctx.strokeStyle='#faf6e8';ctx.lineWidth=10;
  ctx.strokeText(jerseyNumber,500,716);ctx.fillStyle=navy;ctx.fillText(jerseyNumber,500,716);ctx.textAlign='left';
  // Sleeve patch uses the camera portion of the owner's supplied banner.
  if(banner) {
    ctx.save();ctx.beginPath();ctx.arc(668,563,25,0,Math.PI*2);ctx.clip();
    ctx.fillStyle=navy;ctx.fill();ctx.drawImage(banner,60,153,370,414,644,537,48,54);ctx.restore();
    ctx.beginPath();ctx.arc(668,563,25,0,Math.PI*2);ctx.strokeStyle=navy;ctx.lineWidth=2;ctx.stroke();
  }
  text(`SERVER RANK ${jerseyNumber}  /  ${v.activeViewers} VIEWERS`,500,785,17,navy,760,'Arial',700,'center');
  // Pennant tab and nameplate, like a traditional team set.
  ctx.beginPath();ctx.moveTo(64,804);ctx.lineTo(936,804);ctx.lineTo(936,893);ctx.lineTo(64,893);ctx.closePath();ctx.fillStyle=red;ctx.fill();
  text(v.name.toUpperCase(),91,866,51,cream,700,'Arial',900);
  text(`#${v.rank}`,911,863,45,cream,140,'Georgia',700,'right');
  text('SEASON TOTALS',79,932,17,navy,400,'Arial',700);
  text('VIEWER EDITION',921,932,15,muted,300,'Arial',400,'right');
  rule(78,948,922,948,navy,3);
  const stats=[[v.watched,'WATCH TIME'],[v.plays,'PLAYS'],[v.daysActive,'DAYS ACTIVE']];
  stats.forEach(([value,label],i)=>{const x=78+i*286;text(value,x+136,1003,38,navy,262,'Georgia',700,'center');text(label,x+136,1036,15,muted,262,'Arial',700,'center');if(i<2)rule(x+279,962,x+279,1051,'#a4aaa0',1);});
  rule(78,1065,922,1065,navy,2);
  text('SIGNATURE WATCH',80,1101,15,red,700,'Arial',700);
  text(hideTitles?'Kept in the clubhouse':(v.topShows?.[0]?.title||v.topMovies?.[0]?.title||'A season of discovery'),80,1147,34,navy,840,'Georgia',700);
  const badges=(v.badges||[]).slice(0,3);
  text('SEASON HONORS',80,1194,15,red,700,'Arial',700);
  text(badges.length?badges.join('  /  '):'A place in the collection.',80,1228,22,navy,840,'Georgia',400);
  rule(78,1260,922,1260,navy,3);
  text(d.brand.name.toUpperCase(),80,1298,20,navy,620,'Arial',700);
  text(`${d.year} WRAPPED`,921,1298,17,red,250,'Arial',700,'right');
  text(`${d.rangeStart}  —  ${d.rangeEnd}`,80,1331,15,muted,700,'Courier New',400);
}
