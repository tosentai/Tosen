const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { pathToFileURL } = require('node:url');

function loadPlaywright() {
  if (process.env.TOSEN_PLAYWRIGHT) return require(process.env.TOSEN_PLAYWRIGHT);

  try {
    return require(require.resolve('playwright'));
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }

  const sharedPlaywright = path.resolve(__dirname, '../../Muse/node_modules/playwright');
  if (existsSync(sharedPlaywright)) return require(sharedPlaywright);
  throw new Error('Install Playwright or set TOSEN_PLAYWRIGHT to its package directory.');
}

const { chromium } = loadPlaywright();
const dist = path.resolve(process.env.TOSEN_UI_DIST || path.join(__dirname, '../dist'));
const dpiScales = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5, 4, 4.5, 5];
const wheelSize = 328;
const timeout = 5000;
const folder = (name, children = []) => ({ name, path: null, children });
const file = (name, filePath = `C:\\Apps\\${name}.exe`) => ({ name, path: filePath, children: [] });
const initialSettings = {
  config: { shortcut: 'Ctrl+Alt+Space', items: [] },
  autostart: false,
};

let browser;
before(async () => {
  browser = await chromium.launch({
    channel: process.env.TOSEN_BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--disable-gpu', '--disable-crash-reporter'],
  });
});
after(async () => {
  await browser?.close();
});

async function openPage(t, filename, viewport, options = {}) {
  const absolutePath = path.join(dist, filename);
  assert.ok(existsSync(absolutePath), `Missing built frontend page ${absolutePath}`);

  const { deviceScaleFactor = 1, settings = initialSettings, picked = [] } = options;
  const page = await browser.newPage({ viewport, deviceScaleFactor });
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => errors.push(`${request.url()} ${request.failure()?.errorText}`));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, [], 'Browser exceptions and failed resource requests');
  });

  await page.addInitScript(({ settings, picked }) => {
    window.testBridge = {
      calls: [],
      state: settings,
      saveError: null,
      dragHandler: null,
    };
    const mock = window.testBridge;
    window.__TAURI__ = {
      core: {
        async invoke(command, args) {
          mock.calls.push({ command, args: args ?? null });
          switch (command) {
            case 'ready':
            case 'frame':
              return null;
            case 'settings_state':
              return structuredClone(mock.state);
            case 'set_language':
              if (mock.saveError) throw new Error(mock.saveError);
              mock.state.language = args.language;
              return null;
            case 'save_settings':
              if (mock.saveError) throw new Error(mock.saveError);
              mock.state = { ...mock.state, ...structuredClone(args) };
              return structuredClone(mock.state);
            case 'pick_files':
              return [...picked];
            case 'file_icon':
              return null;
            default:
              throw new Error(`Unexpected Tauri command ${command}`);
          }
        },
      },
      webview: {
        getCurrentWebview() {
          return {
            async onDragDropEvent(handler) {
              mock.dragHandler = handler;
              return () => { mock.dragHandler = null; };
            },
          };
        },
      },
    };
  }, { settings, picked });
  await page.goto(pathToFileURL(absolutePath).href);
  return page;
}

async function openRadial(t, deviceScaleFactor = 1) {
  const page = await openPage(t, 'index.html', { width: wheelSize, height: wheelSize }, { deviceScaleFactor });
  assert.ok(await page.evaluate(() => {
    return ['configure', 'open', 'enter', 'select', 'close']
      .every(method => typeof window.tosen?.[method] === 'function');
  }), 'The built radial menu must expose the current Tauri entry points');
  assert.deepEqual(await page.evaluate(() => window.testBridge.calls), [{ command: 'ready', args: null }]);
  assert.equal(await page.locator('#wheel').evaluate(wheel => getComputedStyle(wheel).opacity), '0');
  return page;
}

function radialState(page) {
  return page.evaluate(() => {
    const wheel = document.querySelector('#wheel');
    const sectors = [...wheel.querySelectorAll('#wedges > g')];
    const icons = [...wheel.querySelectorAll('#icons .item-icon')];
    return {
      open: wheel.classList.contains('open'),
      name: document.querySelector('#name').textContent,
      sectorCount: sectors.length,
      iconCount: icons.length,
      activeSectors: sectors.flatMap((sector, index) => sector.classList.contains('active') ? [index] : []),
      activeIcons: icons.flatMap((icon, index) => icon.classList.contains('active') ? [index] : []),
    };
  });
}

