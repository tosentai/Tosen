(() => {
  type Language = 'uk' | 'en'
  type Item = { name: string; englishName?: string | null; path: string | null; children: Item[]; icon?: string | null }
  type Config = { shortcut: string; items: Item[] }
  type SettingsState = { language?: Language; config: Config; autostart: boolean }
  type DragPayload = { type: 'enter' | 'drop'; paths: string[] } | { type: 'over' | 'leave' }
  type Action = 'open' | 'rename' | 'up' | 'down' | 'delete' | 'commit' | 'cancel'
  type Tone = 'error' | 'success'

  const appWindow = window as Window & {
    __TAURI__?: {
      core: { invoke: <T>(command: string, data?: Record<string, unknown>) => Promise<T> }
      webview?: {
        getCurrentWebview: () => {
          onDragDropEvent: (handler: (event: { payload: DragPayload }) => void) => Promise<() => void>
        }
      }
    }
  }
  const native = appWindow.__TAURI__
  const bridge = native?.core
  const maxItems = 8
  const maxFolderDepth = 4
  const maxNameLength = 64
  const executableExtension = /\.(?:exe|lnk)$/i
  const pngData = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
  const controlChars = /\p{Cc}/u
  const modifierCodes = /^(?:Control|Alt|Shift|Meta)(?:Left|Right)$/
  const hotkeyCodes = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Space|Insert|Delete|Home|End|PageUp|PageDown|Backspace|Tab|Enter)$/

  const languageSelect = document.querySelector<HTMLSelectElement>('#language')!
  const labels = Array.from(document.querySelectorAll<HTMLElement>('[data-en]'), node => ({
    node, uk: node.textContent ?? '', en: node.dataset.en!,
  }))
  const accessibleLabels = Array.from(document.querySelectorAll<HTMLElement>('[data-en-label]'), node => ({
    node, uk: node.getAttribute('aria-label') ?? '', en: node.dataset.enLabel!,
  }))
  const form = document.querySelector<HTMLFormElement>('#settings-form')!
  const menuPanel = document.querySelector<HTMLElement>('#menu-panel')!
  const count = document.querySelector<HTMLElement>('#count')!
  const breadcrumbs = document.querySelector<HTMLElement>('#breadcrumbs')!
  const listScroll = document.querySelector<HTMLElement>('#list-scroll')!
  const itemList = document.querySelector<HTMLOListElement>('#item-list')!
  const addFilesButton = document.querySelector<HTMLButtonElement>('#add-files')!
  const addFolderButton = document.querySelector<HTMLButtonElement>('#add-folder')!
  const emptyState = document.querySelector<HTMLElement>('#empty-state')!
  const emptyTitle = document.querySelector<HTMLElement>('#empty-title')!
  const emptyDetail = document.querySelector<HTMLElement>('#empty-detail')!
  const shortcutButton = document.querySelector<HTMLButtonElement>('#shortcut')!
  const shortcutKeys = document.querySelector<HTMLElement>('#shortcut-keys')!
  const shortcutHint = document.querySelector<HTMLElement>('#shortcut-hint')!
  const autostartCheckbox = document.querySelector<HTMLInputElement>('#autostart')!
  const saveButton = document.querySelector<HTMLButtonElement>('#save')!
  const retryButton = document.querySelector<HTMLButtonElement>('#retry')!
  const status = document.querySelector<HTMLElement>('#status')!
  const dropOverlay = document.querySelector<HTMLElement>('#drop-overlay')!
  const deleteDialog = document.querySelector<HTMLDialogElement>('#delete-dialog')!
  const deleteDetail = document.querySelector<HTMLElement>('#delete-detail')!
  const confirmDeleteButton = document.querySelector<HTMLButtonElement>('#confirm-delete')!

  let language: Language = 'uk'
  let config: Config = { shortcut: 'Ctrl+Alt+Space', items: [] }
  let autostart = false
  let initialized = false
  let dirty = false
  let busy = false
  let recording = false
  let folderPath: number[] = []
  let editing: Item | undefined
  let pendingDeletion: Item | undefined

  function t(uk: string, en: string) {
    return language === 'en' ? en : uk
  }

  function displayName(item: Item) {
    return language === 'en' && item.englishName ? item.englishName : item.name
  }

  function applyLanguage(next: Language) {
    language = next
    languageSelect.value = next
    document.documentElement.lang = next
    for (const label of labels) label.node.textContent = label[next]
    for (const label of accessibleLabels) label.node.setAttribute('aria-label', label[next])
    count.title = t('Кількість елементів у поточному колі', 'Number of items in this ring')
  }

  async function changeLanguage() {
    const next = languageSelect.value === 'en' ? 'en' : 'uk'
    if (!bridge || busy || !initialized || language === next) return
    busy = true
    syncControls()
    try {
      // Only the language goes to disk. Keep the current folder and editing draft.
      await bridge.invoke('set_language', { language: next })
      const draft = nameInput()?.value
      const changed = editing && draft !== displayName(editing)
      applyLanguage(next)
      renderMenu()
      renderShortcut()
      const field = nameInput()
      if (field && changed && draft !== undefined) field.value = draft
      showStatus(dirty || changed ? t('Є незбережені зміни.', 'You have unsaved changes.') :
        t('Мову збережено.', 'Language saved.'), dirty || changed ? undefined : 'success')
    } catch (error) {
      languageSelect.value = language
      showStatus(errorText(error, t('Не вдалося зберегти мову.', 'Could not save language.')), 'error')
    } finally {
      busy = false
      syncControls()
    }
  }

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, label?: string) {
    const result = document.createElement(tag)
    if (className) result.className = className
    if (label !== undefined) result.textContent = label
    return result
  }

  function icon(name: string, className = 'icon') {
    const namespace = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(namespace, 'svg')
    const use = document.createElementNS(namespace, 'use')
    svg.setAttribute('class', className)
    svg.setAttribute('aria-hidden', 'true')
    use.setAttribute('href', `#i-${name}`)
    svg.append(use)
    return svg
  }

  function folderTrail() {
    const trail: Item[] = []
    let level = config.items
    for (const index of folderPath) {
      const item = level[index]
      if (!item || item.path !== null) break
      trail.push(item)
      level = item.children
    }
    return trail
  }

  function currentItems() {
    return folderTrail().at(-1)?.children ?? config.items
  }

  function showStatus(message: string, tone?: Tone) {
    status.textContent = message
    if (tone) status.dataset.tone = tone
    else delete status.dataset.tone
  }

  function errorText(error: unknown, fallback: string) {
    if (typeof error === 'string' && error.trim()) return error
    if (error instanceof Error && error.message) return `${fallback} ${error.message}`
    return fallback
  }

  function markDirty() {
    dirty = true
    showStatus(t('Є незбережені зміни.', 'You have unsaved changes.'))
    syncControls()
  }

  function nameInput() {
    return itemList.querySelector<HTMLInputElement>('#item-name')
  }

  function syncControls() {
    const locked = busy || !initialized
    const full = currentItems().length >= maxItems
    const atMaxDepth = folderPath.length >= maxFolderDepth
    const nameChanged = editing && nameInput()?.value.trim() !== displayName(editing)

    languageSelect.disabled = locked
    addFilesButton.disabled = locked || full
    addFolderButton.disabled = locked || full || atMaxDepth
    const fullHint = t('У цьому колі вже 8 елементів.', 'This ring already has 8 items.')
    addFilesButton.title = full ? fullHint : t('Вибрати файли .exe або .lnk', 'Choose .exe or .lnk files')
    addFolderButton.title = full ? fullHint : atMaxDepth ? t('Досягнуто п’ятого рівня меню.', 'The menu is already five levels deep.') : t('Створити папку в поточному колі', 'Create a folder in this ring')
    shortcutButton.disabled = locked
    autostartCheckbox.disabled = locked
    saveButton.disabled = locked || !(dirty || nameChanged)
    menuPanel.setAttribute('aria-busy', String(busy))

    for (const button of menuPanel.querySelectorAll<HTMLButtonElement>('#item-list button, #breadcrumbs button')) {
      button.disabled = locked || button.hasAttribute('data-limit')
    }
  }

  function renderBreadcrumbs() {
    const names = [t('Головне меню', 'Main menu'), ...folderTrail().map(item => item.name)]
    breadcrumbs.replaceChildren()
    names.forEach((name, depth) => {
      const current = depth === names.length - 1
      const crumb = element(current ? 'span' : 'button', 'crumb')
      crumb.title = name

      if (depth === 0) crumb.append(icon('ring'))
      else breadcrumbs.append(icon('chevron', 'icon crumb-separator'))
      crumb.append(element('span', undefined, name))

      if (crumb instanceof HTMLButtonElement) {
        crumb.type = 'button'
        crumb.addEventListener('click', () => navigate(folderPath.slice(0, depth)))
      } else {
        crumb.setAttribute('aria-current', 'location')
      }

      breadcrumbs.append(crumb)
    })
  }

  function renderItemIcon(item: Item) {
    const holder = element('span', 'item-icon')
    holder.setAttribute('aria-hidden', 'true')

    if (item.path !== null && item.icon && pngData.test(item.icon)) {
      const image = element('img')
      image.alt = ''
      image.addEventListener('error', () => image.replaceWith(icon('program')), { once: true })
      image.src = item.icon
      holder.append(image)
    } else {
      holder.append(icon(item.path === null ? 'folder' : 'program'))
    }
    return holder
  }

  function actionButton(action: Action, glyph: string, label: string, disabled = false) {
    const button = element('button', 'icon-button')
    button.type = 'button'
    button.dataset.action = action
    button.title = label
    button.setAttribute('aria-label', label)
    if (disabled) button.dataset.limit = ''
    button.append(icon(glyph))
    return button
  }

  function renderRow(item: Item, index: number, total: number) {
    const row = element('li', 'item-row')
    row.dataset.index = String(index)
    const number = element('span', 'slot', String(index + 1))
    number.setAttribute('aria-hidden', 'true')
    row.append(number, renderItemIcon(item))

    const actions = element('div', 'row-actions')
    if (editing === item) {
      const field = element('input', 'name-input')
      field.id = 'item-name'
      field.type = 'text'
      field.setAttribute('aria-label', t('Назва елемента', 'Item name'))
      field.value = displayName(item)
      field.addEventListener('input', () => {
        field.removeAttribute('aria-invalid')
        syncControls()
      })
      row.append(field)
      actions.append(actionButton('commit', 'check', t('Підтвердити назву', 'Confirm name')), actionButton('cancel', 'close', t('Скасувати перейменування', 'Cancel rename')))
    } else {
      const name = element('span', 'item-name', displayName(item))
      name.title = displayName(item)
      if (item.path === null) {
        const open = element('button', 'open-folder')
        open.type = 'button'
        open.dataset.action = 'open'
        open.title = t(`Відкрити папку «${item.name}»`, `Open folder “${item.name}”`)
        const folderName = element('span', 'folder-name')
        folderName.append(name, icon('chevron'))
        open.append(folderName, element('span', 'item-detail', t(`${item.children.length} / ${maxItems} у папці`, `${item.children.length} / ${maxItems} in folder`)))
        row.append(open)
      } else {
        const info = element('div', 'item-text')
        const path = element('span', 'item-detail', item.path)
        path.title = item.path
        info.append(name, path)
        row.append(info)
      }

      actions.append(
        actionButton('up', 'up', t('Перемістити вище', 'Move up'), index === 0),
        actionButton('down', 'down', t('Перемістити нижче', 'Move down'), index === total - 1),
        actionButton('rename', 'rename', t('Перейменувати', 'Rename')),
        actionButton('delete', 'delete', t('Видалити', 'Delete')),
      )
    }
    row.append(actions)
    return row
  }

  function renderMenu() {
    const items = currentItems()
    count.textContent = `${items.length} / ${maxItems}`
    count.toggleAttribute('data-full', items.length >= maxItems)
    renderBreadcrumbs()
    itemList.replaceChildren(...items.map((item, index) => renderRow(item, index, items.length)))
    emptyState.hidden = items.length > 0

    if (initialized) {
      emptyTitle.textContent = folderPath.length > 0 ? t('Папка порожня', 'Empty folder') : t('Меню порожнє', 'Empty menu')
      emptyDetail.textContent = folderPath.length < maxFolderDepth ? t('Додайте програму або папку.', 'Add an app or folder.') : t('Додайте програму.', 'Add an app.')
    } else {
      emptyTitle.textContent = busy ? t('Завантаження елементів…', 'Loading items…') : t('Меню недоступне', 'Menu unavailable')
      emptyDetail.textContent = ''
    }
    syncControls()
  }

  function keyLabel(key: string) {
    const labels: Record<string, string> = {
      Control: 'Ctrl', Super: 'Win', Meta: 'Win', Space: t('Пробіл', 'Space'),
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
      Insert: 'Ins', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn',
    }
    return labels[key] ?? key.replace(/^(?:Key|Digit)(?=[A-Z0-9]$)/, '')
  }

  function renderShortcut() {
    shortcutButton.setAttribute('aria-pressed', String(recording))
    shortcutKeys.replaceChildren()
    if (recording) {
      shortcutKeys.textContent = t('Натисніть клавіші…', 'Press keys…')
      shortcutHint.textContent = t('Esc скасовує запис.', 'Press Esc to cancel.')
    } else {
      config.shortcut.split('+').map(key => key.trim()).forEach((key, index) => {
        if (index > 0) shortcutKeys.append(element('span', undefined, '+'))
        shortcutKeys.append(element('kbd', undefined, keyLabel(key)))
      })
      shortcutHint.textContent = t('Натисніть, щоб змінити комбінацію.', 'Click to change the shortcut.')
    }
  }

  function focusRow(index: number, action: Action) {
    const row = itemList.querySelector<HTMLElement>(`[data-index="${index}"]`)
    const control = row?.querySelector<HTMLButtonElement>(`[data-action="${action}"]:not(:disabled)`) ??
      row?.querySelector<HTMLButtonElement>('button:not(:disabled)') ??
      (!addFilesButton.disabled ? addFilesButton : breadcrumbs.querySelector<HTMLButtonElement>('button:last-of-type'))
    control?.focus()
  }

  function finishRename() {
    const input = nameInput()
    if (!editing || !input) return true

    const name = input.value.trim()
    if (!name || Array.from(name).length > maxNameLength || controlChars.test(name)) {
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      showStatus(t(`Введіть назву від 1 до ${maxNameLength} символів.`, `Enter a name between 1 and ${maxNameLength} characters.`), 'error')
      return false
    }
    if (name !== displayName(editing)) {
      delete editing.englishName
      editing.name = name
      markDirty()
    }
    editing = undefined
    return true
  }

  function navigate(path: number[], indexToFocus?: number) {
    if (busy || !initialized || !finishRename()) return
    folderPath = path
    renderMenu()
    listScroll.scrollTop = 0
    if (indexToFocus !== undefined) focusRow(indexToFocus, 'open')
    else addFilesButton.focus()
  }

  function beginRename(item: Item) {
    if (!finishRename()) return
    editing = item
    renderMenu()
    const field = nameInput()
    field?.focus()
    field?.select()
  }

  function endRename(index: number, saveName: boolean) {
    if (saveName && !finishRename()) return
    if (!saveName && nameInput()?.getAttribute('aria-invalid') === 'true') {
      showStatus(dirty ? t('Є незбережені зміни.', 'You have unsaved changes.') : '')
    }
    editing = undefined
    renderMenu()
    focusRow(index, 'rename')
  }

  function moveItem(items: Item[], index: number, direction: 'up' | 'down') {
    const destination = index + (direction === 'up' ? -1 : 1)
    if (!items[destination] || !finishRename()) return
    const item = items[index]
    items[index] = items[destination]
    items[destination] = item
    markDirty()
    renderMenu()
    focusRow(destination, direction)
  }

  function removeItem(item: Item) {
    const items = currentItems()
    const index = items.indexOf(item)
    if (index < 0) return
    items.splice(index, 1)
    markDirty()
    renderMenu()
    focusRow(Math.min(index, items.length - 1), 'delete')
  }

  function requestDelete(item: Item) {
    if (!finishRename()) return

    if (item.path === null && item.children.length > 0) {
      pendingDeletion = item
      deleteDetail.textContent = t(`Папку «${item.name}» та її вміст буде видалено з меню після збереження.`, `Saving changes will remove “${item.name}” and its contents from the menu.`)
      renderMenu()
      deleteDialog.showModal()
    } else {
      removeItem(item)
    }
  }

  function addFolder() {
    const items = currentItems()
    if (busy || !initialized || items.length >= maxItems || folderPath.length >= maxFolderDepth || !finishRename()) return

    const baseName = t('Нова папка', 'New folder')
    const names = new Set(items.map(item => item.name))
    let name = baseName
    for (let suffix = 2; names.has(name); suffix += 1) name = `${baseName} ${suffix}`
    const item: Item = { name, path: null, children: [] }
    items.push(item)
    markDirty()
    beginRename(item)
  }

  function programName(path: string) {
    const filename = path.split(/[\\/]/).at(-1) ?? ''
    const stem = filename.replace(executableExtension, '').trim()
    return Array.from(stem || filename).slice(0, maxNameLength).join('').trimEnd()
  }

  async function appendPrograms(paths: string[]) {
    if (!bridge || paths.length === 0) return
    const items = currentItems()
    const supported = paths.filter(path => executableExtension.test(path))
    if (supported.length === 0) {
      showStatus(t('Можна додавати лише файли .exe та .lnk.', 'Only .exe and .lnk files are supported.'), 'error')
      return
    }
    const available = maxItems - items.length
    if (available <= 0) {
      showStatus(t('У цьому колі вже 8 елементів.', 'This ring already has 8 items.'), 'error')
      return
    }

    showStatus(t('Додаємо програми…', 'Adding apps…'))
    const selected = supported.slice(0, available)
    const newItems = await Promise.all(selected.map(async (path): Promise<Item> => {
      const image = await bridge.invoke<string | null>('file_icon', { path }).catch(() => null)
      return { name: programName(path), path, children: [], icon: image }
    }))
    items.push(...newItems)
    markDirty()
    renderMenu()
    if (supported.length > selected.length) showStatus(t('Додано програми, що вмістилися в поточне коло. У ньому вже 8 елементів.', 'Only the apps that fit were added. This ring now has 8 items.'))
    else if (paths.length > supported.length) showStatus(t('Додано лише файли .exe та .lnk.', 'Only .exe and .lnk files were added.'))
    listScroll.scrollTop = listScroll.scrollHeight
  }

  async function addPrograms(paths?: string[]) {
    if (!bridge || busy || !initialized || !finishRename()) return
    if (currentItems().length >= maxItems) {
      showStatus(t('У цьому колі вже 8 елементів.', 'This ring already has 8 items.'), 'error')
      return
    }
    busy = true
    renderMenu()
    try {
      await appendPrograms(paths ?? await bridge.invoke<string[]>('pick_files'))
    } catch (error) {
      showStatus(errorText(error, t('Не вдалося додати програми.', 'Could not add apps.')), 'error')
    } finally {
      busy = false
      syncControls()
      if (paths === undefined) focusRow(currentItems().length - 1, 'rename')
    }
  }

  function readDragEvent(payload: DragPayload) {
    if (payload.type === 'enter') {
      dropOverlay.hidden = busy || !initialized || currentItems().length >= maxItems ||
        !payload.paths.some(path => executableExtension.test(path))
    } else if (payload.type === 'drop') {
      dropOverlay.hidden = true
      void addPrograms(payload.paths)
    } else if (payload.type === 'leave') {
      dropOverlay.hidden = true
    }
  }

  async function loadSettings() {
    if (!bridge || busy) return
    busy = true
    retryButton.hidden = true
    renderMenu()
    showStatus(t('Завантажуємо налаштування…', 'Loading settings…'))
    try {
      const state = await bridge.invoke<SettingsState>('settings_state')
      applyLanguage(state.language ?? 'uk')
      config = state.config
      autostart = state.autostart
      autostartCheckbox.checked = autostart
      initialized = true
      showStatus(t('Зміни застосовуються після збереження.', 'Save changes to apply them.'))
    } catch (error) {
      showStatus(errorText(error, t('Не вдалося завантажити налаштування.', 'Could not load settings.')), 'error')
      retryButton.hidden = false
    } finally {
      busy = false
      renderMenu()
      renderShortcut()
    }
  }

  async function saveSettings() {
    if (!bridge || busy || !initialized || !finishRename() || !dirty) return
    busy = true
    renderMenu()
    showStatus(t('Зберігаємо зміни…', 'Saving changes…'))
    try {
      const state = await bridge.invoke<SettingsState>('save_settings', { config, autostart })
      config = state.config
      autostart = state.autostart
      autostartCheckbox.checked = autostart
      folderPath = folderPath.slice(0, folderTrail().length)
      dirty = false
      showStatus(t('Зміни збережено.', 'Changes saved.'), 'success')
    } catch (error) {
      showStatus(errorText(error, t('Не вдалося зберегти зміни.', 'Could not save changes.')), 'error')
    } finally {
      busy = false
      renderMenu()
      renderShortcut()
    }
  }

  function stopRecording() {
    if (!recording) return
    recording = false
    renderShortcut()
  }

  function recordShortcut(event: KeyboardEvent) {
    if (!recording) return
    event.preventDefault()
    event.stopImmediatePropagation()

    if (event.code === 'Escape') {
      stopRecording()
      return
    }
    if (event.repeat || modifierCodes.test(event.code)) return

    const modifiers = []
    if (event.ctrlKey) modifiers.push('Ctrl')
    if (event.altKey) modifiers.push('Alt')
    if (event.shiftKey) modifiers.push('Shift')
    if (event.metaKey) modifiers.push('Super')
    if (modifiers.length === 0 || !hotkeyCodes.test(event.code)) {
      shortcutHint.textContent = t('Поєднайте Ctrl, Alt, Shift або Win з іншою клавішею.', 'Combine Ctrl, Alt, Shift or Win with another key.')
      return
    }

    const key = event.code.replace(/^(?:Key|Digit)(?=[A-Z0-9]$)/, '')
    const shortcut = [...modifiers, key].join('+')
    if (config.shortcut !== shortcut) {
      config.shortcut = shortcut
      markDirty()
    }
    stopRecording()
  }

  itemList.addEventListener('click', event => {
    if (!(event.target instanceof Element) || busy) return
    const button = event.target.closest<HTMLButtonElement>('button[data-action]')
    const row = button?.closest<HTMLElement>('[data-index]')
    if (!button || !row) return

    const items = currentItems()
    const index = Number(row.dataset.index)
    const item = items[index]
    if (!item) return

    const action = button.dataset.action as Action
    switch (action) {
      case 'open': navigate([...folderPath, index], 0); break
      case 'rename': beginRename(item); break
      case 'up':
      case 'down': moveItem(items, index, action); break
      case 'delete': requestDelete(item); break
      case 'commit': endRename(index, true); break
      case 'cancel': endRename(index, false); break
    }
  })

  itemList.addEventListener('keydown', event => {
    if (!(event.target instanceof HTMLInputElement) || event.target.id !== 'item-name' || event.isComposing) return
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    const index = Number(event.target.closest<HTMLElement>('[data-index]')?.dataset.index)
    endRename(index, event.key === 'Enter')
  })

  languageSelect.addEventListener('change', () => void changeLanguage())
  addFilesButton.addEventListener('click', () => void addPrograms())
  addFolderButton.addEventListener('click', addFolder)
  autostartCheckbox.addEventListener('change', () => {
    autostart = autostartCheckbox.checked
    markDirty()
  })
  shortcutButton.addEventListener('click', () => {
    recording = !recording
    renderShortcut()
  })
  shortcutButton.addEventListener('blur', stopRecording)
  window.addEventListener('blur', stopRecording)
  window.addEventListener('keydown', recordShortcut, { capture: true })
  retryButton.addEventListener('click', () => void loadSettings())
  confirmDeleteButton.addEventListener('click', () => {
    const item = pendingDeletion
    deleteDialog.close()
    if (item) removeItem(item)
  })
  deleteDialog.addEventListener('close', () => { pendingDeletion = undefined })
  form.addEventListener('submit', event => {
    event.preventDefault()
    void saveSettings()
  })

  renderShortcut()
  if (bridge) {
    void loadSettings()
    void native.webview?.getCurrentWebview().onDragDropEvent(event => readDragEvent(event.payload)).catch(error => {
      console.error(t('Не вдалося ввімкнути перетягування файлів.', 'Could not enable file drag and drop.'), error)
    })
  } else {
    renderMenu()
    showStatus(t('Відкрийте налаштування з меню Tosen у Windows.', 'Open Settings from the Tosen menu in Windows.'))
  }
})()
