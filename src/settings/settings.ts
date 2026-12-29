(() => {
  type Item = { name: string; path: string | null; children: Item[]; icon?: string | null }
  type Config = { shortcut: string; items: Item[] }
  type SettingsState = { config: Config; autostart: boolean }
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

  let config: Config = { shortcut: 'Ctrl+Alt+Space', items: [] }
  let autostart = false
  let initialized = false
  let dirty = false
  let busy = false
  let recording = false
  let folderPath: number[] = []
  let editing: Item | undefined
  let pendingDeletion: Item | undefined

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
    showStatus('Є незбережені зміни.')
    syncControls()
  }

  function nameInput() {
    return itemList.querySelector<HTMLInputElement>('#item-name')
  }

  function syncControls() {
    const locked = busy || !initialized
    const full = currentItems().length >= maxItems
    const atMaxDepth = folderPath.length >= maxFolderDepth
    const nameChanged = editing && nameInput()?.value.trim() !== editing.name

    addFilesButton.disabled = locked || full
    addFolderButton.disabled = locked || full || atMaxDepth
    const fullHint = 'У цьому колі вже 8 елементів.'
    addFilesButton.title = full ? fullHint : 'Вибрати файли .exe або .lnk'
    addFolderButton.title = full ? fullHint : atMaxDepth ? 'Досягнуто п’ятого рівня меню.' : 'Створити папку в поточному колі'
    shortcutButton.disabled = locked
    autostartCheckbox.disabled = locked
    saveButton.disabled = locked || !(dirty || nameChanged)
    menuPanel.setAttribute('aria-busy', String(busy))

    for (const button of menuPanel.querySelectorAll<HTMLButtonElement>('#item-list button, #breadcrumbs button')) {
      button.disabled = locked || button.hasAttribute('data-limit')
    }
  }

  function renderBreadcrumbs() {
    const names = ['Головне меню', ...folderTrail().map(item => item.name)]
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
      field.setAttribute('aria-label', 'Назва елемента')
      field.value = item.name
      field.addEventListener('input', () => {
        field.removeAttribute('aria-invalid')
        syncControls()
      })
      row.append(field)
      actions.append(actionButton('commit', 'check', 'Підтвердити назву'), actionButton('cancel', 'close', 'Скасувати перейменування'))
    } else {
      const name = element('span', 'item-name', item.name)
      name.title = item.name
      if (item.path === null) {
        const open = element('button', 'open-folder')
        open.type = 'button'
        open.dataset.action = 'open'
        open.title = `Відкрити папку «${item.name}»`
        const folderName = element('span', 'folder-name')
        folderName.append(name, icon('chevron'))
        open.append(folderName, element('span', 'item-detail', `${item.children.length} / ${maxItems} у папці`))
        row.append(open)
      } else {
        const info = element('div', 'item-text')
        const path = element('span', 'item-detail', item.path)
        path.title = item.path
        info.append(name, path)
        row.append(info)
      }

      actions.append(
        actionButton('up', 'up', 'Перемістити вище', index === 0),
        actionButton('down', 'down', 'Перемістити нижче', index === total - 1),
        actionButton('rename', 'rename', 'Перейменувати'),
        actionButton('delete', 'delete', 'Видалити'),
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
      emptyTitle.textContent = folderPath.length > 0 ? 'Папка порожня' : 'Меню порожнє'
      emptyDetail.textContent = folderPath.length < maxFolderDepth ? 'Додайте програму або папку.' : 'Додайте програму.'
    } else {
      emptyTitle.textContent = busy ? 'Завантаження елементів…' : 'Меню недоступне'
      emptyDetail.textContent = ''
    }
    syncControls()
  }

  function keyLabel(key: string) {
    const labels: Record<string, string> = {
      Control: 'Ctrl', Super: 'Win', Meta: 'Win', Space: 'Пробіл',
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
      Insert: 'Ins', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn',
    }
    return labels[key] ?? key.replace(/^(?:Key|Digit)(?=[A-Z0-9]$)/, '')
  }

  function renderShortcut() {
    shortcutButton.setAttribute('aria-pressed', String(recording))
    shortcutKeys.replaceChildren()
    if (recording) {
      shortcutKeys.textContent = 'Натисніть клавіші…'
      shortcutHint.textContent = 'Esc скасовує запис.'
    } else {
      config.shortcut.split('+').map(key => key.trim()).forEach((key, index) => {
        if (index > 0) shortcutKeys.append(element('span', undefined, '+'))
        shortcutKeys.append(element('kbd', undefined, keyLabel(key)))
      })
      shortcutHint.textContent = 'Натисніть, щоб змінити комбінацію.'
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
      showStatus(`Введіть назву від 1 до ${maxNameLength} символів.`, 'error')
      return false
    }
    if (name !== editing.name) {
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
      showStatus(dirty ? 'Є незбережені зміни.' : '')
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
      deleteDetail.textContent = `Папку «${item.name}» та її вміст буде видалено з меню після збереження.`
      renderMenu()
      deleteDialog.showModal()
    } else {
      removeItem(item)
    }
  }

  function addFolder() {
    const items = currentItems()
    if (busy || !initialized || items.length >= maxItems || folderPath.length >= maxFolderDepth || !finishRename()) return

    const baseName = 'Нова папка'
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
      showStatus('Можна додавати лише файли .exe та .lnk.', 'error')
      return
    }
    const available = maxItems - items.length
    if (available <= 0) {
      showStatus('У цьому колі вже 8 елементів.', 'error')
      return
    }

    showStatus('Додаємо програми…')
    const selected = supported.slice(0, available)
    const newItems = await Promise.all(selected.map(async (path): Promise<Item> => {
      const image = await bridge.invoke<string | null>('file_icon', { path }).catch(() => null)
      return { name: programName(path), path, children: [], icon: image }
    }))
    items.push(...newItems)
    markDirty()
    renderMenu()
    if (supported.length > selected.length) showStatus('Додано програми, що вмістилися в поточне коло. У ньому вже 8 елементів.')
    else if (paths.length > supported.length) showStatus('Додано лише файли .exe та .lnk.')
    listScroll.scrollTop = listScroll.scrollHeight
  }

  async function addPrograms(paths?: string[]) {
    if (!bridge || busy || !initialized || !finishRename()) return
    if (currentItems().length >= maxItems) {
      showStatus('У цьому колі вже 8 елементів.', 'error')
      return
    }
    busy = true
    renderMenu()
    try {
      await appendPrograms(paths ?? await bridge.invoke<string[]>('pick_files'))
    } catch (error) {
      showStatus(errorText(error, 'Не вдалося додати програми.'), 'error')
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
    showStatus('Завантажуємо налаштування…')
    try {
      const state = await bridge.invoke<SettingsState>('settings_state')
      config = state.config
      autostart = state.autostart
      autostartCheckbox.checked = autostart
      initialized = true
      showStatus('Зміни застосовуються після збереження.')
    } catch (error) {
      showStatus(errorText(error, 'Не вдалося завантажити налаштування.'), 'error')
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
    showStatus('Зберігаємо зміни…')
    try {
      const state = await bridge.invoke<SettingsState>('save_settings', { config, autostart })
      config = state.config
      autostart = state.autostart
      autostartCheckbox.checked = autostart
      folderPath = folderPath.slice(0, folderTrail().length)
      dirty = false
      showStatus('Зміни збережено.', 'success')
    } catch (error) {
      showStatus(errorText(error, 'Не вдалося зберегти зміни.'), 'error')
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
      shortcutHint.textContent = 'Поєднайте Ctrl, Alt, Shift або Win з іншою клавішею.'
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
      console.error('Не вдалося ввімкнути перетягування файлів.', error)
    })
  } else {
    renderMenu()
    showStatus('Відкрийте налаштування з меню Tosen у Windows.')
  }
})()
