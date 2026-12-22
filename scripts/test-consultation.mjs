// Compte Pilotage en consultation : bandeau, aucune action de modification visible,
// export disponible ; côté admin, création d'un compte consultation et de son lien.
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
let count = 0;
const ok = name => {
  count++;
  console.log('✓ ' + name);
};
const EDIT_SELECTOR = [
  '[onclick*="openOwnerEdit"]',
  '[onclick*="validateFromPlanning"]',
  '[onclick*="validateEmployeeWeek"]',
  '[onclick*="validateAndRefresh"]',
  '[onclick*="setAllPlanning"]',
  '[onclick*="togglePlanningSelectionMode"]',
  '[onclick*="setSelectedDays"]',
  '[onclick*="savePlanning"]',
  '[onclick*="reviewOwnerLeave"]',
  '[onclick*="deleteOwnerLeave"]',
  '[onclick*="openOwnerLeaveModal"]',
  '[onclick*="openOwnerTools"]',
  '[data-week-edit]',
  '[data-week-validate]'
].join(',');

async function openPilotage(access) {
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
  await page.clock.install({ time: new Date('2026-11-18T10:00:00+01:00') });
  await page.goto(base + '/pilotage.html');
  await page.evaluate(access => {
    OWNER_ACCESS = access;
    EMPLOYEES = [
      { id: 'a', name: 'Salarié A', weeklyObjectiveMinutes: 2460, overtimeThresholdMinutes: 2460 }
    ];
    APP_DATA = {
      entries: [
        {
          employeeId: 'a',
          date: '2026-11-17',
          status: 'worked',
          arrival: '08:00',
          departure: '12:00',
          pause: 0,
          pauseMode: 'manual',
          comment: '',
          validationStatus: 'pending'
        }
      ],
      settings: { plannedDays: {}, employeeSettings: {} }
    };
    hydrateEmployeeSettings();
    V2_DATA = {
      employers: [{ id: 'farm', name: 'Ferme', active: true }],
      assignments: [{ employeeId: 'a', employerId: 'farm', active: true }],
      segments: [
        {
          id: 's1',
          employeeId: 'a',
          date: '2026-11-17',
          employerId: 'farm',
          employerName: 'Ferme',
          start: '08:00',
          end: '12:00'
        }
      ],
      leaves: [
        {
          id: 'l1',
          employeeId: 'a',
          startDate: '2026-11-27',
          endDate: '2026-11-27',
          type: 'rtt',
          status: 'pending',
          note: ''
        }
      ]
    };
    window.rpcCalls = [];
    rpc = async name => {
      window.rpcCalls.push(name);
      if (name === 'api_owner_viewers')
        return [{ id: 'v1', label: 'Comptable', active: true, created_at: '2026-11-18T09:00:00Z' }];
      if (name === 'api_owner_create_viewer') return { id: 'v2', link_token: 'a'.repeat(48) };
      return true;
    };
    getSession = () => ({ sessionToken: 'fixture-owner' });
    loadOwnerData = async () => {};
    refreshOwnerPushUI = async () => {};
    invalidView.classList.add('hidden');
    applyTheme('light');
    showApp();
  }, access);
  return { context, page, errors };
}
const visibleEditActions = page =>
  page.$$eval(EDIT_SELECTOR, els => els.filter(el => el.getClientRects().length > 0).length);