async function assertRadialState(page, { count, name = 'Tosen', index = -1, open = true }) {
  const active = index < 0 ? [] : [index];
  assert.deepEqual(await radialState(page), {
    open,
    name,
    sectorCount: count,
    iconCount: count,
    activeSectors: active,
    activeIcons: active,
  });
}

async function assertGeometry(page, count, dpi) {
  const geometry = await page.evaluate(() => {
    const wheel = document.querySelector('#wheel');
    const sectors = [...wheel.querySelectorAll('#wedges > g .sector')];
    const { width, height } = wheel.getBoundingClientRect();
    const sectorsAt = point => sectors.flatMap((sector, index) => sector.isPointInFill(point) ? [index] : []);
    return {
      width,
      height,
      dpi: devicePixelRatio,
      hub: sectorsAt(new DOMPoint(0, 0)),
      outside: sectorsAt(new DOMPoint(0, -155)),
      hits: sectors.map((_, index) => {
        const angle = index * 2 * Math.PI / sectors.length;
        return sectorsAt(new DOMPoint(105 * Math.sin(angle), -105 * Math.cos(angle)));
      }),
      singleSectorRing: sectors.length === 1
        ? [new DOMPoint(105, 0), new DOMPoint(0, 105), new DOMPoint(-105, 0)].map(sectorsAt)
        : [],
    };
  });
  assert.deepEqual(geometry, {
    width: wheelSize,
    height: wheelSize,
    dpi,
    hub: [],
    outside: [],
    hits: Array.from({ length: count }, (_, index) => [index]),
    singleSectorRing: count === 1 ? [[0], [0], [0]] : [],
  }, 'Each clockwise sector owns its centerline at the menu size and simulated DPI');
}

async function assertLongTitle(page) {
  const title = await page.locator('#name').evaluate(name => {
    const spans = [...name.querySelectorAll('tspan')];
    const lines = spans.length > 0 ? spans : [name];
    const { x, width } = name.getBBox();
    return {
      name: name.textContent,
      lineWidths: lines.map(line => line.getComputedTextLength()),
      left: x,
      right: x + width,
    };
  });
  assert.match(title.name, /^Надзвичайно.*…$/);
  assert.ok(title.lineWidths.every(width => width > 0 && width <= 103), JSON.stringify(title));
  assert.ok(title.left >= -61 && title.right <= 61, JSON.stringify(title));
}

test('radial menu renders, selects and clears 1, 2, 3 and 8 sectors across simulated Windows DPI', async t => {
  for (const dpi of dpiScales) {
    await t.test(`${dpi * 100}%`, async subtest => {
      const page = await openRadial(subtest, dpi);
      const expectedFrames = [];

      for (const count of [1, 2, 3, 8]) {
        const id = 100 + count;
        const items = Array.from({ length: count }, (_, index) => file(`App ${index + 1}`));
        await page.evaluate(({ items, id }) => {
          window.tosen.configure(items);
          window.tosen.open(id);
        }, { items, id });
        await page.waitForFunction(() => document.querySelector('#wheel').getAnimations().length === 0);
        await assertRadialState(page, { count });
        await assertGeometry(page, count, dpi);

        for (const [index, item] of items.entries()) {
          await page.evaluate(({ id, index }) => window.tosen.select(id, index), { id, index });
          await assertRadialState(page, { count, index, name: item.name });
        }

        await page.evaluate(id => window.tosen.select(id, -1), id);
        await assertRadialState(page, { count });
        await page.evaluate(id => window.tosen.close(id), id);
        await assertRadialState(page, { count, open: false });
        await page.waitForFunction(() => getComputedStyle(document.querySelector('#wheel')).opacity === '0');
        expectedFrames.push({ id, ordinal: 1 }, { id, ordinal: 2 });
      }

      const longTitles = [
        'Надзвичайно довга назва програми з кількох слів, яку потрібно вмістити в центрі меню',
        'НадзвичайноДовгаНазваПрограмиБезПробілівУЦентріКруговогоМеню',
      ];
      await page.evaluate(items => {
        window.tosen.configure(items);
        window.tosen.open(900);
      }, longTitles.map((title, index) => file(title, `C:\\Apps\\Long${index}.exe`)));
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#wheel')).opacity === '1');
      for (const index of longTitles.keys()) {
        await page.evaluate(index => window.tosen.select(900, index), index);
        await assertLongTitle(page);
      }

      expectedFrames.push({ id: 900, ordinal: 1 }, { id: 900, ordinal: 2 });
      assert.deepEqual(await page.evaluate(() => window.testBridge.calls
        .filter(call => call.command === 'frame').map(call => call.args)), expectedFrames);
    });
  }
});

