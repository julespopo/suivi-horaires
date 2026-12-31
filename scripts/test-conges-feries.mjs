// Congés payés et jours fériés : un férié l'emporte sur le congé posé autour de lui,
// un jour de congé payé vaut contrat ÷ 5 (8h12 pour 41 h) et n'est imputé à aucun employeur.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = process.cwd();
const server = http.createServer((req, res) => {
  const file = path.join(root, new URL(req.url, 'http://localhost').pathname);
  try {
    res.setHeader(
      'Content-Type',
      file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'
    );
    res.end(fs.readFileSync(file));
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : undefined),
  headless: true
});
const context = await browser.newContext({
  viewport: { width: 1100, height: 900 },
  timezoneId: 'Europe/Paris',
  serviceWorkers: 'block'
});
await context.route('**/*', route =>
  route.request().url().startsWith(base) ? route.continue() : route.abort()
);
const page = await context.newPage(),
  errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.clock.install({ time: new Date('2027-01-05T10:00:00+01:00') });

// Contrat 41 h. A : congés du lundi 28/12 au samedi 02/01 (vendredi 01/01 férié).
// B : RTT le 30/12, deux jours de congé et trois jours de 10 h la semaine du 14/12.
// C : cinq jours de congé la semaine du 7/12.
const fixture = () => {
  const person = (id, name) => ({
    id,
    name,
    weeklyObjectiveMinutes: 2460,
    overtimeThresholdMinutes: 2460
  });
  EMPLOYEES = [person('a', 'Salarié A'), person('b', 'Salarié B'), person('c', 'Salarié C')];
  APP_DATA = { entries: [], settings: { plannedDays: {}, employeeSettings: {} } };
  hydrateEmployeeSettings();
  const leave = (id, employeeId, type, startDate, endDate, status = 'validated') => ({
    id,
    employeeId,
    type,
    startDate,
    endDate,
    status
  });
  V2_DATA = {
    employers: [{ id: 'farm', name: 'Ferme', active: true }],
    assignments: [],
    segments: [],
    leaves: [
      leave('1', 'a', 'paid_leave', '2026-12-28', '2027-01-02'),
      leave('2', 'b', 'rtt', '2026-12-30', '2026-12-30'),
      leave('3', 'b', 'paid_leave', '2026-12-17', '2026-12-18'),
      leave('4', 'b', 'paid_leave', '2026-12-21', '2026-12-21', 'pending'),
      leave('5', 'c', 'paid_leave', '2026-12-07', '2026-12-11')
    ]
  };
  ['14', '15', '16'].forEach(d => {
    const date = `2026-12-${d}`;
    APP_DATA.entries.push({
      employeeId: 'b',
      date,
      status: 'worked',
      arrival: '07:00',
      departure: '17:00',
      pause: 0,
      pauseMode: 'manual',
      comment: '',
      validationStatus: 'validated'
    });
    V2_DATA.segments.push({
      id: date,
      employeeId: 'b',
      date,
      employerId: 'farm',
      employerName: 'Ferme',
      start: '07:00',
      end: '17:00'
    });
  });
};
const ownerSetup = () => {
  getSession = () => ({ sessionToken: 'fixture-owner' });
  loadOwnerData = async () => {};
  invalidView.classList.add('hidden');
  appView.classList.remove('hidden');
  applyTheme('light');
  renderOwner();
};
let count = 0;
const ok = name => {
  count++;
  console.log('✓ ' + name);
};
try {
  await page.goto(base + '/pilotage.html');
  await page.evaluate(fixture);
  await page.evaluate(ownerSetup);
  const r = await page.evaluate(() => {
    const day = date => workMinutesForDay('a', date),
      week = (id, d) => totalFor(id, ...weekBounds(dateObjFromIso(d))),
      gap = (id, d, today) => {
        const ws = weekBounds(dateObjFromIso(d))[0];
        return week(id, d) - expectedWeekMinutesToDate(id, ws, today);
      };
    return {
      days: ['2026-12-28', '2026-12-31', '2027-01-01', '2027-01-02'].map(day),
      ferie: dayInfoFor('a', '2027-01-01'),
      weekA: week('a', '2026-12-28'),
      weekC: week('c', '2026-12-07'),
      gaps: [
        gap('a', '2026-12-28', '2026-12-28'),
        gap('a', '2026-12-28', '2026-12-31'),
        gap('a', '2026-12-28', '2027-01-05'),
        gap('c', '2026-12-07', '2026-12-09'),
        gap('c', '2026-12-07', '2027-01-05')
      ],
      excess: [
        weekExcessMinutes('a', dateObjFromIso('2026-12-28')),
        weekExcessMinutes('c', dateObjFromIso('2026-12-07')),
        weekExcessMinutes('b', dateObjFromIso('2026-12-14'))
      ],
      rtt: [workMinutesForDay('b', '2026-12-30'), rttDebitForDate('b', '2026-12-30')],
      pending: workMinutesForDay('b', '2026-12-21'),
      employers: ['a', 'b'].map(id => [
        ...employerTotalsFor(
          id,
          dateObjFromIso('2026-12-01'),
          dateObjFromIso('2026-12-31')
        ).values()
      ])
    };
  });
  assert.deepEqual(r.days, [492, 492, 0, 0]);
  assert.equal(r.weekA, 4 * 492);
  ok('Congé payé : 8h12 par jour, ni le férié ni le samedi');
  assert.equal(r.ferie.status, 'scheduled-off');
  assert.equal(r.ferie.label, 'Jour de l’an');
  ok('Le 1er janvier est un férié, pas un congé');
  assert.equal(r.weekC, 2460);
  ok('Cinq jours de congé = 41h00');
  assert.deepEqual(r.gaps, [0, 0, 0, 0, 0]);
  ok('Un congé ne crée ni avance ni retard, même en cours de semaine');
  assert.deepEqual(r.excess, [0, 0, 3 * 600 + 2 * 492 - 2460]);
  ok('Compte temps : seules les heures au-delà de 41 h, congés compris');
  assert.deepEqual(r.rtt, [0, 492]);
  assert.equal(r.pending, 0);
  ok('RTT inchangé ; congé en attente non compté');
  assert.deepEqual(r.employers, [[], [{ id: 'farm', name: 'Ferme', minutes: 1800 }]]);
  ok('Congés payés imputés à aucun employeur');

  const planned = await page.evaluate(() => {
    APP_DATA.settings.plannedDays = { a: { '2027-01-01': true } };
    const out = [workMinutesForDay('a', '2027-01-01'), dayInfoFor('a', '2027-01-01').status];
    APP_DATA.settings.plannedDays = {};
    return out;
  });
  assert.deepEqual(planned, [492, 'leave']);
  ok('Férié prévu comme travaillé par le Pilotage : le congé compte');

  const sheet = async (month, target) => {
    await page.evaluate(([m, t]) => buildPrintReport(m, t), [month, target]);
    return page.evaluate(() => ({
      rows: [...document.querySelectorAll('#printReport .print-day-row')].map(tr =>
        [...tr.cells].map(td => td.textContent.trim())
      ),
      text: document.getElementById('printReport').textContent.replace(/\s+/g, ' ')
    }));
  };
  const jan = await sheet('2027-01', 'a'),
    row = date => jan.rows.find(x => x[0].includes(date));
  assert.deepEqual(row('01/01').slice(1), ['Férié', 'Jour de l’an', '—', '—', '—']);
  ok('Fiche : « Férié · Jour de l’an » à la place du congé');
  const dec = await sheet('2026-12', 'a'),
    leaves = dec.rows.filter(x => x[1] === 'Congé');
  assert.equal(leaves.length, 4);
  assert.ok(leaves.every(x => x[4] === '8h12'));
  assert.match(dec.text, /Heures du mois32h48dont 32h48 de congés payés/);
  assert.match(dec.text, /Jours travaillés0/);
  assert.match(dec.text, /Jours de congé \/ RTT4/);
  assert.match(dec.text, /32h48 dont 32h48 de congés payés/);
  ok('Fiche : 4 congés à 8h12, comptés dans les heures, pas dans les jours travaillés');

  // Deux semaines posées du lundi 11 au samedi 23 janvier : 12 jours, sans le dimanche.
  await page.evaluate(() =>
    V2_DATA.leaves.push({
      id: '6',
      employeeId: 'c',
      type: 'paid_leave',
      startDate: '2027-01-11',
      endDate: '2027-01-23',
      status: 'validated'
    })
  );
  const two = await sheet('2027-01', 'c');
  assert.match(two.text, /Heures du mois82h00/);
  assert.match(two.text, /Jours de congé \/ RTT12/);
  assert.ok(two.rows.some(x => x[0].includes('16/01') && x[1] === 'Congé'));
  assert.ok(!two.rows.some(x => x[0].includes('17/01')));
  ok('Jours de congé comptés du lundi au samedi : le samedi compte, pas le dimanche');

  await sheet('2026-12', 'all');
  const table = await page.$$eval('#printReport .print-team-recap tr', trs =>
    trs.map(tr => [...tr.cells].slice(0, 4).map(c => c.textContent.trim()))
  );
  assert.deepEqual(table, [
    ['Salarié', 'Ferme', 'Congés payés', 'Total du mois'],
    ['Salarié A', '—', '32h48', '32h48'],
    ['Salarié B', '30h00', '16h24', '46h24'],
    ['Salarié C', '—', '41h00', '41h00'],
    ['Total équipe', '30h00', '90h12', '120h12']
  ]);
  ok('Synthèse équipe : colonne « Congés payés », employeurs + congés = total');
  if (process.env.SCREENSHOT_DIR) {
    await page.evaluate(() => {
      APP_DATA.settings.plannedDays = {};
      buildPrintReport('2027-01', 'a');
    });
    const shot = async name => {
      const popup = page.waitForEvent('popup');
      await page.getByRole('button', { name: 'Voir la synthèse' }).click();
      const doc = await popup;
      await doc.waitForLoadState();
      await doc.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png`, fullPage: true });
      await doc.close();
    };
    await page.selectOption('#pdfExportTarget', 'a');
    await page.fill('#pdfExportMonth', '2027-01');
    await shot('fiche-janvier');
    await page.fill('#pdfExportMonth', '2026-12');
    await shot('fiche-decembre');
    await page.selectOption('#pdfExportTarget', 'all');
    await shot('equipe');
  }

  await page.evaluate(() => openEmployeeWeek('a', '2026-12-28'));
  const friday = await page.locator('[data-week-date="2027-01-01"]').innerText();
  assert.match(friday, /Férié · Jour de l’an/);
  assert.doesNotMatch(friday, /Congé/);
  const summary = (await page.locator('#employeeWeekModal').innerText()).replace(/\s+/g, ' ');
  assert.match(summary, /Heures comptées 32h48 dont 32h48 de congé/i);
  if (process.env.SCREENSHOT_DIR)
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/semaine.png` });
  ok('Fenêtre semaine : férié nommé, heures de congé comptées');

  await page.goto(base + '/employee.html');
  await page.evaluate(fixture);
  const history = await page.evaluate(() => {
    emp = EMPLOYEES[0];
    DATA_RANGE.from = '2026-12-01';
    renderCompactHistory();
    return [...document.querySelectorAll('#compactHistory summary')].map(s => s.textContent);
  });
  assert.ok(
    history.some(t => /01\/01\s*Férié · Jour de l’an/.test(t)),
    history.join(' | ')
  );
  await page.evaluate(() => shiftCompactHistory(1));
  const older = await page.locator('#compactHistory').innerText();
  assert.match(older, /30\/12\s*Congé · 8h12/);
  ok('Salarié : férié et congé (8h12) dans son historique');
  assert.deepEqual(errors, []);
  console.log(`${count} vérifications réussies.`);
} finally {
  await browser.close();
  server.close();
}