try {
  // --- Compte en consultation ---
  const viewer = await openPilotage('viewer');
  let page = viewer.page;
  assert.equal(await page.locator('#readOnlyBanner').isVisible(), true);
  assert.match(await page.locator('#readOnlyBanner').innerText(), /Consultation seule/);
  ok('Consultation : bandeau « Consultation seule »');
  if (process.env.SCREENSHOT_DIR)
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/consultation.png` });
  assert.ok(
    (await page.$$(EDIT_SELECTOR)).length >= 4,
    'des actions de modification existent dans la page'
  );
  assert.equal(await visibleEditActions(page), 0);
  await page.locator('[data-week-employee="a"]').click();
  assert.equal(await page.locator('#employeeWeekModal').isVisible(), true);
  assert.equal(await visibleEditActions(page), 0);
  await page.evaluate(() => closeEmployeeWeek());
  ok('Consultation : aucune action de modification visible (accueil et fenêtre semaine)');
  await page.click('#floatingSettings');
  assert.equal(await page.locator('[aria-label="Outils et réglages"]').isVisible(), false);
  assert.equal(await page.locator('[aria-label="Changer le PIN"]').isVisible(), true);
  await page.keyboard.press('Escape');
  ok('Consultation : pas d’accès à « Outils et réglages », changement de PIN possible');
  page.once('dialog', d => d.dismiss());
  await page.evaluate(() => toggleEmployerAssignment('a', 'farm', false));
  assert.deepEqual(await page.evaluate(() => window.rpcCalls), []);
  ok('Consultation : toute tentative de modification est bloquée avant le serveur');
  assert.equal(await page.locator('#exportSection').isVisible(), true);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Voir la synthèse' }).click();
  const doc = await popupPromise;
  await doc.locator('.print-team-recap').waitFor();
  assert.match(await doc.locator('.print-team-recap').innerText(), /Salarié A/);
  await doc.close();
  ok('Consultation : export et « Voir la synthèse » disponibles');
  assert.deepEqual(viewer.errors, []);
  await viewer.context.close();

  // --- Compte admin ---
  const admin = await openPilotage('admin');
  page = admin.page;
  assert.equal(await page.locator('#readOnlyBanner').isVisible(), false);
  assert.ok((await visibleEditActions(page)) >= 3);
  ok('Admin : pas de bandeau, actions de modification visibles');
  // Mercredi 18/11 : lundi et mardi sont passés, soit 2 × 8h12 prévues à ce jour.
  assert.match(
    await page.locator('[data-week-employee="a"]').innerText(),
    /Prévu à ce jour 16h24 · écart −12h24/
  );
  ok('Équipe : écart calculé sur les jours déjà passés, pas sur la semaine entière');
  assert.equal(await page.locator('#validationList .validation-group').count(), 1);
  assert.match(await page.locator('#validationList').innerText(), /Salarié A\s*1 journée/);
  await page.getByRole('button', { name: 'Vérifier et valider' }).click();
  assert.equal(await page.locator('#employeeWeekModal').isVisible(), true);
  assert.match(await page.locator('#employeeWeekPeriod').innerText(), /16/);
  await page.evaluate(() => closeEmployeeWeek());
  ok('À valider : une ligne par salarié, qui ouvre sa semaine pour tout valider');
  // Cas particuliers de l'écart (semaine du 9/11 : le mercredi 11 est férié).
  const cases = await page.evaluate(() => {
    const saved = [APP_DATA, V2_DATA];
    const run = ({ today, leaves = [], planned = {}, days = [] }) => {
      APP_DATA = {
        entries: days.map(([date, start, end]) => ({
          employeeId: 'a',
          date,
          status: 'worked',
          arrival: start,
          departure: end,
          pause: 0
        })),
        settings: {
          plannedDays: { a: planned },
          employeeSettings: saved[0].settings.employeeSettings
        }
      };
      V2_DATA = {
        ...saved[1],
        segments: days.map(([date, start, end], i) => ({
          id: 'x' + i,
          employeeId: 'a',
          date,
          employerId: 'farm',
          employerName: 'Ferme',
          start,
          end
        })),
        leaves: leaves.map(([type, date]) => ({
          employeeId: 'a',
          type,
          startDate: date,
          endDate: date,
          status: 'validated'
        }))
      };
      return expectedWeekMinutesToDate('a', dateObjFromIso(today), today);
    };
    const week = '2026-11-22';
    const out = {
      complete: run({ today: week }),
      ferie: run({ today: '2026-11-15' }),
      ferieTravaille: run({ today: '2026-11-15', planned: { '2026-11-11': true } }),
      conge: run({ today: week, leaves: [['paid_leave', '2026-11-17']] }),
      demiRtt: run({ today: week, leaves: [['rtt_morning', '2026-11-17']] }),
      samediPrevu: run({ today: week, planned: { '2026-11-21': true } }),
      midi: run({ today: '2026-11-16', days: [['2026-11-16', '07:30', '12:00']] }),
      longue: run({ today: '2026-11-16', days: [['2026-11-16', '07:00', '17:00']] })
    };
    [APP_DATA, V2_DATA] = saved;
    return out;
  });
  assert.deepEqual(cases, {
    complete: 2460,
    ferie: 1968,
    ferieTravaille: 2460,
    conge: 1968,
    demiRtt: 2214,
    samediPrevu: 2460,
    midi: 270,
    longue: 492
  });
  ok('Écart : fériés, congés, demi-RTT, samedi prévu et journée en cours');
  // Deux semaines en attente : on commence par la plus ancienne, puis on passe à la suivante.
  await page.evaluate(() => {
    APP_DATA.entries.push({ ...APP_DATA.entries[0], date: '2026-11-10' });
    renderOwner();
  });
  await page.getByRole('button', { name: 'Vérifier et valider' }).click();
  assert.match(await page.locator('#employeeWeekPeriod').innerText(), /09\/11/);
  assert.equal(await page.locator('#employeeWeekNextPending').isVisible(), false);
  await page.evaluate(() => {
    APP_DATA.entries.at(-1).validationStatus = 'validated';
    renderOwner();
  });
  await page.click('#employeeWeekNextPending');
  assert.match(await page.locator('#employeeWeekPeriod').innerText(), /16\/11/);
  await page.evaluate(() => {
    closeEmployeeWeek();
    APP_DATA.entries.pop();
    renderOwner();
  });
  ok('À valider : passage à la semaine suivante en attente');
  await page.click('#floatingSettings');
  await page.click('[aria-label="Outils et réglages"]');
  await page.locator('#viewerList .viewer-row').waitFor();
  assert.match(await page.locator('#viewerList').innerText(), /Comptable[\s\S]*Désactiver/);
  await page.fill('#viewerLabel', 'Expert-comptable');
  await page.fill('#viewerPin', '4321');
  await page.fill('#viewerPin2', '4321');
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  await page.locator('#viewerLink').waitFor();
  assert.match(
    await page.inputValue('#viewerLink'),
    new RegExp(`/pilotage\\.html\\?access=${'a'.repeat(48)}$`)
  );
  assert.match(await page.locator('#viewerCreated').innerText(), /PIN séparément/);
  assert.equal(await page.inputValue('#viewerPin'), '');
  ok('Admin : création d’un compte en consultation, lien prêt à envoyer, PIN effacé du formulaire');
  if (process.env.SCREENSHOT_DIR)
    await page
      .locator('#viewerPanel')
      .screenshot({ path: `${process.env.SCREENSHOT_DIR}/comptes-consultation.png` });
  page.once('dialog', d => d.dismiss());
  await page.fill('#viewerLabel', 'Test');
  await page.fill('#viewerPin', '4321');
  await page.fill('#viewerPin2', '9999');
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  assert.equal(
    (await page.evaluate(() => window.rpcCalls)).filter(n => n === 'api_owner_create_viewer')
      .length,
    1
  );
  ok('Admin : PIN de confirmation différent refusé');
  assert.deepEqual(admin.errors, []);
  ok('Aucune erreur JavaScript');
  await admin.context.close();
  console.log(`\n${count} contrôles du mode consultation passés.`);
} finally {
  await browser.close();
  server.close();
}
