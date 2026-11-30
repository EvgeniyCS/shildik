/* NP.ui.guide — встроенная инструкция пользователя (кнопка «Инструкция», F1).
   Разделы листаются в модальном окне; текст специально написан «по шагам», без воды. */
(function (global) {
  'use strict';

  var NP = global.NP = global.NP || {};
  NP.ui = NP.ui || {};

  var SECTIONS = [
    {
      id: 'start',
      title: 'Быстрый старт',
      html: '' +
        '<ol class="guide-steps">' +
        '<li><b>Плита.</b> Левая панель → задайте <b>ширину</b>, <b>высоту</b> и <b>скругление углов</b> ' +
        '(или нажмите типовой размер: 77×28, 100×43, 120×50, 160×70, 210×148).</li>' +
        '<li><b>Текст.</b> Вкладка «Объекты» → <b>Текст</b>, впишите строки в поле «Текст» справа. ' +
        'Там же — гарнитура, <b>высота прописных в мм</b>, межстрочный, выравнивание.</li>' +
        '<li><b>Разметка и логотип.</b> Добавьте рамку, линии, отверстия; логотип — кнопкой «Логотип» ' +
        '(SVG, DXF или PNG/JPG) либо перетащите файл прямо на сцену.</li>' +
        '<li><b>Проверка.</b> Колесо мыши — масштаб, <span class="kbd">Ctrl+1</span> — вписать плиту в окно. ' +
        'Красная заливка на сцене показывает, что будет гравироваться.</li>' +
        '<li><b>Экспорт.</b> Кнопка <b>«Экспорт DXF»</b> — файл для лазера. <b>SVG</b> — вектор для CorelDRAW, ' +
        '<b>PNG</b> — картинка для согласования.</li>' +
        '</ol>' +
        '<p class="guide-note">Проект сам не сохраняется: <span class="kbd">Ctrl+S</span> — сохранить в файл ' +
        '<code>.json</code>, <span class="kbd">Ctrl+O</span> — открыть.</p>'
    },
    {
      id: 'plate',
      title: 'Плита',
      html: '' +
        '<div class="table-wrap"><table class="table"><tbody>' +
        '<tr><td><b>Ширина / Высота</b></td><td>размер плиты в мм. Контур плиты всегда уходит в слой <b>рез</b> ' +
        '(синий) и вырезается лазером.</td></tr>' +
        '<tr><td><b>Скругление углов</b></td><td>радиус, мм. В DXF записываются настоящие дуги (не ломаные), ' +
        'поэтому на резке углы получаются ровными.</td></tr>' +
        '<tr><td><b>Типовые размеры</b></td><td>быстрый выбор готовых размеров.</td></tr>' +
        '<tr><td><b>Подогнать под содержимое</b></td><td>уменьшает/увеличивает плиту под крайние объекты ' +
        'с отступом 3 мм и сдвигает всё содержимое внутрь.</td></tr>' +
        '<tr><td><b>Слои лазера</b></td><td>легенда: <span class="dot dot-cut"></span> синий — рез, ' +
        '<span class="dot dot-engrave"></span> красный — гравировка.</td></tr>' +
        '</tbody></table></div>' +
        '<p class="guide-note">Координаты в программе — от левого верхнего угла плиты, в DXF — от левого нижнего ' +
        '(так принято в CAD). Размеры всегда в миллиметрах.</p>'
    },
    {
      id: 'objects',
      title: 'Объекты',
      html: '' +
        '<h4>Текст</h4>' +
        '<ul class="guide-list">' +
        '<li>В поле «Текст» <span class="kbd">Enter</span> — перенос строки. Плейсхолдеры вида ' +
        '<code>{{Зав.№}}</code> работают в пакетном режиме.</li>' +
        '<li><b>Высота прописных</b> — как «высота шрифта» в КОМПАС: высота заглавной буквы в мм, а не кегль.</li>' +
        '<li><b>Ширина поля</b> + <b>Подгонка</b>: «Уменьшить размер» сожмёт текст до ширины поля, ' +
        '«Изменить разрядку» подгонит межбуквенные интервалы. Пусто — блок по ширине текста.</li>' +
        '<li>Свой шрифт (<code>.ttf</code>) — в списке гарнитуры пункт «Загрузить шрифт…». ' +
        'Он действует в этой вкладке браузера.</li>' +
        '</ul>' +
        '<h4>Линия</h4>' +
        '<ul class="guide-list">' +
        '<li>Кнопки <b>«Горизонтальная»</b> / <b>«Вертикальная»</b> ставят линию строго по осям, сохраняя длину и центр.</li>' +
        '<li><b>Длина</b> и <b>Угол</b> задаются полями; <b>толщину</b> можно потянуть мышью за квадратный маркер ' +
        'на конце линии (Shift — шаг 45°).</li>' +
        '<li><b>Толщина линии</b>: 0 — тонкая линия; больше 0 — полоса заданной ширины (в DXF замкнутый контур).</li>' +
        '<li>Перетаскивание за середину (кружок) двигает линию целиком.</li>' +
        '</ul>' +
        '<h4>Рамка</h4>' +
        '<ul class="guide-list">' +
        '<li>Положение, размеры, скругление, поворот.</li>' +
        '<li><b>Толщина линии рамки</b>: 0 — тонкий контур; больше 0 — кольцо (в DXF внешний и внутренний контуры).</li>' +
        '<li><b>Способ гравировки</b>: «Только линия» — гравируется контур; «Заливка» — вся внутренность сплошняком ' +
        '(тёмное поле под текст).</li>' +
        '</ul>' +
        '<h4>Отверстие</h4>' +
        '<ul class="guide-list">' +
        '<li><b>Диаметр</b> и положение центра.</li>' +
        '<li><b>Толщина контура</b>: 0 — окружность; больше 0 — кольцо.</li>' +
        '<li><b>Способ гравировки</b>: «Только контур» / «Внутренность» (сплошной диск).</li>' +
        '<li>Отверстие <b>под крепёж</b>: слой <b>Рез</b>, толщина 0, «Только контур».</li>' +
        '</ul>' +
        '<h4>Логотип и товарный знак</h4>' +
        '<ul class="guide-list">' +
        '<li><b>SVG</b> — лучше всего (вектор); <b>DXF</b> — из КОМПАС; <b>PNG/JPG</b> — трассировка по контрасту ' +
        '(чёрное на белом, без полутонов).</li>' +
        '<li>Файл можно просто перетащить на сцену. Размер и положение — в свойствах, пропорции сохраняются галочкой.</li>' +
        '</ul>' +
        '<p class="guide-note">Любой объект можно скрыть (глаз в списке), заблокировать, продублировать ' +
        '(<span class="kbd">Ctrl+D</span>), удалить (<span class="kbd">Del</span>) и переставить по порядку ' +
        'кнопками «Наверх»/«Вниз».</p>'
    },
    {
      id: 'layers',
      title: 'Рез и гравировка',
      html: '' +
        '<div class="table-wrap"><table class="table"><thead><tr><th>Слой</th><th>Цвет</th><th>Что делает лазер</th></tr></thead><tbody>' +
        '<tr><td><b>CUT</b></td><td><span class="dot dot-cut"></span> синий (цвет 5)</td><td>сквозной рез по контуру</td></tr>' +
        '<tr><td><b>ENGRAVE</b></td><td><span class="dot dot-engrave"></span> красный (цвет 1)</td><td>гравировка поверхности</td></tr>' +
        '</tbody></table></div>' +
        '<ul class="guide-list">' +
        '<li>Слой переключается у каждого объекта в свойствах: «Рез» / «Гравировка».</li>' +
        '<li>Обычно: текст, логотипы, линии и рамки — <b>гравировка</b>; контур плиты, отверстия, вырезы — <b>рез</b>.</li>' +
        '<li><b>Заполнение гравировки</b> (свойства документа или диалог экспорта):<br>' +
        '  • «Контуры» — в DXF идут замкнутые контуры, заливает программа лазера (Fill/Scan в LightBurn/RDWorks);<br>' +
        '  • «Штриховка» — в файл пишутся линии штриховки шагом 0,12 мм: буквы, залитые рамки и толстые линии ' +
        'получаются сплошными в любой программе.</li>' +
        '<li>На сцене красная заливка показывает зоны гравировки — это предпросмотр, в DXF уходят только линии.</li>' +
        '</ul>'
    },
    {
      id: 'export',
      title: 'Экспорт',
      html: '' +
        '<h4>DXF (для лазера)</h4>' +
        '<ul class="guide-list">' +
        '<li>Кнопка <b>«Экспорт DXF»</b> (<span class="kbd">Ctrl+E</span>). В диалоге: имя файла, ' +
        '<b>версия</b> (R2000 — для AutoCAD/CorelDRAW/LightBurn, R12 — для старых CAM), какие слои выгружать, ' +
        'режим заполнения гравировки.</li>' +
        '<li>Единицы — <b>миллиметры</b>, начало координат — левый нижний угол плиты.</li>' +
        '<li>Текст выгружается <b>контурами</b> (не TEXT-сущностями) — одинаково открывается везде ' +
        'и не зависит от шрифтов на компьютере лазерного оператора.</li>' +
        '<li>В лазерной программе: ширина линии 0, разбивка по цвету (синий — рез, красный — гравировка), ' +
        'для сплошных букв включите заливку слоя или используйте режим «Штриховка».</li>' +
        '</ul>' +
        '<h4>SVG и PNG</h4>' +
        '<ul class="guide-list">' +
        '<li><b>SVG</b> — вектор, удобно открывать в CorelDRAW/Illustrator и править.</li>' +
        '<li><b>PNG</b> — картинка ~300 dpi для согласования внешнего вида.</li>' +
        '</ul>' +
        '<h4>Проект</h4>' +
        '<ul class="guide-list">' +
        '<li><span class="kbd">Ctrl+S</span> — сохранить проект <code>.json</code>; ' +
        '<span class="kbd">Ctrl+O</span> — открыть. Файл проекта можно перетащить на сцену.</li>' +
        '<li>Всё считается в браузере: интернет не нужен, данные никуда не отправляются.</li>' +
        '</ul>'
    },
    {
      id: 'batch',
      title: 'Шаблоны и пакет',
      html: '' +
        '<h4>Шаблоны</h4>' +
        '<ul class="guide-list">' +
        '<li>Вкладка <b>«Шаблоны»</b> — 5 готовых заготовок (ИБП, вычислительный модуль, паспортный шильдик, ' +
        'бирка с отверстиями, малый 77×28). Щелчок заменяет текущий проект.</li>' +
        '<li><b>«Сохранить как шаблон»</b> (в правой панели, когда ничего не выделено) добавляет свой шаблон; ' +
        'он хранится в браузере на этом компьютере, у карточки есть ✕ для удаления.</li>' +
        '</ul>' +
        '<h4>Пакетная генерация</h4>' +
        '<ol class="guide-steps">' +
        '<li>В текстах шильдика поставьте подстановки: <code>{{Обозначение}}</code>, <code>{{Зав.№}}</code>, ' +
        '<code>{{Дата}}</code> — имена должны совпадать с заголовками колонок.</li>' +
        '<li>Кнопка <b>«Пакет»</b> → вставьте таблицу (CSV, разделитель «;» или «,») или загрузите файл.</li>' +
        '<li>Задайте шаблон имени файла, например <code>{{Обозначение}} — {{Наименование}}</code>.</li>' +
        '<li><b>«Экспорт ZIP»</b> — архив с отдельным DXF на каждую строку.</li>' +
        '</ol>' +
        '<p class="guide-note">Пример CSV:<br>' +
        '<code>Обозначение;Наименование;Зав.№;Дата</code><br>' +
        '<code>ТБМ0724.0.0;ШПМ РНУ;AZ420015;23.02.2026</code><br>' +
        '<code>ТБМ0725.0.0;ВРУ;AZ420016;23.02.2026</code></p>'
    },
    {
      id: 'hotkeys',
      title: 'Горячие клавиши',
      html: '' +
        '<div class="table-wrap"><table class="table table-keys"><tbody>' +
        '<tr><td><span class="kbd">Ctrl+N</span></td><td>новый проект</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+O</span></td><td>открыть проект (.json)</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+S</span></td><td>сохранить проект</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+Shift+S</span></td><td>сохранить под новым именем</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+E</span></td><td>экспорт DXF</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+Z</span> / <span class="kbd">Ctrl+Y</span></td><td>отменить / вернуть</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+D</span></td><td>дублировать объект</td></tr>' +
        '<tr><td><span class="kbd">Del</span></td><td>удалить объект</td></tr>' +
        '<tr><td><span class="kbd">Стрелки</span></td><td>сдвиг на шаг привязки</td></tr>' +
        '<tr><td><span class="kbd">Shift+стрелки</span></td><td>сдвиг на 5 мм</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+G</span></td><td>сетка</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+H</span></td><td>привязка</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+0</span> / <span class="kbd">Ctrl+1</span></td><td>вписать в окно</td></tr>' +
        '<tr><td><span class="kbd">Ctrl+=</span> / <span class="kbd">Ctrl+-</span></td><td>увеличить / уменьшить</td></tr>' +
        '<tr><td><span class="kbd">Колесо мыши</span></td><td>масштаб (к центру курсора)</td></tr>' +
        '<tr><td><span class="kbd">Alt</span> + перетаскивание</td><td>панорама</td></tr>' +
        '<tr><td><span class="kbd">Пробел</span> + перетаскивание</td><td>панорама</td></tr>' +
        '<tr><td><span class="kbd">Shift</span> при тяге угла</td><td>сохранить пропорции объектов</td></tr>' +
        '<tr><td><span class="kbd">Shift</span> при тяге конца линии</td><td>шаг 45°</td></tr>' +
        '<tr><td><span class="kbd">F1</span></td><td>эта инструкция</td></tr>' +
        '</tbody></table></div>' +
        '<p class="guide-note">Удаление и сдвиг работают только когда не вводится текст (кликните по сцене, ' +
        'если курсор стоит в поле).</p>'
    },
    {
      id: 'problems',
      title: 'Типовые проблемы',
      html: '' +
        '<div class="table-wrap"><table class="table"><tbody>' +
        '<tr><td><b>Открылась пустая страница</b></td><td>Программа открывается из <b>распакованной папки</b> ' +
        'двойным щелчком по <code>index.html</code> в Edge/Chrome. Из ZIP-архива и в старых браузерах не работает.</td></tr>' +
        '<tr><td><b>Лазерная программа видит не всё</b></td><td>Выберите версию <b>R12</b> при экспорте, включите ' +
        'разбивку по цвету линий (CUT — синий, ENGRAVE — красный), ширина линии 0.</td></tr>' +
        '<tr><td><b>Гравирует только контур букв</b></td><td>В лазерной программе включите заливку слоя ' +
        '(Fill/Scan) либо выберите в приложении режим «Штриховка».</td></tr>' +
        '<tr><td><b>Размеры в дюймах</b></td><td>В файле единицы — мм (<code>$INSUNITS=4</code>). Если программа ' +
        'спросит масштаб при импорте, укажите мм/1:1.</td></tr>' +
        '<tr><td><b>Файл не сохраняется</b></td><td>Разрешите скачивание в браузере при запросе. Если диалог ' +
        'выбора места отменён — файл не создаётся, повторите экспорт.</td></tr>' +
        '<tr><td><b>Другой вид шрифта</b></td><td>В онлайн-версии встроены свободные PT Sans / PT Sans Narrow. ' +
        'Загрузите свой <code>.ttf</code> в свойствах текста (например, чертёжный ГОСТ).</td></tr>' +
        '<tr><td><b>Не выбирается объект</b></td><td>Возможно, он скрыт или заблокирован — смотрите список ' +
        'объектов (иконки глаза и замка).</td></tr>' +
        '</tbody></table></div>'
    },
    {
      id: 'limits',
      title: 'Ограничения версии',
      html: '<ul class="guide-list">' +
        '<li>Выделяется <b>один</b> объект за раз (группового выделения и рамки нет).</li>' +
        '<li>Два слоя обработки — рез и гравировка; градаций/нескольких проходов гравировки нет.</li>' +
        '<li>Текст — прямые строки с поворотом блока; текст по дуге не поддерживается.</li>' +
        '<li>Импорт SVG не переносит <code>&lt;text&gt;</code> (переведите текст в кривые до импорта).</li>' +
        '<li>Импорт DXF берёт линии, полилинии, окружности и дуги; сплайны, размеры и текст — нет.</li>' +
        '<li>Пакетный режим выдаёт ZIP с отдельными файлами, а не раскладку нескольких бирок на одном листе ' +
        '(раскладку делает CAM-программа станка).</li>' +
        '<li>Автосохранения нет: перед закрытием вкладки — <span class="kbd">Ctrl+S</span>.</li>' +
        '</ul>'
    }
  ];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function sectionHtml(sec, idx) {
    return '<section class="guide-sec" id="guide-sec-' + esc(sec.id) + '">' +
      '<h3 class="guide-title">' + (idx + 1) + '. ' + esc(sec.title) + '</h3>' +
      sec.html + '</section>';
  }

  function buildHtml() {
    var nav = SECTIONS.map(function (s) {
      return '<button class="guide-nav-btn" data-guide="' + esc(s.id) + '">' + esc(s.title) + '</button>';
    }).join('');
    var body = SECTIONS.map(sectionHtml).join('');
    return '<div class="guide">' +
      '<div class="guide-nav" id="guide-nav">' + nav + '</div>' +
      '<div class="guide-body" id="guide-body">' +
      '<p class="guide-lead">Короткая инструкция по работе с программой. Полная версия — файл ' +
      '<code>README.md</code> в папке программы.</p>' +
      body +
      '<p class="guide-foot">Инструкцию можно открыть в любой момент: кнопка <b>«Инструкция»</b> ' +
      'в верхней панели или клавиша <span class="kbd">F1</span>.</p>' +
      '</div></div>';
  }

  function open(app, sectionId) {
    if (!NP.ui || !NP.ui.modal) return null;
    var m = NP.ui.modal({
      title: 'Инструкция — «Шильдик»',
      wide: true,
      body: buildHtml(),
      buttons: [{ label: 'Понятно', primary: true }]
    });
    var nav = m.body.querySelector('#guide-nav');
    var body = m.body.querySelector('#guide-body');

    function gotoSec(id, smooth) {
      var sec = body.querySelector('#guide-sec-' + id);
      if (!sec) return;
      var top = sec.offsetTop - nav.offsetHeight - 8;
      if (body.scrollTo) body.scrollTo({ top: top, behavior: smooth ? 'smooth' : 'auto' });
      else body.scrollTop = top;
      var btns = nav.querySelectorAll('.guide-nav-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('is-active', btns[i].getAttribute('data-guide') === id);
      }
    }

    nav.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-guide]') : null;
      if (!btn) return;
      gotoSec(btn.getAttribute('data-guide'), true);
    });

    /* текущий раздел при прокрутке */
    body.addEventListener('scroll', function () {
      var btns = nav.querySelectorAll('.guide-nav-btn');
      var best = null, bestTop = -Infinity;
      for (var i = 0; i < btns.length; i++) {
        var sec = body.querySelector('#guide-sec-' + btns[i].getAttribute('data-guide'));
        if (!sec) continue;
        var top = sec.offsetTop - body.scrollTop;
        if (top <= nav.offsetHeight + 40 && top > bestTop) { bestTop = top; best = btns[i]; }
      }
      if (best) {
        for (var j = 0; j < btns.length; j++) btns[j].classList.toggle('is-active', btns[j] === best);
      }
    });

    setTimeout(function () {
      gotoSec(sectionId || (SECTIONS[0] && SECTIONS[0].id), false);
    }, 30);
    return m;
  }

  NP.ui.guide = { open: open, sections: SECTIONS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
