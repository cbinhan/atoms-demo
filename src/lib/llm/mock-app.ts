/**
 * The fixed app the mock LLM "writes" (SPEC §11): a small ledger that follows
 * the runtime contract (SPEC §8.1) the way a generated app should.
 */

const INDEX_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>记账本</title>
  <script src="/vendor/tailwind.js"></script>
  <script src="/vendor/lucide.js"></script>
  <link rel="stylesheet" href="styles.css">
</head>
<body class="min-h-screen bg-slate-50 text-slate-900">
  <main class="mx-auto max-w-xl px-4 py-6">
    <header class="mb-5 flex items-center justify-between">
      <h1 class="flex items-center gap-2 text-2xl font-semibold">
        <i data-lucide="wallet" class="size-6 text-emerald-600"></i>
        记账本
      </h1>
      <span id="month-label" class="text-sm text-slate-500"></span>
    </header>

    <section class="mb-5 grid grid-cols-3 gap-2" aria-label="本月概览">
      <div class="rounded-xl border border-slate-200 bg-white p-3">
        <p class="text-xs text-slate-500">本月收入</p>
        <p id="sum-income" class="money mt-1 font-semibold text-emerald-600">¥0.00</p>
      </div>
      <div class="rounded-xl border border-slate-200 bg-white p-3">
        <p class="text-xs text-slate-500">本月支出</p>
        <p id="sum-expense" class="money mt-1 font-semibold text-rose-600">¥0.00</p>
      </div>
      <div class="rounded-xl border border-slate-200 bg-white p-3">
        <p class="text-xs text-slate-500">本月结余</p>
        <p id="sum-balance" class="money mt-1 font-semibold">¥0.00</p>
      </div>
    </section>

    <form id="record-form" class="mb-5 rounded-xl border border-slate-200 bg-white p-4" novalidate>
      <div class="mb-3 grid grid-cols-2 gap-2">
        <button type="button" data-type="expense" class="type-tab rounded-lg border px-3 py-1.5 text-sm">支出</button>
        <button type="button" data-type="income" class="type-tab rounded-lg border px-3 py-1.5 text-sm">收入</button>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <input id="amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="金额" aria-label="金额" class="field">
        <select id="category" aria-label="分类" class="field"></select>
        <input id="date" type="date" aria-label="日期" class="field">
        <input id="note" type="text" maxlength="40" placeholder="备注（可选）" aria-label="备注" class="field">
      </div>
      <p id="form-error" class="mt-2 hidden text-xs text-rose-600"></p>
      <button id="submit" type="submit" class="mt-3 flex w-full items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500">
        <i data-lucide="plus" class="size-4"></i>
        记一笔
      </button>
    </form>

    <section class="mb-5 rounded-xl border border-slate-200 bg-white p-4">
      <h2 class="mb-3 text-sm font-medium text-slate-700">本月支出分类</h2>
      <ul id="category-list" class="space-y-2"></ul>
      <p id="category-empty" class="hidden text-sm text-slate-400">本月还没有支出。</p>
    </section>

    <section>
      <h2 class="mb-2 flex items-center justify-between text-sm font-medium text-slate-700">
        全部账目
        <span id="record-count" class="font-normal text-slate-400"></span>
      </h2>
      <ul id="record-list" class="space-y-2"></ul>
      <p id="record-empty" class="hidden rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">还没有账目，记下第一笔吧。</p>
    </section>
  </main>
  <script src="js/store.js"></script>
  <script src="js/app.js"></script>
</body>
</html>
`;

const STYLES_CSS = `.field {
  min-width: 0;
  border: 1px solid #cbd5e1;
  border-radius: 0.5rem;
  background: #fff;
  padding: 0.5rem 0.75rem;
  font-size: 0.875rem;
  outline: none;
}

.field:focus {
  border-color: #10b981;
  box-shadow: 0 0 0 2px #a7f3d0;
}

.type-tab {
  border-color: #e2e8f0;
  color: #475569;
}

.type-tab.is-active {
  border-color: #10b981;
  background: #ecfdf5;
  color: #047857;
  font-weight: 500;
}