test('folder motion, rapid reopen and reduced motion preserve the current wheel', async t => {
  const page = await openRadial(t);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(items => {
    window.tosen.configure(items);
    window.tosen.open(1);
  }, [folder('Tools', [file('App')])]);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#wheel')).opacity === '1');
  assert.equal(await page.locator('#hub').getAttribute('aria-label'), 'Відкрити налаштування');
  assert.equal(await page.locator('#wedges .folder').count(), 1);
  assert.equal(await page.evaluate(() => {
    window.tosen.enter(1, [0]);
    return getComputedStyle(document.querySelector('#icons')).animationName;
  }), 'folder-in');
  await page.evaluate(() => {
    window.tosen.close(1);
    window.tosen.open(2);
    window.tosen.close(1);
  });
  await assertRadialState(page, { count: 1 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => {
    window.tosen.enter(2, [0]);
    window.tosen.select(2, 0);
    return document.querySelector('#wheel').getAnimations({ subtree: true }).length;
  }), 0);
  await assertRadialState(page, { count: 1, name: 'App', index: 0 });
});

test('radial menu follows nested index paths and ignores commands for a canceled session', async t => {
  const page = await openRadial(t);
  const items = [file('Root item'), folder('Folder', [folder('Nested', [file('Target')]), file('Sibling')])];
  await page.evaluate(items => {
    window.tosen.configure(items);
    window.tosen.open(1);
    window.tosen.select(1, 1);
  }, items);
  await assertRadialState(page, { count: 2, index: 1, name: 'Folder' });

  await page.evaluate(() => window.tosen.enter(1, [1]));
  await assertRadialState(page, { count: 2, name: 'Folder' });
  await page.evaluate(() => window.tosen.select(1, 0));
  await assertRadialState(page, { count: 2, index: 0, name: 'Nested' });
  await page.evaluate(() => window.tosen.enter(1, [1, 0]));
  await assertRadialState(page, { count: 1, name: 'Nested' });
  await page.evaluate(() => {
    window.tosen.select(1, 0);
    window.tosen.enter(1, [1, 3]);
    window.tosen.enter(1, [0]);
  });
  await assertRadialState(page, { count: 1, index: 0, name: 'Target' });

  await page.evaluate(() => window.tosen.close(1));
  assert.equal((await radialState(page)).open, false);
  await page.evaluate(() => {
    window.tosen.open(2);
    window.tosen.select(2, 0);
    window.tosen.enter(1, [1, 0]);
    window.tosen.select(1, -1);
    window.tosen.close(1);
  });
  await assertRadialState(page, { count: 2, index: 0, name: 'Root item' });
});

test('radial menu can display an empty folder and apply a changed configuration after a session', async t => {
  const page = await openRadial(t);
  await page.evaluate(items => {
    window.tosen.configure(items);
    window.tosen.open(1);
    window.tosen.enter(1, [0]);
  }, [folder('Empty')]);
  await assertRadialState(page, { count: 0, name: 'Empty' });
  assert.equal(await page.locator('#empty').textContent(), 'Папка порожня');
  await page.evaluate(items => window.tosen.configure(items), [file('New item')]);
  await assertRadialState(page, { count: 0, name: 'Empty' });
  await page.evaluate(() => {
    window.tosen.close(1);
    window.tosen.open(2);
    window.tosen.select(2, 0);
  });
  await assertRadialState(page, { count: 1, index: 0, name: 'New item' });
  assert.equal(await page.locator('#empty').textContent(), '');
});

