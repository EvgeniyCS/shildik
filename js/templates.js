/* ============================================================================
 * ШИЛЬДИК — встроенные шаблоны документов (контракт §3.6(б)).
 *
 * Формат каждого шаблона:
 *   { id, name, desc, thumbnail: { width, height }, doc: <документ по §1> }
 *
 * Единицы — миллиметры. Плита: (0,0) — левый верхний угол, X вправо, Y вниз.
 * У текста (x,y) — левый ВЕРХНИЙ угол блока, size — высота прописных букв.
 * color: "cut" — синий (рез), "engrave" — красный (гравировка).
 * Плейсхолдеры {{...}} подставляются в пакетном режиме (см. js/batch.js).
 *
 * Подключается обычным <script>, работает по file:// — без модулей и сети.
 * ========================================================================== */
(function (g) {
  'use strict';

  /* Настройки по умолчанию: каждый документ получает собственную копию,
   * чтобы правки в одном проекте не меняли шаблоны и другие документы. */
  function defaultSettings() {
    return {
      gridStep: 1,
      snapStep: 0.5,
      snap: true,
      showGrid: true,
      dxfVersion: 'R2000',
      flattenTol: 0.02,
      engraveFill: 'contour',
      hatchStep: 0.12
    };
  }

  function text(o) {
    return {
      id: o.id,
      type: 'text',
      x: o.x,
      y: o.y,
      text: o.text,
      font: o.font,
      size: o.size,
      lineHeight: o.lineHeight || 1.4,
      letterSpacing: 0,
      align: o.align || 'left',
      width: o.width === undefined ? null : o.width,
      autoFit: 'none',
      rotation: 0,
      color: 'engrave'
    };
  }

  function line(o) {
    return {
      id: o.id,
      type: 'line',
      x1: o.x1,
      y1: o.y1,
      x2: o.x2,
      y2: o.y2,
      color: o.color || 'engrave'
    };
  }

  function circle(o) {
    return {
      id: o.id,
      type: 'circle',
      x: o.x,
      y: o.y,
      r: o.r,
      color: o.color || 'cut'
    };
  }

  g.NP_TEMPLATES = [
    /* ---------------------------------------------------------------- 1 --- */
    {
      id: 'ibp-002',
      name: 'ИБП 002-04-26',
      desc: 'Плита 100×43, 4 строки текста',
      thumbnail: { width: 100, height: 43 },
      doc: {
        app: 'shildik',
        version: 1,
        name: 'ИБП 002-04-26 (ВРУ-1)',
        plate: { width: 100, height: 43, radius: 3 },
        settings: defaultSettings(),
        objects: [
          text({ id: 't1', x: 5.5, y: 8.2, text: 'ИБП 002-04-26', font: 'PT_SANS', size: 4.6, lineHeight: 1.4 }),
          text({ id: 't2', x: 5.5, y: 15.8, text: 'Дата: 01.09.2026', font: 'PT_SANS', size: 4.6, lineHeight: 1.4 }),
          text({ id: 't3', x: 5.5, y: 23.4, text: 'ООО «ТБДД»', font: 'PT_SANS', size: 4.6, lineHeight: 1.4 }),
          text({ id: 't4', x: 5.5, y: 31, text: 'Не подлежит обязательной сертификации', font: 'PT_SANS', size: 3.2, lineHeight: 1.4 })
        ]
      }
    },

    /* ---------------------------------------------------------------- 2 --- */
    {
      id: 'vm-azimuth',
      name: 'Вычислительный модуль',
      desc: 'Плита 160×70, 3 строки по 5 мм',
      thumbnail: { width: 160, height: 70 },
      doc: {
        app: 'shildik',
        version: 1,
        name: 'Вычислительный модуль (ВМ AZ420015)',
        plate: { width: 160, height: 70, radius: 6 },
        settings: defaultSettings(),
        objects: [
          text({
            id: 't1', x: 8, y: 13.5, text: 'Вычислительный модуль (ВМ AZ420015)',
            font: 'PT_SANS', size: 5.5, lineHeight: 1.4
          }),
          text({
            id: 't2', x: 8, y: 24, text: 'КИПТ «Азимут 4 - 01.02.08.04»',
            font: 'PT_SANS', size: 5, lineHeight: 1.4
          }),
          text({
            id: 't3', x: 8, y: 34.5, text: 'Зав. № AZ420015  дата 23.02.2026',
            font: 'PT_SANS', size: 5, lineHeight: 1.4
          })
        ]
      }
    },

    /* ---------------------------------------------------------------- 3 --- */
    {
      id: 'pasport-gost',
      name: 'Паспортный шильдик',
      desc: '80×50, обозначение, наименование, зав. №, дата, масса',
      thumbnail: { width: 80, height: 50 },
      doc: {
        app: 'shildik',
        version: 1,
        name: 'Паспортный шильдик',
        plate: { width: 80, height: 50, radius: 2 },
        settings: defaultSettings(),
        objects: [
          text({ id: 't1', x: 4, y: 6, text: '{{Обозначение}}', font: 'PT_SANS_NB', size: 5, lineHeight: 1.4 }),
          text({ id: 't2', x: 4, y: 13.5, text: '{{Наименование}}', font: 'PT_SANS', size: 3.2, lineHeight: 1.4 }),
          line({ id: 'l1', x1: 4, y1: 18.5, x2: 76, y2: 18.5, color: 'engrave' }),
          text({ id: 't3', x: 4, y: 20.8, text: 'Зав. № {{Зав.№}}', font: 'PT_SANS', size: 2.4, lineHeight: 1.4 }),
          text({ id: 't4', x: 4, y: 25.4, text: 'Дата {{Дата}}', font: 'PT_SANS', size: 2.4, lineHeight: 1.4 }),
          text({ id: 't5', x: 4, y: 30, text: 'Масса {{Масса}} кг', font: 'PT_SANS', size: 2.4, lineHeight: 1.4 }),
          text({ id: 't6', x: 4, y: 34.6, text: 'Материал: {{Материал}}', font: 'PT_SANS', size: 2.4, lineHeight: 1.4 }),
          text({ id: 't7', x: 4, y: 39.2, text: 'Изготовитель: ООО «ТБДД»', font: 'PT_SANS', size: 2.4, lineHeight: 1.4 }),
          text({ id: 't8', x: 4, y: 43.6, text: 'Не подлежит обязательной сертификации', font: 'PT_SANS_N', size: 1.8, lineHeight: 1.4 })
        ]
      }
    },

    /* ---------------------------------------------------------------- 4 --- */
    {
      id: 'birtka-120x50',
      name: 'Бирка 120×50 с отверстиями',
      desc: '120×50, два отверстия Ø3,2 по краям',
      thumbnail: { width: 120, height: 50 },
      doc: {
        app: 'shildik',
        version: 1,
        name: 'Бирка',
        plate: { width: 120, height: 50, radius: 0 },
        settings: defaultSettings(),
        objects: [
          circle({ id: 'c1', x: 7, y: 25, r: 1.6, color: 'cut' }),
          circle({ id: 'c2', x: 113, y: 25, r: 1.6, color: 'cut' }),
          text({
            id: 't1', x: 14, y: 12, text: '{{Обозначение}}',
            font: 'PT_SANS', size: 5.5, lineHeight: 1.4, align: 'center', width: 92
          }),
          text({
            id: 't2', x: 14, y: 23.5, text: '{{Наименование}}',
            font: 'PT_SANS', size: 4, lineHeight: 1.4, align: 'center', width: 92
          }),
          text({
            id: 't3', x: 14, y: 33.5, text: 'Зав. № {{Зав.№}}',
            font: 'PT_SANS', size: 3.5, lineHeight: 1.4, align: 'center', width: 92
          })
        ]
      }
    },

    /* ---------------------------------------------------------------- 5 --- */
    {
      id: 'a5-77-28',
      name: 'Шильдик 77×28',
      desc: 'Малый шильдик для корпусов, 3 строки 1,8–2,5 мм',
      thumbnail: { width: 77, height: 28 },
      doc: {
        app: 'shildik',
        version: 1,
        name: 'Блок питания БП-12',
        plate: { width: 77, height: 28, radius: 2 },
        settings: defaultSettings(),
        objects: [
          text({ id: 't1', x: 4, y: 6, text: 'Блок питания БП-12', font: 'PT_SANS', size: 2.5, lineHeight: 1.4, align: 'center', width: 69 }),
          text({ id: 't2', x: 4, y: 12.4, text: 'Зав. № 000012', font: 'PT_SANS', size: 2.2, lineHeight: 1.4, align: 'center', width: 69 }),
          text({ id: 't3', x: 4, y: 18.5, text: 'ООО «ТБДД»', font: 'PT_SANS_N', size: 2, lineHeight: 1.4, align: 'center', width: 69 })
        ]
      }
    }
  ];
})(typeof globalThis !== 'undefined' ? globalThis : this);