.money {
  font-size: 1rem;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.bar-track {
  height: 0.375rem;
  border-radius: 9999px;
  background: #f1f5f9;
}

.bar-fill {
  height: 100%;
  border-radius: 9999px;
  background: #fb7185;
}
`;

const STORE_JS = `window.App = window.App || {};

(function (App) {
  var STORAGE_KEY = "ledger:records";

  App.CATEGORIES = {
    expense: ["餐饮", "交通", "购物", "居住", "娱乐", "其他"],
    income: ["工资", "奖金", "理财", "其他"]
  };

  // A date in this month, at most \`daysAgo\` days back, as YYYY-MM-DD.
  function dayOfThisMonth(daysAgo) {
    var date = new Date();
    date.setDate(Math.max(1, date.getDate() - daysAgo));
    var month = String(date.getMonth() + 1).padStart(2, "0");
    var day = String(date.getDate()).padStart(2, "0");
    return date.getFullYear() + "-" + month + "-" + day;
  }

  function sampleRecords() {
    return [
      { id: 4, type: "expense", amount: 8, category: "交通", note: "地铁", date: dayOfThisMonth(0) },
      { id: 3, type: "expense", amount: 199, category: "购物", note: "运动鞋", date: dayOfThisMonth(1) },
      { id: 2, type: "expense", amount: 36.5, category: "餐饮", note: "午饭", date: dayOfThisMonth(1) },
      { id: 1, type: "income", amount: 12000, category: "工资", note: "本月工资", date: dayOfThisMonth(3) }
    ];
  }

  function isValid(record) {
    return Boolean(record) &&
      typeof record.id === "number" &&
      (record.type === "income" || record.type === "expense") &&
      typeof record.amount === "number" && isFinite(record.amount) && record.amount > 0 &&
      typeof record.category === "string" &&
      typeof record.date === "string";
  }

  function save(records) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  }

  // First visit: start with sample data. Unreadable data: fall back to it.
  function load() {
    var raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      try {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter(isValid);
      } catch (error) {
        console.warn("账目数据无法读取，已恢复为示例数据", error);
      }
    }
    var samples = sampleRecords();
    save(samples);
    return samples;
  }

  App.store = {
    today: function () { return dayOfThisMonth(0); },
    load: load,
    add: function (records, input) {
      var record = {
        id: Date.now(),
        type: input.type,
        amount: input.amount,
        category: input.category,
        note: input.note,
        date: input.date
      };
      var next = [record].concat(records);
      save(next);
      return next;
    },
    remove: function (records, id) {
      var next = records.filter(function (record) { return record.id !== id; });
      save(next);
      return next;
    }
  };
})(window.App);
`;

const APP_JS = `(function (App) {
  var store = App.store;
  var records = store.load();
  var currentType = "expense";

  var el = {
    monthLabel: document.getElementById("month-label"),
    sumIncome: document.getElementById("sum-income"),
    sumExpense: document.getElementById("sum-expense"),
    sumBalance: document.getElementById("sum-balance"),
    form: document.getElementById("record-form"),
    amount: document.getElementById("amount"),
    category: document.getElementById("category"),
    date: document.getElementById("date"),
    note: document.getElementById("note"),
    formError: document.getElementById("form-error"),
    categoryList: document.getElementById("category-list"),
    categoryEmpty: document.getElementById("category-empty"),
    recordList: document.getElementById("record-list"),
    recordEmpty: document.getElementById("record-empty"),
    recordCount: document.getElementById("record-count")
  };

  var thisMonth = store.today().slice(0, 7);

  function formatMoney(value) {
    var sign = value < 0 ? "-" : "";
    var fixed = Math.abs(value).toFixed(2);
    return sign + "¥" + fixed.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function recordsOfThisMonth() {
    return records.filter(function (record) { return record.date.slice(0, 7) === thisMonth; });
  }

  function renderTypeTabs() {
    var tabs = el.form.querySelectorAll(".type-tab");
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i].getAttribute("data-type") === currentType;
      tabs[i].classList.toggle("is-active", active);
      tabs[i].setAttribute("aria-pressed", active ? "true" : "false");
    }
    el.category.innerHTML = App.CATEGORIES[currentType].map(function (name) {
      return "<option>" + escapeHtml(name) + "</option>";
    }).join("");
  }

  function renderSummary() {
    var income = 0;
    var expense = 0;
    recordsOfThisMonth().forEach(function (record) {
      if (record.type === "income") income += record.amount;
      else expense += record.amount;
    });
    el.monthLabel.textContent = thisMonth.replace("-", " 年 ") + " 月";
    el.sumIncome.textContent = formatMoney(income);
    el.sumExpense.textContent = formatMoney(expense);
    el.sumBalance.textContent = formatMoney(income - expense);
    el.sumBalance.className = "money mt-1 font-semibold " +
      (income - expense < 0 ? "text-rose-600" : "text-slate-900");
  }

  function renderCategoryList() {
    var totals = {};
    var max = 0;
    recordsOfThisMonth().forEach(function (record) {
      if (record.type !== "expense") return;
      totals[record.category] = (totals[record.category] || 0) + record.amount;
      max = Math.max(max, totals[record.category]);
    });
    var names = Object.keys(totals).sort(function (a, b) { return totals[b] - totals[a]; });

    el.categoryEmpty.classList.toggle("hidden", names.length > 0);
    el.categoryList.innerHTML = names.map(function (name) {
      var width = Math.max(4, Math.round((totals[name] / max) * 100));
      return '<li>' +
        '<div class="mb-1 flex justify-between text-sm">' +
        '<span>' + escapeHtml(name) + '</span>' +
        '<span class="money text-slate-600">' + formatMoney(totals[name]) + '</span>' +
        '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + width + '%"></div></div>' +
        '</li>';
    }).join("");
  }

  function renderRecords() {
    el.recordEmpty.classList.toggle("hidden", records.length > 0);
    el.recordCount.textContent = records.length > 0 ? "共 " + records.length + " 笔" : "";
    el.recordList.innerHTML = records.map(function (record) {
      var isIncome = record.type === "income";
      return '<li class="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2">' +
        '<i data-lucide="' + (isIncome ? "arrow-down-left" : "arrow-up-right") + '" class="size-4 shrink-0 ' +
        (isIncome ? "text-emerald-600" : "text-rose-500") + '"></i>' +
        '<div class="min-w-0 flex-1">' +
        '<p class="truncate text-sm">' + escapeHtml(record.category) +
        (record.note ? ' · ' + escapeHtml(record.note) : '') + '</p>' +
        '<p class="text-xs text-slate-400">' + escapeHtml(record.date) + '</p>' +
        '</div>' +
        '<span class="money text-sm ' + (isIncome ? "text-emerald-600" : "text-slate-900") + '">' +
        (isIncome ? "+" : "-") + formatMoney(record.amount) + '</span>' +
        '<button type="button" data-remove="' + record.id + '" aria-label="删除这笔账目" ' +
        'class="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600">' +
        '<i data-lucide="trash-2" class="size-4"></i></button>' +
        '</li>';
    }).join("");
  }

  function render() {
    renderSummary();
    renderCategoryList();
    renderRecords();
    lucide.createIcons();
  }

  function showError(message) {
    el.formError.textContent = message;
    el.formError.classList.toggle("hidden", !message);
  }

  el.form.addEventListener("click", function (event) {
    var tab = event.target.closest(".type-tab");
    if (!tab) return;
    currentType = tab.getAttribute("data-type");
    renderTypeTabs();
  });

  el.form.addEventListener("submit", function (event) {
    event.preventDefault();
    var amount = Math.round(parseFloat(el.amount.value) * 100) / 100;
    if (!isFinite(amount) || amount <= 0) {
      showError("请输入大于 0 的金额。");
      el.amount.focus();
      return;
    }
    if (!el.date.value) {
      showError("请选择日期。");
      return;
    }
    showError("");
    records = store.add(records, {
      type: currentType,
      amount: amount,
      category: el.category.value,
      note: el.note.value.trim(),
      date: el.date.value
    });
    el.amount.value = "";
    el.note.value = "";
    render();
  });

  el.recordList.addEventListener("click", function (event) {
    var button = event.target.closest("[data-remove]");
    if (!button) return;
    records = store.remove(records, Number(button.getAttribute("data-remove")));
    render();
  });

  el.date.value = store.today();
  renderTypeTabs();
  render();
})(window.App);
`;

function replaceOnce(source: string, search: string, replacement: string): string {
  if (source.split(search).length !== 2) {
    throw new Error(`mock app: expected exactly one "${search}"`);
  }
  return source.replace(search, replacement);
}

export const MOCK_APP_FILES: Readonly<Record<string, string>> = {
  "index.html": INDEX_HTML,
  "styles.css": STYLES_CSS,
  "js/store.js": STORE_JS,
  "js/app.js": APP_JS,
};

/** `js/app.js` with a syntax error, for `[mock:syntax-error]`. */
export const MOCK_APP_JS_SYNTAX_ERROR = replaceOnce(
  APP_JS,
  "function renderSummary() {",
  "function renderSummary( {",
);

/** `js/app.js` that throws while starting up, for `[mock:runtime-error]`. */
export const MOCK_APP_JS_RUNTIME_ERROR = replaceOnce(
  APP_JS,
  "  var store = App.store;\n",
  '  var store = App.store;\n  App.analytics.track("open");\n',
);

export const MOCK_APP_INTRO = "我来实现这个记账本：先写页面结构和样式，再写数据存储和交互逻辑。";
export const MOCK_APP_SUMMARY =
  "完成了记账本的第一个版本：可以记录收入和支出、删除账目，查看本月概览和支出分类汇总，数据保存在本地。";
export const MOCK_REPAIR_SUMMARY = "修复了 js/app.js 里的问题，其他文件没有改动。";