async function openSettings(t, settings, picked, viewport = { width: 820, height: 680 }) {
  const page = await openPage(t, 'settings.html', viewport, { settings, picked });
  await page.locator('#settings-form').waitFor();
  await page.waitForFunction(() => window.testBridge.calls.some(call => call.command === 'settings_state'));
  return page;
}

async function assertSettingsRows(page, names) {
  await page.waitForFunction(expectedNames => {
    const rows = [...document.querySelectorAll('#item-list [data-index]')];
    return rows.length === expectedNames.length && expectedNames.every((name, index) => {
      return rows[index].textContent.includes(name);
    });
  }, names);
}

function settingsAction(page, index, action) {
  return page.locator(`#item-list [data-index="${index}"] [data-action="${action}"]`);
}

async function commitItemName(page, name) {
  const input = page.locator('#item-name');
  await input.fill(name);
  await input.press('Enter');
  await input.waitFor({ state: 'hidden' });
}

function withoutIcons(items) {
  return items.map(({ name, path, children }) => ({ name, path, children: withoutIcons(children) }));
}

test('settings editors save reordered items, nested files, keyboard shortcut and autostart', async t => {
  const settings = {
    config: { ...initialSettings.config, items: [file('Alpha'), file('Beta')] },
    autostart: false,
  };
  const pickedPath = 'C:\\Apps\\Нотатки.exe';
  const droppedPath = 'C:\\Apps\\Розклад.lnk';
  const page = await openSettings(t, settings, [pickedPath]);
  await assertSettingsRows(page, ['Alpha', 'Beta']);
  assert.equal(await page.locator('#autostart').isChecked(), false);

  await settingsAction(page, 1, 'up').click();
  await assertSettingsRows(page, ['Beta', 'Alpha']);
  await settingsAction(page, 0, 'rename').click();
  await commitItemName(page, 'Перейменовано');

  await page.locator('#add-folder').click();
  await commitItemName(page, 'Робота');
  await assertSettingsRows(page, ['Перейменовано', 'Alpha', 'Робота']);
  await settingsAction(page, 2, 'open').click();
  await page.locator('#add-folder').click();
  await commitItemName(page, 'Щодня');
  await assertSettingsRows(page, ['Щодня']);
  await settingsAction(page, 0, 'open').click();

  await page.locator('#add-files').click();
  await assertSettingsRows(page, ['Нотатки']);
  await settingsAction(page, 0, 'rename').click();
  await commitItemName(page, 'Мої нотатки');
  await page.waitForFunction(() => typeof window.testBridge.dragHandler === 'function');
  await page.evaluate(droppedPath => window.testBridge.dragHandler({
    payload: { type: 'drop', paths: [droppedPath, 'C:\\Docs\\Непідтримуваний.pdf'], position: { x: 50, y: 50 } },
  }), droppedPath);
  await assertSettingsRows(page, ['Мої нотатки', 'Розклад']);
  await settingsAction(page, 1, 'rename').click();
  await commitItemName(page, 'Мій розклад');

  await page.locator('#breadcrumbs').getByRole('button', { name: 'Робота' }).click();
  await assertSettingsRows(page, ['Щодня']);
  await page.locator('#breadcrumbs button').first().click();
  await assertSettingsRows(page, ['Перейменовано', 'Alpha', 'Робота']);

  await page.locator('#shortcut').click();
  assert.equal(await page.locator('#shortcut').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#shortcut').getAttribute('aria-pressed'), 'false');
  await page.locator('#shortcut').click();
  await page.keyboard.press('Control+Shift+K');
  await page.locator('#autostart').check();
  await page.locator('#save').click();
  await page.waitForFunction(() => window.testBridge.state.autostart);
  await page.locator('#status[data-tone="success"]').waitFor();

  const bridge = await page.evaluate(() => ({ state: window.testBridge.state, calls: window.testBridge.calls }));
  const { state, calls } = bridge;
  assert.equal(state.config.shortcut, 'Ctrl+Shift+K');
  assert.equal(state.autostart, true);
  assert.deepEqual(withoutIcons(state.config.items), [
    file('Перейменовано', file('Beta').path),
    file('Alpha'),
    folder('Робота', [folder('Щодня', [file('Мої нотатки', pickedPath), file('Мій розклад', droppedPath)])]),
  ]);
  assert.equal(calls.filter(call => call.command === 'pick_files').length, 1);
  assert.deepEqual(calls.filter(call => call.command === 'file_icon').map(call => call.args.path), [pickedPath, droppedPath]);
  assert.equal(calls.filter(call => call.command === 'save_settings').length, 1);

  const reopened = await openSettings(t, state);
  await assertSettingsRows(reopened, ['Перейменовано', 'Alpha', 'Робота']);
  assert.equal(await reopened.locator('#autostart').isChecked(), true);
  assert.deepEqual(await reopened.locator('#shortcut-keys kbd').allTextContents(), ['Ctrl', 'Shift', 'K']);
  await settingsAction(reopened, 2, 'open').click();
  await settingsAction(reopened, 0, 'open').click();
  await assertSettingsRows(reopened, ['Мої нотатки', 'Мій розклад']);
});

test('settings confirm populated-folder removal and allow retry after a failed save', async t => {
  const settings = {
    config: { ...initialSettings.config, items: [file('Alpha'), folder('Робота', [file('Beta')])] },
    autostart: false,
  };
  const page = await openSettings(t, settings);
  await assertSettingsRows(page, ['Alpha', 'Робота']);

  const dialog = page.locator('#delete-dialog');
  await settingsAction(page, 1, 'delete').click();
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await assertSettingsRows(page, ['Alpha', 'Робота']);

  await settingsAction(page, 1, 'delete').click();
  await page.locator('#confirm-delete').click();
  await assertSettingsRows(page, ['Alpha']);
  const saveError = 'Тестова помилка збереження';
  await page.evaluate(saveError => { window.testBridge.saveError = saveError; }, saveError);
  await page.locator('#save').click();
  await page.waitForFunction(message => document.querySelector('#status').textContent.includes(message), saveError);
  assert.deepEqual(await page.evaluate(() => window.testBridge.state), settings);
  await assertSettingsRows(page, ['Alpha']);

  await page.evaluate(() => { window.testBridge.saveError = null; });
  await page.locator('#save').click();
  await page.waitForFunction(() => window.testBridge.state.config.items.length === 1);
  assert.equal(await page.evaluate(() => window.testBridge.calls
    .filter(call => call.command === 'save_settings').length), 2);
});

test('settings keep long names and paths clear of row actions at 660×520', async t => {
  const programName = 'Надзвичайно довга назва програми для перевірки вузького вікна';
  const folderName = 'Надзвичайно довга назва папки для перевірки вузького вікна';
  const programPath = `C:\\Apps\\Проєкти і документи\\Довгий шлях до програми\\${programName}.exe`;
  const settings = {
    config: { ...initialSettings.config, items: [file(programName, programPath), folder(folderName)] },
    autostart: false,
  };
  const page = await openSettings(t, settings, [], { width: 660, height: 520 });
  await assertSettingsRows(page, [programName, folderName]);

  const rows = await page.locator('#item-list [data-index]').evaluateAll(rows => rows.map(row => {
    const actions = row.querySelector('.row-actions').getBoundingClientRect();
    return [...row.querySelectorAll('.item-name, .item-detail')].map(label => {
      const { width, right } = label.getBoundingClientRect();
      return {
        text: label.textContent,
        visible: width > 0,
        clearOfActions: right <= actions.left,
        elided: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === 'ellipsis',
        tooltip: label.title,
      };
    });
  }));
  assert.deepEqual(rows[0], [
    { text: programName, visible: true, clearOfActions: true, elided: true, tooltip: programName },
    { text: programPath, visible: true, clearOfActions: true, elided: true, tooltip: programPath },
  ]);
  assert.deepEqual(rows[1][0], {
    text: folderName, visible: true, clearOfActions: true, elided: true, tooltip: folderName,
  });
  await settingsAction(page, 0, 'rename').click();
  assert.equal(await page.locator('#item-name').inputValue(), programName);
});

test('language persists independently and switching preserves a pending rename in a folder', async t => {
  const settings = {
    ...initialSettings,
    config: { ...initialSettings.config, items: [folder('Робота', [file('Текст')])] },
  };
  const page = await openSettings(t, settings, [], { width: 660, height: 520 });
  const language = page.locator('#language');
  assert.equal(await language.inputValue(), 'uk');
  await settingsAction(page, 0, 'open').click();
  await settingsAction(page, 0, 'rename').click();
  await page.locator('#item-name').fill('Моя чернетка');
  await language.selectOption('en');
  assert.equal(await page.title(), 'Tosen Settings');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await page.locator('#item-name').inputValue(), 'Моя чернетка');
  assert.match(await page.locator('#breadcrumbs').textContent(), /Main menu.*Робота/);
  assert.match(await page.locator('#shortcut-keys').textContent(), /Space/);
  assert.equal(await page.locator('#save').isEnabled(), true);
  const saved = await page.evaluate(() => window.testBridge.state);
  assert.deepEqual(saved, { ...settings, language: 'en' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('#save').click();
  await page.getByText('Changes saved.').waitFor();
  const reopened = await openSettings(t, await page.evaluate(() => window.testBridge.state));
  assert.equal(await reopened.locator('#language').inputValue(), 'en');
  assert.equal(await reopened.locator('h1').textContent(), 'Tosen Settings');
  await settingsAction(reopened, 0, 'open').click();
  await assertSettingsRows(reopened, ['Моя чернетка']);
  await reopened.locator('#language').selectOption('uk');
  assert.equal(await reopened.locator('h1').textContent(), 'Налаштування Tosen');
  assert.match(await reopened.locator('#shortcut-keys').textContent(), /Пробіл/);
  assert.equal(await reopened.locator('#save').isEnabled(), false);
  await assertSettingsRows(reopened, ['Моя чернетка']);
});

test('localized starter names, English folder controls and failed language save', async t => {
  const starter = { ...file('Блокнот'), englishName: 'Notepad' };
  const settings = { language: 'en', autostart: false,
    config: { ...initialSettings.config, items: [starter, file('Мій застосунок')] } };
  const page = await openSettings(t, settings);
  await assertSettingsRows(page, ['Notepad', 'Мій застосунок']);
  await settingsAction(page, 0, 'rename').click();
  assert.equal(await page.locator('#item-name').inputValue(), 'Notepad');
  await page.locator('#item-name').press('Enter');
  assert.equal(await page.locator('#save').isEnabled(), false);
  await page.locator('#add-folder').click();
  assert.equal(await page.locator('#item-name').inputValue(), 'New folder');
  await commitItemName(page, 'My folder');
  await settingsAction(page, 2, 'open').click();
  assert.equal(await page.locator('#empty-title').textContent(), 'Empty folder');
  await page.evaluate(() => { window.testBridge.saveError = 'disk error'; });
  await page.locator('#language').selectOption('uk');
  assert.match(await page.locator('#status').textContent(), /Could not save language/);
  assert.equal(await page.locator('#language').inputValue(), 'en');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await page.locator('#language').isEnabled(), true);
});

test('radial language updates do not reset the selection or the current ring', async t => {
  const page = await openRadial(t);
  await page.evaluate(items => {
    window.tosen.configure(items, 'en');
    window.tosen.open(30);
    window.tosen.select(30, 0);
  }, [{ ...file('Блокнот'), englishName: 'Notepad' }, folder('Робота')]);
  assert.equal(await page.locator('#name').textContent(), 'Notepad');
  assert.equal(await page.locator('#hub').getAttribute('aria-label'), 'Open settings');
  await page.evaluate(() => window.tosen.setLanguage('uk'));
  assert.equal(await page.locator('#name').textContent(), 'Блокнот');
  await page.evaluate(() => window.tosen.enter(30, [1]));
  assert.equal(await page.locator('#empty').textContent(), 'Папка порожня');
  await page.evaluate(() => window.tosen.setLanguage('en'));
  assert.equal(await page.locator('#empty').textContent(), 'Empty folder');
  assert.equal(await page.locator('#name').textContent(), 'Робота');
});
