(() => {
  type Language = 'uk' | 'en'
  type Item = {
    englishName?: string | null
    name: string
    path: string | null
    children: Item[]
    icon?: string | null
  }

  const appWindow = window as Window & {
    __TAURI__?: { core: { invoke: (command: string, data?: Record<string, number>) => Promise<unknown> } }
    tosen?: Menu
  }

  type Menu = {
    configure: (items: Item[], language?: Language) => void
    setLanguage: (language: Language) => void
    open: (id: number) => void
    enter: (id: number, indices: number[]) => void
    select: (id: number, index: number) => void
    close: (id: number) => void
  }

  const wheel = document.querySelector<SVGSVGElement>('#wheel')!
  const nameNode = document.querySelector<SVGTextElement>('#name')!
  const emptyNode = document.querySelector<SVGTextElement>('#empty')!
  const wedges = document.querySelector('#wedges')!
  const lines = document.querySelector('#lines')!
  const icons = document.querySelector('#icons')!
  const bridge = appWindow.__TAURI__?.core
  const segmenter = new Intl.Segmenter('uk', { granularity: 'grapheme' })
  const pngData = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/

  const hub = document.querySelector('#hub')!
  let english = false
  let selectedIndex = -1
  let root: Item[] = []
  let sessionRoot: Item[] = []
  let renderedRoot: Item[] | undefined
  let items: Item[] = []
  let folder: Item | undefined
  let sectors: SVGGElement[] = []
  let itemIcons: SVGGElement[] = []
  let session = 0

  function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value))
    return element
  }

  function point(radius: number, angle: number) {
    const radians = angle * Math.PI / 180
    return [radius * Math.sin(radians), -radius * Math.cos(radians)]
      .map(value => Number(value.toFixed(3)))
      .join(' ')
  }

  function arc(radius: number, start: number, end: number) {
    return `A${radius} ${radius} 0 ${Math.abs(end - start) > 180 ? 1 : 0} ${end > start ? 1 : 0} ${point(radius, end)}`
  }

  function drawSector(angle: number, span: number) {
    const start = angle - span / 2
    const end = angle + span / 2
    const group = svg('g')

    if (span === 360) {
      const annulus = `M${point(150, 0)} ${arc(150, 0, 180)} ${arc(150, 180, 360)} Z
        M${point(61, 0)} ${arc(61, 360, 180)} ${arc(61, 180, 0)} Z`
      group.append(svg('path', { class: 'sector', d: annulus }), svg('circle', { class: 'arc', r: 145 }))
    } else {
      const sector = `M${point(61, start)} L${point(150, start)} ${arc(150, start, end)}
        L${point(61, end)} ${arc(61, end, start)} Z`
      const outerArc = `M${point(145, start + 3)} ${arc(145, start + 3, end - 3)}`
      const seam = `M${point(61, start)} L${point(150, start)}`
      group.append(svg('path', { class: 'sector', d: sector }), svg('path', { class: 'arc', d: outerArc }))
      lines.append(svg('path', { class: 'recess', d: seam }), svg('path', { class: 'divider', d: seam }))
    }

    wedges.append(group)
    return group
  }

  function drawIcon(item: Item, angle: number) {
    const group = svg('g', { class: 'item-icon' })
    const [x, y] = point(105, angle).split(' ').map(Number)
    const bounds = { x: x - 16, y: y - 16, width: 32, height: 32 }
    const fallback = () => svg('use', { ...bounds, href: item.path === null ? '#folder-icon' : '#program-icon' })

    if (item.path !== null && item.icon && pngData.test(item.icon)) {
      const image = svg('image', { ...bounds, href: item.icon })
      image.addEventListener('error', () => image.replaceWith(fallback()), { once: true })
      group.append(image)
    } else {
      group.append(fallback())
    }

    icons.append(group)
    return group
  }

  function fitName(name: string) {
    nameNode.textContent = name
    if (nameNode.getComputedTextLength() <= 103) return

    const characters = Array.from(segmenter.segment(name), entry => entry.segment)
    let min = 0
    let max = characters.length
    while (min < max) {
      const length = Math.ceil((min + max) / 2)
      nameNode.textContent = `${characters.slice(0, length).join('').trimEnd()}…`
      if (nameNode.getComputedTextLength() <= 103) min = length
      else max = length - 1
    }
    nameNode.textContent = `${characters.slice(0, min).join('').trimEnd()}…`
  }

  function highlight(index: number) {
    const selected = items[index]
    selectedIndex = index
    const label = (english ? selected?.englishName : null) ?? selected?.name ?? folder?.name
    const hasLabel = label !== undefined
    wheel.classList.toggle('selected', selected !== undefined)
    wheel.classList.toggle('has-label', hasLabel)
    nameNode.classList.toggle('idle', !hasLabel)
    fitName(label ?? 'Tosen')
    const title = english ? 'Tosen menu' : 'Меню Tosen'
    wheel.setAttribute('aria-label', label ? `${title} — ${label}` : title)

    sectors.forEach((sector, i) => {
      sector.classList.toggle('active', index === i)
      itemIcons[i].classList.toggle('active', index === i)
    })
  }

  function render(next: Item[], nextFolder?: Item) {
    items = next.slice(0, 8)
    folder = nextFolder
    wedges.replaceChildren()
    lines.replaceChildren()
    icons.replaceChildren()
    sectors = []
    itemIcons = []

    if (items.length > 0) {
      const span = 360 / items.length
      items.forEach((item, i) => {
        const sector = drawSector(span * i, span)
        sector.classList.toggle('folder', item.path === null)
        sectors.push(sector)
        itemIcons.push(drawIcon(item, span * i))
      })
    }

    renderEmpty()
    highlight(-1)
  }

  function renderEmpty() {
    const emptyFolder = english ? 'Empty folder' : 'Папка порожня'
    const emptyMenu = english ? 'Empty menu' : 'Меню порожнє'
    emptyNode.textContent = items.length ? '' : folder ? emptyFolder : emptyMenu
  }

  const menu: Menu = {
    setLanguage(language) {
      english = language === 'en'
      document.documentElement.lang = language
      hub.setAttribute('aria-label', english ? 'Open settings' : 'Відкрити налаштування')
      hub.querySelector('title')!.textContent = english ? 'Settings' : 'Налаштування'
      renderEmpty()
      highlight(selectedIndex)
    },
    configure(next, language) {
      if (language && language !== document.documentElement.lang) menu.setLanguage(language)
      root = next
      if (session === 0) {
        render(root)
        renderedRoot = root
      }
    },
    open(id) {
      session = id
      sessionRoot = root
      if (folder || renderedRoot !== root) {
        render(root)
        renderedRoot = root
      } else {
        highlight(-1)
      }
      wheel.classList.remove('entering')
      wheel.getBoundingClientRect()
      wheel.classList.add('open')
      requestAnimationFrame(() => {
        if (session !== id) return
        void bridge?.invoke('frame', { id, ordinal: 1 })
        requestAnimationFrame(() => {
          if (session === id) void bridge?.invoke('frame', { id, ordinal: 2 })
        })
      })
    },
    enter(id, indices) {
      if (session !== id || indices.length === 0) return

      let level = sessionRoot
      let nextFolder: Item | undefined
      for (const index of indices) {
        const candidate = level[index]
        if (!candidate || candidate.path !== null) return
        nextFolder = candidate
        level = candidate.children
      }
      wheel.classList.remove('entering')
      render(level, nextFolder)
      wheel.getBoundingClientRect()
      wheel.classList.add('entering')
    },
    select(id, index) {
      if (session === id) highlight(index)
    },
    close(id) {
      if (session !== id) return
      session = 0
      wheel.classList.remove('open')
      highlight(-1)
    },
  }

  appWindow.tosen = menu
  document.addEventListener('contextmenu', event => event.preventDefault())
  window.addEventListener('load', () => {
    if (bridge) void bridge.invoke('ready')
    else menu.open(1)
  })
})()
