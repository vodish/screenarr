/* ============================================================
   Screenshot Editor — vanilla JS
   Экран-1: загрузка (paste / drag&drop / upload)
   Экран-2: доп. объекты (Crop, Arrow, Text, Rectangle, Blur),
            пресеты Size1/Size2, экспорт Copy/Save/Reset,
            inline-редактирование текста, история (Undo/Redo)
   ============================================================ */
(function () {
  'use strict';

  /* ---------- Хелперы DOM ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ---------- Ссылки на элементы ---------- */
  const screenDrop = $('#screen-drop');
  const screenEditor = $('#screen-editor');
  const fileInput = $('#file-input');
  const canvasWrap = $('#canvas-wrap');
  const canvas = $('#editor-canvas');
  const ctx = canvas.getContext('2d');
  const toolbar = $('#toolbar');
  const collapseBtn = $('#collapse-btn');

  /* ---------- Константы ---------- */
  const FONT_FAMILY = 'Arial, Helvetica, sans-serif';

  const COLORS = {
    arrow: '#ff00e5',
    rect: '#ff00e5',
    text: '#ff00e5'
  };

  // Пресеты размера: Size1 — мелкий, Size2 — крупный.
  // Применяются ко ВСЕМ дополнительным объектам.
  const PRESETS = {
    1: { arrowWidth: 8, arrowHead: 38, rectWidth: 8, fontSize: 36, blur: 16 },
    2: { arrowWidth: 14, arrowHead: 51, rectWidth: 12, fontSize: 46, blur: 16 },
  };

  /* ---------- Состояние ---------- */
  const state = {
    baseImage: null,   // HTMLImageElement
    baseWidth: 0,
    baseHeight: 0,
    objects: [],       // { id, type, ... }
    selectedId: null,
    tool: null,        // 'crop' | 'arrow' | 'text' | 'rect' | 'blur' | null
    sizePreset: 1,
    drag: null,
    viewScale: 1,      // экранных px на 1 px изображения
    nextId: 1
  };

  // ---------- История изменений ----------
  let history = [];
  let historyIndex = -1;

  // ---------- Inline-редактор текста ----------
  let textEditor = null;   // <textarea>
  let textEditId = null;   // id редактируемого объекта
  let textEditOrig = '';   // исходный текст
  let textSelStart = 0;    // начало выделения в textarea
  let textSelEnd = 0;      // конец выделения в textarea

  const preset = () => PRESETS[state.sizePreset];
  const getObject = (id) => state.objects.find((o) => o.id === id) || null;

  /* ============================================================
     Экраны
     ============================================================ */
  function showDrop() {
    screenDrop.classList.remove('hidden');
    screenEditor.classList.add('hidden');
  }

  function showEditor() {
    screenDrop.classList.add('hidden');
    screenEditor.classList.remove('hidden');
  }

  /* ============================================================
     Загрузка изображения
     ============================================================ */
  function loadFromFile(file) {
    if (!file || !/^image\//.test(file.type)) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => setBaseImage(img);
      img.onerror = () => alert('Не удалось прочитать изображение');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function setBaseImage(img) {
    endTextEditing(false);
    state.baseImage = img;
    state.baseWidth = img.naturalWidth || img.width;
    state.baseHeight = img.naturalHeight || img.height;
    state.objects = [];
    state.selectedId = null;
    state.tool = 'arrow';   // инструмент по умолчанию
    state.drag = null;
    state.nextId = 1;

    showEditor();
    updateToolbarUI();
    updateCursor();
    fitCanvas();
    render();
    resetHistory();
  }

  /* ============================================================
     Геометрия холста / отображение
     ============================================================ */
  function fitCanvas() {
    if (!state.baseImage) return;
    const availW = Math.max(1, canvasWrap.clientWidth - 40);
    const availH = Math.max(1, canvasWrap.clientHeight - 40);

    // Скриншоты из буфера приходят в физических пикселях. На экранах с
    // масштабированием (Windows 125/150/200%) их «нативный» логический размер
    // = физические пиксели / devicePixelRatio. Показываем картинку в этом
    // размере, чтобы она совпадала с исходной областью экрана, а не была крупнее.
    const dpr = window.devicePixelRatio || 1;
    const nativeW = state.baseWidth / dpr;
    const nativeH = state.baseHeight / dpr;

    // Не увеличиваем сверх нативного размера — иначе скриншот «мылится».
    const ratio = Math.min(availW / nativeW, availH / nativeH, 1);
    const w = Math.max(1, Math.round(nativeW * ratio));
    const h = Math.max(1, Math.round(nativeH * ratio));
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    state.viewScale = w / state.baseWidth;
  }

  function getPos(e) {
    const r = canvas.getBoundingClientRect();
    const sx = canvas.width / r.width;
    const sy = canvas.height / r.height;
    return {
      x: (e.clientX - r.left) * sx,
      y: (e.clientY - r.top) * sy
    };
  }

  /* ============================================================
     Отрисовка
     ============================================================ */
  function render() {
    if (!state.baseImage) return;
    canvas.width = state.baseWidth;
    canvas.height = state.baseHeight;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(state.baseImage, 0, 0, state.baseWidth, state.baseHeight);

    // Blur — размывает базовую картинку, поэтому рисуем до остальных объектов.
    for (const o of state.objects) if (o.type === 'blur') drawBlur(o);
    for (const o of state.objects) if (o.type === 'rect') drawRect(o);
    for (const o of state.objects) if (o.type === 'arrow') drawArrow(o);

    // Текст всегда рисует холст (в т.ч. редактируемый). Textarea служит только
    // для ввода, её текст прозрачный, поэтому ввод/выделение не меняют толщину
    // и размер глифов — «прыжок» исчезает.
    if (textEditId !== null) {
      const editing = getObject(textEditId);
      if (editing) drawTextSelection(editing, textSelStart, textSelEnd);
    }
    for (const o of state.objects) if (o.type === 'text') drawText(o);

    drawPreview();
    // Во время редактирования рамку рисует сам textarea (outline) — холст не дублируем.
    if (state.selectedId && state.selectedId !== textEditId) drawSelection();
  }

  function drawBlur(o) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(o.x, o.y, o.w, o.h);
    ctx.clip();
    ctx.filter = 'blur(' + o.strength + 'px)';
    ctx.drawImage(state.baseImage, 0, 0, state.baseWidth, state.baseHeight);
    ctx.filter = 'none';
    ctx.restore();
  }

  function drawRect(o) {
    ctx.save();
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.width;
    ctx.strokeRect(o.x, o.y, o.w, o.h);
    ctx.restore();
  }

  function drawArrow(o) {
    const dx = o.x2 - o.x1;
    const dy = o.y2 - o.y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const angle = Math.atan2(dy, dx);
    const head = Math.max(o.head, o.width * 3);

    // Линию обрезаем до основания наконечника, чтобы он перекрывал её полностью.
    const shaftX = o.x2 - ux * head * 0.6;
    const shaftY = o.y2 - uy * head * 0.6;

    ctx.save();
    ctx.strokeStyle = o.color;
    ctx.fillStyle = o.color;
    ctx.lineWidth = o.width;
    ctx.lineCap = 'round';

    // Древко
    ctx.beginPath();
    ctx.moveTo(o.x1, o.y1);
    ctx.lineTo(shaftX, shaftY);
    ctx.stroke();

    // Наконечник (сплошной треугольник поверх линии)
    ctx.beginPath();
    ctx.moveTo(o.x2, o.y2);
    ctx.lineTo(o.x2 - head * Math.cos(angle - Math.PI / 7), o.y2 - head * Math.sin(angle - Math.PI / 7));
    ctx.lineTo(o.x2 - head * Math.cos(angle + Math.PI / 7), o.y2 - head * Math.sin(angle + Math.PI / 7));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function textFont(size) {
    return '500 ' + size + 'px ' + FONT_FAMILY;
  }

  function measureText(o) {
    const lines = (o.text || ' ').split('\n');
    const lh = o.fontSize * 1.2;
    ctx.save();
    ctx.font = textFont(o.fontSize);
    let width = 0;
    for (const line of lines) width = Math.max(width, ctx.measureText(line).width);
    ctx.restore();
    return { width: width, height: Math.max(1, lines.length) * lh };
  }

  function drawText(o) {
    const lines = (o.text || '').split('\n');
    const lh = o.fontSize * 1.2;
    ctx.save();
    ctx.fillStyle = o.color;
    ctx.font = textFont(o.fontSize);
    ctx.textBaseline = 'top';
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], o.x, o.y + i * lh);
    }
    ctx.restore();
  }

  // Подсветку выделения рисуем сами на холсте, чтобы она не зависела от
  // системного рендеринга выделения в textarea (иначе глифы «жирнеют»).
  function drawTextSelection(o, start, end) {
    if (!o.text || start === end) return;
    if (start > end) { const t = start; start = end; end = t; }
    const lines = o.text.split('\n');
    const lh = o.fontSize * 1.2;
    ctx.save();
    ctx.font = textFont(o.fontSize);
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(0, 122, 255, 0.35)';
    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineStart = idx;
      const lineEnd = idx + line.length;
      idx = lineEnd + 1; // +1 — символ перевода строки
      const y = o.y + i * lh;
      const from = Math.max(start, lineStart);
      const to = Math.min(end, lineEnd);
      if (to > from) {
        const x1 = o.x + ctx.measureText(line.slice(0, from - lineStart)).width;
        const x2 = o.x + ctx.measureText(line.slice(0, to - lineStart)).width;
        ctx.fillRect(x1, y, x2 - x1, lh);
      }
      // Выбран перевод строки — показываем небольшой «хвост» в конце строки.
      if (end > lineEnd && start <= lineEnd) {
        const x1 = o.x + ctx.measureText(line).width;
        ctx.fillRect(x1, y, o.fontSize * 0.5, lh);
      }
    }
    ctx.restore();
  }

  /* ---------- Превью при создании объекта ---------- */
  function drawPreview() {
    const d = state.drag;
    if (!d || d.mode !== 'create') return;

    if (d.type === 'arrow') {
      drawArrow({
        x1: d.startX, y1: d.startY, x2: d.curX, y2: d.curY,
        width: preset().arrowWidth, head: preset().arrowHead, color: COLORS.arrow
      });
      return;
    }

    const x = Math.min(d.startX, d.curX);
    const y = Math.min(d.startY, d.curY);
    const w = Math.abs(d.curX - d.startX);
    const h = Math.abs(d.curY - d.startY);
    const lw = 2 / state.viewScale;

    if (d.type === 'crop') {
      // затемнение области вне выделения
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.rect(0, 0, state.baseWidth, state.baseHeight);
      ctx.rect(x, y, w, h);
      ctx.fill('evenodd');
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = lw;
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
      return;
    }

    // Blur — показываем размытие сразу во время протяжки
    if (d.type === 'blur' && w > 0 && h > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.filter = 'blur(' + preset().blur + 'px)';
      ctx.drawImage(state.baseImage, 0, 0, state.baseWidth, state.baseHeight);
      ctx.filter = 'none';
      ctx.restore();
    }

    ctx.save();
    ctx.setLineDash([6 / state.viewScale, 5 / state.viewScale]);
    ctx.strokeStyle = d.type === 'blur' ? '#007aff' : COLORS.rect;
    ctx.lineWidth = lw;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  /* ---------- Выделение объекта ---------- */
  function getObjectBounds(o) {
    if (o.type === 'arrow') {
      return {
        x: Math.min(o.x1, o.x2),
        y: Math.min(o.y1, o.y2),
        w: Math.abs(o.x2 - o.x1),
        h: Math.abs(o.y2 - o.y1)
      };
    }
    if (o.type === 'text') {
      const m = measureText(o);
      return { x: o.x, y: o.y, w: m.width, h: m.height };
    }
    return { x: o.x, y: o.y, w: o.w, h: o.h };
  }

  function getHandles(o) {
    if (!o) return [];
    if (o.type === 'arrow') {
      return [
        { name: 'start', x: o.x1, y: o.y1 },
        { name: 'end', x: o.x2, y: o.y2 }
      ];
    }
    if (o.type === 'text') return [];
    return [
      { name: 'nw', x: o.x, y: o.y },
      { name: 'ne', x: o.x + o.w, y: o.y },
      { name: 'se', x: o.x + o.w, y: o.y + o.h },
      { name: 'sw', x: o.x, y: o.y + o.h }
    ];
  }

  function drawSelection() {
    const o = getObject(state.selectedId);
    if (!o) return;

    const b = getObjectBounds(o);
    const pad = 4 / state.viewScale;

    ctx.save();
    ctx.setLineDash([5 / state.viewScale, 4 / state.viewScale]);
    ctx.strokeStyle = '#007aff';
    ctx.lineWidth = 1.5 / state.viewScale;
    ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    ctx.restore();

    const s = 8 / state.viewScale;
    for (const h of getHandles(o)) {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#007aff';
      ctx.lineWidth = 1.5 / state.viewScale;
      ctx.fillRect(h.x - s / 2, h.y - s / 2, s, s);
      ctx.strokeRect(h.x - s / 2, h.y - s / 2, s, s);
      ctx.restore();
    }
  }

  /* ============================================================
     Утилиты геометрии
     ============================================================ */
  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function distToSegment(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    return Math.hypot(p.x - px, p.y - py);
  }

  function hitTest(p) {
    for (let i = state.objects.length - 1; i >= 0; i--) {
      const o = state.objects[i];
      if (o.type === 'arrow') {
        const d = distToSegment(p, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 });
        if (d <= Math.max(o.width, 8) + 4) return o;
      } else if (o.type === 'text') {
        const m = measureText(o);
        if (p.x >= o.x && p.x <= o.x + m.width && p.y >= o.y && p.y <= o.y + m.height) return o;
      } else {
        if (p.x >= o.x && p.x <= o.x + o.w && p.y >= o.y && p.y <= o.y + o.h) return o;
      }
    }
    return null;
  }

  /* ============================================================
     История изменений (Undo / Redo)
     ============================================================ */
  function snapshot() {
    return {
      objects: state.objects.map((o) => Object.assign({}, o)),
      baseImage: state.baseImage,
      baseWidth: state.baseWidth,
      baseHeight: state.baseHeight,
      nextId: state.nextId,
      selectedId: state.selectedId
    };
  }

  function resetHistory() {
    history = [snapshot()];
    historyIndex = 0;
  }

  function pushHistory() {
    if (historyIndex < 0) return;
    history = history.slice(0, historyIndex + 1);
    history.push(snapshot());
    historyIndex = history.length - 1;
  }

  function restoreSnapshot(snap) {
    endTextEditing(false);
    state.objects = snap.objects.map((o) => Object.assign({}, o));
    state.baseImage = snap.baseImage;
    state.baseWidth = snap.baseWidth;
    state.baseHeight = snap.baseHeight;
    state.nextId = snap.nextId;
    state.selectedId = snap.selectedId;
    state.tool = null;
    state.drag = null;
    updateToolbarUI();
    updateCursor();
    fitCanvas();
    render();
  }

  function undo() {
    if (historyIndex > 0) {
      historyIndex--;
      restoreSnapshot(history[historyIndex]);
    }
  }

  function redo() {
    if (historyIndex < history.length - 1) {
      historyIndex++;
      restoreSnapshot(history[historyIndex]);
    }
  }

  /* ============================================================
     Инструменты
     ============================================================ */
  function setTool(tool) {
    endTextEditing(true);
    if (tool === null) {
      state.tool = null;
    } else {
      state.tool = state.tool === tool ? null : tool;
    }
    if (state.tool) state.selectedId = null;
    updateToolbarUI();
    updateCursor();
    render();
  }

  function updateToolbarUI() {
    $$('.size-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.size) === state.sizePreset);
    });
    $$('.tool-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === state.tool);
    });
  }

  function updateCursor() {
    canvas.style.cursor = state.tool ? 'crosshair' : 'default';
  }

  /* ---------- Обработчики указателя ---------- */
  function onPointerDown(e) {
    if (!state.baseImage) return;
    if (e.button !== undefined && e.button !== 0) return;

    const p = getPos(e);

    // 1) Тяга за маркер выделенного объекта
    if (state.selectedId) {
      const o = getObject(state.selectedId);
      for (const h of getHandles(o)) {
        if (dist(p, h) <= 10 / state.viewScale) {
          canvas.setPointerCapture(e.pointerId);
          state.drag = { mode: 'resize', handle: h.name, id: o.id, changed: false };
          render();
          return;
        }
      }
    }

    // 2) Инструмент Text — без захвата указателя, чтобы работал ввод
    if (state.tool === 'text') {
      createTextAt(p);
      return;
    }

    // 3) Инструменты создания с протяжкой
    if (state.tool) {
      canvas.setPointerCapture(e.pointerId);
      state.drag = {
        mode: 'create',
        type: state.tool,
        startX: p.x, startY: p.y,
        curX: p.x, curY: p.y
      };
      render();
      return;
    }

    // 4) Выделение / перемещение
    const hit = hitTest(p);
    state.selectedId = hit ? hit.id : null;
    if (hit) {
      canvas.setPointerCapture(e.pointerId);
      state.drag = { mode: 'move', id: hit.id, startX: p.x, startY: p.y, orig: Object.assign({}, hit), changed: false };
    }
    render();
  }

  function onPointerMove(e) {
    const d = state.drag;
    if (!d) return;
    const p = getPos(e);

    if (d.mode === 'create') {
      d.curX = p.x;
      d.curY = p.y;
      render();
    } else if (d.mode === 'move') {
      d.changed = true;
      applyMove(getObject(d.id), d.orig, p.x - d.startX, p.y - d.startY);
      render();
    } else if (d.mode === 'resize') {
      d.changed = true;
      applyResize(getObject(d.id), d.handle, p);
      render();
    }
  }

  function onPointerUp() {
    const d = state.drag;
    if (!d) return;
    state.drag = null;

    if (d.mode === 'create') {
      finalizeCreate(d);
    } else if ((d.mode === 'move' || d.mode === 'resize') && d.changed) {
      pushHistory();
    }
    render();
  }

  function applyMove(o, orig, dx, dy) {
    if (!o) return;
    if (o.type === 'arrow') {
      o.x1 = orig.x1 + dx; o.y1 = orig.y1 + dy;
      o.x2 = orig.x2 + dx; o.y2 = orig.y2 + dy;
    } else {
      o.x = orig.x + dx;
      o.y = orig.y + dy;
    }
  }

  function applyResize(o, handle, p) {
    if (!o) return;
    if (o.type === 'arrow') {
      if (handle === 'start') { o.x1 = p.x; o.y1 = p.y; }
      else { o.x2 = p.x; o.y2 = p.y; }
      return;
    }
    let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
    if (handle === 'nw') { x1 = p.x; y1 = p.y; }
    else if (handle === 'ne') { x2 = p.x; y1 = p.y; }
    else if (handle === 'se') { x2 = p.x; y2 = p.y; }
    else if (handle === 'sw') { x1 = p.x; y2 = p.y; }
    o.x = Math.min(x1, x2);
    o.y = Math.min(y1, y2);
    o.w = Math.abs(x2 - x1);
    o.h = Math.abs(y2 - y1);
  }

  /* ============================================================
     Inline-редактор текста
     ============================================================ */
  function startTextEditing(o) {
    endTextEditing(true);

    textEditId = o.id;
    textEditOrig = o.text || '';

    const ta = document.createElement('textarea');
    ta.className = 'text-editor';
    ta.value = o.text || '';
    ta.spellcheck = false;
    ta.rows = 1;
    ta.cols = 1;
    ta.wrap = 'off';
    document.body.appendChild(ta);
    textEditor = ta;
    textSelStart = 0;
    textSelEnd = 0;
    // Текст рисует холст; textarea — только ввод (её текст прозрачный).
    render();

    positionTextEditor(o);

    // Синхронизируем диапазон выделения с холстом, чтобы сами рисовали подсветку.
    const syncSelection = () => {
      textSelStart = ta.selectionStart || 0;
      textSelEnd = ta.selectionEnd || 0;
      render();
    };

    ta.addEventListener('input', () => {
      const obj = getObject(textEditId);
      if (!obj) return;
      obj.text = ta.value;
      textSelStart = ta.selectionStart || 0;
      textSelEnd = ta.selectionEnd || 0;
      positionTextEditor(obj);
      render();
    });

    ta.addEventListener('select', syncSelection);
    ta.addEventListener('keyup', syncSelection);
    ta.addEventListener('mouseup', syncSelection);

    ta.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        endTextEditing(false);
        return;
      }
      // Ctrl+Enter (Cmd+Enter) — подтверждаем ввод и сбрасываем инструмент Text.
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        endTextEditing(true);
        state.tool = null;
        state.selectedId = null;
        updateToolbarUI();
        updateCursor();
        render();
      }
      // Обычный Enter вставляет перевод строки; фиксация — по клику вне блока.
    });

    // Коммитим по blur только после того, как редактор реально получил фокус,
    // иначе сброс фокуса браузером сразу удалит пустой объект.
    ta._armed = false;
    ta.addEventListener('blur', () => {
      if (ta._armed) endTextEditing(true);
    });

    // Фокус откладываем на следующий тик — после действия по умолчанию pointerdown.
    setTimeout(() => {
      if (textEditor !== ta) return;
      ta.focus();
      // Каретку ставим в конец, без авто-выделения: выделение меняет
      // сглаживание глифов и выглядело как «прыжок» после первого ввода.
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
      textSelStart = len;
      textSelEnd = len;
      positionTextEditor(o);
      ta._armed = true;
      render();
    }, 0);
  }

  // Метрики шрифта холста. Нужны, чтобы CSS-строка textarea легла ровно туда же,
  // куда текст рисуется на холсте (учитываем полулидинг строки).
  function fontMetrics(size) {
    ctx.save();
    ctx.font = textFont(size);
    const m = ctx.measureText('Mg');
    ctx.restore();
    const ascent = m.fontBoundingBoxAscent;
    const descent = m.fontBoundingBoxDescent;
    if (typeof ascent === 'number' && typeof descent === 'number' && ascent + descent > 0) {
      return { ascent: ascent, descent: descent };
    }
    return { ascent: size * 0.905, descent: size * 0.212 }; // метрики Arial
  }

  function positionTextEditor(o) {
    if (!textEditor || !o) return;
    const ta = textEditor;
    const r = canvas.getBoundingClientRect();
    const s = state.viewScale;

    // Полулидинг: в CSS строка центрируется в line-height, а на холсте текст
    // прижат к верхней кромке. Компенсируем сдвигом — иначе при фиксации прыжок.
    const fm = fontMetrics(o.fontSize);
    const halfLeading = (o.fontSize * 1.2 - (fm.ascent + fm.descent)) / 2;

    ta.style.fontSize = (o.fontSize * s) + 'px';
    ta.style.lineHeight = (o.fontSize * s * 1.2) + 'px';
    ta.style.color = 'transparent';
    ta.style.left = (r.left + o.x * s) + 'px';
    ta.style.top = (r.top + (o.y - halfLeading) * s) + 'px';

    // Размер по содержимому (перенос строк отключён) — рамка облегает текст.
    ta.style.width = '1px';
    ta.style.height = '1px';
    ta.style.width = Math.max(ta.scrollWidth + 2, 16) + 'px';
    ta.style.height = ta.scrollHeight + 'px';
  }

  function endTextEditing(commit) {
    if (!textEditor) return;
    const ta = textEditor;
    const id = textEditId;
    const orig = textEditOrig;
    textEditor = null;
    textEditId = null;
    textEditOrig = '';
    textSelStart = 0;
    textSelEnd = 0;
    ta.remove();

    const obj = getObject(id);
    if (!obj) return;

    let changed = false;

    if (commit) {
      const val = ta.value
        .replace(/\r/g, '')
        .split('\n')
        .map((line) => line.replace(/[ \t]+$/, ''))
        .join('\n')
        .trim();
      if (!val) {
        // пустой текст — удаляем объект
        state.objects = state.objects.filter((o) => o.id !== id);
        if (state.selectedId === id) state.selectedId = null;
        changed = orig !== '';
      } else {
        obj.text = val;
        changed = val !== orig;
      }
    } else {
      obj.text = orig;
      if (!orig) {
        // новый пустой объект — отменяем создание
        state.objects = state.objects.filter((o) => o.id !== id);
        if (state.selectedId === id) state.selectedId = null;
      }
    }

    if (changed) pushHistory();
    render();
  }

  /* ---------- Создание объектов ---------- */
  function createTextAt(p) {
    const o = {
      id: state.nextId++,
      type: 'text',
      x: p.x, y: p.y,
      text: '',
      fontSize: preset().fontSize,
      color: COLORS.text
    };
    state.objects.push(o);
    // Инструмент Text остаётся активным — можно добавить следующий блок.
    updateToolbarUI();
    updateCursor();
    render();
    startTextEditing(o);
  }

  function finalizeCreate(d) {
    const x1 = d.startX, y1 = d.startY, x2 = d.curX, y2 = d.curY;
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);

    if (d.type === 'crop') {
      if (w >= 5 && h >= 5) applyCrop(Math.min(x1, x2), Math.min(y1, y2), w, h);
      return;
    }

    let created = null;

    if (d.type === 'arrow') {
      if (Math.hypot(x2 - x1, y2 - y1) < 5) return;
      created = {
        id: state.nextId++, type: 'arrow', x1: x1, y1: y1, x2: x2, y2: y2,
        width: preset().arrowWidth, head: preset().arrowHead, color: COLORS.arrow
      };
    } else if (d.type === 'rect') {
      if (w < 3 || h < 3) return;
      created = {
        id: state.nextId++, type: 'rect',
        x: Math.min(x1, x2), y: Math.min(y1, y2), w: w, h: h,
        width: preset().rectWidth, color: COLORS.rect
      };
    } else if (d.type === 'blur') {
      if (w < 3 || h < 3) return;
      created = {
        id: state.nextId++, type: 'blur',
        x: Math.min(x1, x2), y: Math.min(y1, y2), w: w, h: h,
        strength: preset().blur
      };
    }

    if (created) {
      state.objects.push(created);
      // Инструмент остаётся активным — можно рисовать следующий объект.
      updateToolbarUI();
      updateCursor();
      pushHistory();
    }
  }

  /* ---------- Crop ---------- */
  function applyCrop(x, y, w, h) {
    x = Math.max(0, Math.round(x));
    y = Math.max(0, Math.round(y));
    w = Math.min(Math.round(w), state.baseWidth - x);
    h = Math.min(Math.round(h), state.baseHeight - y);
    if (w <= 0 || h <= 0) return;

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(state.baseImage, x, y, w, h, 0, 0, w, h);

    const img = new Image();
    img.onload = () => {
      // Сдвигаем объекты в новые координаты.
      state.objects.forEach((o) => shiftObject(o, -x, -y));
      state.baseImage = img;
      state.baseWidth = w;
      state.baseHeight = h;
      state.selectedId = null;
      // Инструмент Crop остаётся активным — можно обрезать ещё раз.
      updateToolbarUI();
      updateCursor();
      fitCanvas();
      render();
      pushHistory();
    };
    img.src = c.toDataURL('image/png');
  }

  function shiftObject(o, dx, dy) {
    if (o.type === 'arrow') {
      o.x1 += dx; o.y1 += dy;
      o.x2 += dx; o.y2 += dy;
    } else {
      o.x += dx;
      o.y += dy;
    }
  }

  /* ============================================================
     Пресеты размера
     ============================================================ */
  function setSizePreset(size) {
    state.sizePreset = size;
    applyPresetToAll();
    updateToolbarUI();
    render();
    if (state.objects.length) pushHistory();
  }

  // Пресет применяется ко всем дополнительным объектам.
  function applyPresetToAll() {
    const p = preset();
    for (const o of state.objects) {
      if (o.type === 'arrow') {
        o.width = p.arrowWidth;
        o.head = p.arrowHead;
      } else if (o.type === 'rect') {
        o.width = p.rectWidth;
      } else if (o.type === 'text') {
        o.fontSize = p.fontSize;
      } else if (o.type === 'blur') {
        o.strength = p.blur;
      }
    }
  }

  /* ============================================================
     Экспорт
     ============================================================ */
  function withCleanCanvas(fn) {
    endTextEditing(true);
    const prevSel = state.selectedId;
    const prevDrag = state.drag;
    state.selectedId = null;
    state.drag = null;
    render();
    const result = fn();
    state.selectedId = prevSel;
    state.drag = prevDrag;
    render();
    return result;
  }

  async function copyToClipboard() {
    try {
      const blob = await withCleanCanvas(
        () => new Promise((res) => canvas.toBlob(res, 'image/png'))
      );
      if (!blob) throw new Error('no blob');
      if (!window.ClipboardItem) throw new Error('ClipboardItem unsupported');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      flashButton('copy-btn', 'Copied!');
    } catch (err) {
      console.error(err);
      alert('Не удалось скопировать в буфер обмена.\nПопробуйте использовать Save.');
    }
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  // Имя файла: YYYY-MM-DD_HH-II-SS
  function fileNameStamp() {
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      '_' + pad2(d.getHours()) + '-' + pad2(d.getMinutes()) + '-' + pad2(d.getSeconds());
  }

  function savePNG() {
    const url = withCleanCanvas(() => canvas.toDataURL('image/png'));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileNameStamp() + '.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    flashButton('save-btn', 'Saved!');
  }

  function resetProject() {
    endTextEditing(false);

    // 1) Есть доп. объекты — очищаем только их.
    if (state.objects.length) {
      state.objects = [];
      state.selectedId = null;
      state.tool = null;
      state.drag = null;
      updateToolbarUI();
      updateCursor();
      render();
      pushHistory();
      return;
    }

    // 2) Объектов нет — сбрасываем картинку и возвращаемся на Экран-1.
    state.baseImage = null;
    state.baseWidth = 0;
    state.baseHeight = 0;
    state.selectedId = null;
    state.tool = null;
    state.drag = null;
    history = [];
    historyIndex = -1;
    canvas.width = 0;
    canvas.height = 0;
    updateToolbarUI();
    updateCursor();
    showDrop();
  }

  function flashButton(id, text) {
    const btn = document.getElementById(id);
    if (!btn) return;
    const orig = btn.textContent;
    btn.textContent = text;
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = orig;
      btn.disabled = false;
    }, 1200);
  }

  /* ============================================================
     События интерфейса
     ============================================================ */
  // Экран-1: клики
  $$('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      if (action === 'upload') {
        fileInput.click();
      } else if (action === 'paste') {
        pasteFromClipboard();
      }
    });
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) loadFromFile(fileInput.files[0]);
    fileInput.value = '';
  });

  async function pasteFromClipboard() {
    try {
      if (navigator.clipboard && navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          const type = it.types.find((t) => t.startsWith('image/'));
          if (type) {
            const blob = await it.getType(type);
            loadFromFile(new File([blob], 'clipboard.png', { type: type }));
            return;
          }
        }
      }
    } catch (err) {
      console.warn('clipboard.read недоступен:', err);
    }
    alert('Вставьте изображение сочетанием Ctrl+V (Cmd+V).');
  }

  // Глобальная вставка из буфера
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          loadFromFile(file);
          e.preventDefault();
          return;
        }
      }
    }
  });

  // Drag & Drop
  ['dragenter', 'dragover'].forEach((ev) => {
    document.addEventListener(ev, (e) => {
      e.preventDefault();
      screenDrop.classList.add('dragover');
    });
  });
  ['dragleave', 'dragend'].forEach((ev) => {
    document.addEventListener(ev, (e) => {
      if (e.relatedTarget === null || ev === 'dragend') {
        screenDrop.classList.remove('dragover');
      }
    });
  });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    screenDrop.classList.remove('dragover');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) loadFromFile(file);
  });

  // Тулбар: пресеты размера
  $$('.size-btn').forEach((btn) => {
    btn.addEventListener('click', () => setSizePreset(Number(btn.dataset.size)));
  });

  // Тулбар: инструменты
  $$('.tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  // Тулбар: экспорт
  $('#copy-btn').addEventListener('click', copyToClipboard);
  $('#save-btn').addEventListener('click', savePNG);
  $('#reset-btn').addEventListener('click', resetProject);

  // Тулбар: перетаскивание за collapse-btn (клик без смещения — свернуть/развернуть)
  const DRAG_THRESHOLD = 4; // px — меньше этого считаем кликом
  let toolbarDrag = null;

  function moveToolbar(left, top) {
    const r = toolbar.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - r.width);
    const maxTop = Math.max(0, window.innerHeight - r.height);
    left = Math.max(0, Math.min(left, maxLeft));
    top = Math.max(0, Math.min(top, maxTop));
    toolbar.style.left = left + 'px';
    toolbar.style.top = top + 'px';
  }

  collapseBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const r = toolbar.getBoundingClientRect();
    toolbarDrag = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startLeft: r.left,
      startTop: r.top,
      moved: false
    };
    collapseBtn.setPointerCapture(e.pointerId);
  });

  collapseBtn.addEventListener('pointermove', (e) => {
    const d = toolbarDrag;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startClientX;
    const dy = e.clientY - d.startClientY;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    d.moved = true;
    moveToolbar(d.startLeft + dx, d.startTop + dy);
  });

  collapseBtn.addEventListener('pointerup', (e) => {
    const d = toolbarDrag;
    if (!d || d.pointerId !== e.pointerId) return;
    toolbarDrag = null;
    if (collapseBtn.hasPointerCapture(e.pointerId)) {
      collapseBtn.releasePointerCapture(e.pointerId);
    }
    // Без смещения — обычный клик: свернуть/развернуть меню.
    if (!d.moved) toolbar.classList.toggle('collapsed');
  });

  collapseBtn.addEventListener('pointercancel', () => {
    toolbarDrag = null;
  });

  // Холст
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('dblclick', onDoubleClick);

  function onDoubleClick(e) {
    if (!state.baseImage) return;
    const p = getPos(e);
    const hit = hitTest(p);
    if (hit && hit.type === 'text') {
      state.selectedId = hit.id;
      state.tool = null;
      updateToolbarUI();
      updateCursor();
      render();
      startTextEditing(hit);
    }
  }

  // Клавиатура
  window.addEventListener('keydown', (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const mod = e.ctrlKey || e.metaKey;

    // Undo / Redo
    if (mod && (e.key === 'z' || e.key === 'Z' || e.key === 'я' || e.key === 'Я')) {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (mod && (e.key === 'y' || e.key === 'Y' || e.key === 'н' || e.key === 'Н')) {
      e.preventDefault();
      redo();
      return;
    }

    if (e.key === 'Escape') {
      state.tool = null;
      state.selectedId = null;
      updateToolbarUI();
      updateCursor();
      render();
    }

    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedId) {
      state.objects = state.objects.filter((o) => o.id !== state.selectedId);
      state.selectedId = null;
      render();
      pushHistory();
      e.preventDefault();
    }
  });

  // Ресайз окна
  window.addEventListener('resize', () => {
    fitCanvas();
    render();
    const obj = textEditId !== null ? getObject(textEditId) : null;
    if (obj) positionTextEditor(obj);
  });

  /* ---------- Старт ---------- */
  showDrop();
})();
