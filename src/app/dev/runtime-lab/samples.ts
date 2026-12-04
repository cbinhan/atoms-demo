/**
 * Hard-coded sample apps for /dev/runtime-lab. They follow the runtime
 * contract (SPEC §8.1) the way generated apps are expected to.
 */

export type LabSample = {
  id: string;
  name: string;
  description: string;
  files: Record<string, string>;
  /** Where the first reported issue should point, for the error sample. */
  expectedIssue?: { file: string; line: number };
};

const TODO_FILES: Record<string, string> = {
  "index.html": `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>待办清单</title>
  <script src="/vendor/tailwind.js"></script>
  <script src="/vendor/lucide.js"></script>
  <link rel="stylesheet" href="styles.css">
</head>
<body class="min-h-screen bg-slate-50 text-slate-900">
  <main class="mx-auto max-w-md p-6">
    <header class="mb-5 flex items-center justify-between">
      <h1 class="flex items-center gap-2 text-2xl font-semibold">
        <i data-lucide="list-checks" class="size-6 text-indigo-600"></i>
        待办清单
      </h1>
      <button id="reset" type="button" class="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
        <i data-lucide="rotate-ccw" class="size-3.5"></i>
        重置并刷新
      </button>
    </header>
    <form id="add-form" class="mb-4 flex gap-2">
      <input id="new-todo" autocomplete="off" placeholder="添加一条待办…" class="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200">
      <button type="submit" class="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-500">
        <i data-lucide="plus" class="size-4"></i>
        添加
      </button>
    </form>
    <ul id="list" class="space-y-2"></ul>
    <p id="empty" class="hidden rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">还没有待办，添加一条吧。</p>
    <p id="stats" class="mt-4 text-xs text-slate-500"></p>
  </main>
  <script src="js/store.js"></script>
  <script src="js/app.js"></script>
</body>
</html>
`,
  "styles.css": `.todo-done .todo-text {
  color: #94a3b8;
  text-decoration: line-through;
}
`,
  "js/store.js": `window.App = window.App || {};

(function (App) {
  var ITEMS_KEY = "lab-todo:items";
  var VISITS_KEY = "lab-todo:visits";
  var SEED = [
    { id: 1, text: "看看预览里的样式和图标", done: true },
    { id: 2, text: "添加一条待办，然后刷新整个页面", done: false }
  ];

  App.store = {
    load: function () {
      try {
        var saved = JSON.parse(localStorage.getItem(ITEMS_KEY));
        if (Array.isArray(saved)) return saved;
      } catch (error) {}
      this.save(SEED);
      return SEED.slice();
    },
    save: function (items) {
      localStorage.setItem(ITEMS_KEY, JSON.stringify(items));
    },
    countVisit: function () {
      var visits = (Number(localStorage.getItem(VISITS_KEY)) || 0) + 1;
      localStorage.setItem(VISITS_KEY, String(visits));
      return visits;
    }
  };
})(window.App);
`,
  "js/app.js": `(function (App) {
  var items = App.store.load();
  var visits = App.store.countVisit();

  var list = document.getElementById("list");
  var empty = document.getElementById("empty");
  var stats = document.getElementById("stats");
  var form = document.getElementById("add-form");
  var input = document.getElementById("new-todo");

  function icon(name) {
    var element = document.createElement("i");
    element.setAttribute("data-lucide", name);
    element.className = "size-4";
    return element;
  }

  function iconButton(name, label, className, onClick) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.setAttribute("aria-label", label);
    button.appendChild(icon(name));
    button.addEventListener("click", onClick);
    return button;
  }

  function commit() {
    App.store.save(items);
    render();
  }

  function render() {
    list.textContent = "";
    items.forEach(function (item) {
      var row = document.createElement("li");
      row.className =
        "flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm" +
        (item.done ? " todo-done" : "");

      row.appendChild(
        iconButton(
          item.done ? "circle-check" : "circle",
          item.done ? "标记为未完成" : "标记为完成",
          item.done ? "text-emerald-600" : "text-slate-400 hover:text-slate-600",
          function () {
            item.done = !item.done;
            commit();
          }
        )
      );

      var text = document.createElement("span");
      text.className = "todo-text flex-1 text-sm";
      text.textContent = item.text;
      row.appendChild(text);

      row.appendChild(
        iconButton("trash-2", "删除", "text-slate-400 hover:text-rose-600", function () {
          items = items.filter(function (other) {
            return other !== item;
          });
          commit();
        })
      );

      list.appendChild(row);
    });

    var done = items.filter(function (item) {
      return item.done;
    }).length;
    empty.classList.toggle("hidden", items.length > 0);
    stats.textContent = "已完成 " + done + " / " + items.length + " · 第 " + visits + " 次打开";
    lucide.createIcons();
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    items.push({ id: Date.now(), text: text, done: false });
    input.value = "";
    commit();
  });

  document.getElementById("reset").addEventListener("click", function () {
    localStorage.clear();
    location.reload();
  });

  render();
})(window.App);
`,
};

const CHART_FILES: Record<string, string> = {
  "index.html": `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>月度支出</title>
  <script src="/vendor/tailwind.js"></script>
  <script src="/vendor/lucide.js"></script>
  <script src="/vendor/chart.js"></script>
</head>
<body class="min-h-screen bg-slate-50 text-slate-900">
  <main class="mx-auto max-w-2xl p-6">
    <header class="mb-4 flex items-center justify-between">
      <div>
        <h1 class="flex items-center gap-2 text-2xl font-semibold">
          <i data-lucide="chart-column" class="size-6 text-indigo-600"></i>
          月度支出
        </h1>
        <p id="version" class="mt-1 text-xs text-slate-500"></p>
      </div>
      <button id="shuffle" type="button" class="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-500">
        <i data-lucide="shuffle" class="size-4"></i>
        换一组数据
      </button>
    </header>
    <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div class="h-72">
        <canvas id="chart"></canvas>
      </div>
    </section>
  </main>
  <script src="js/app.js"></script>
</body>
</html>
`,
  "js/app.js": `(function () {
  var months = ["7 月", "8 月", "9 月", "10 月", "11 月", "12 月"];

  function randomSpend() {
    return months.map(function () {
      return Math.round(1800 + Math.random() * 2400);
    });
  }

  var chart = new Chart(document.getElementById("chart"), {
    type: "bar",
    data: {
      labels: months,
      datasets: [
        {
          label: "支出（元）",
          data: [2400, 3100, 2750, 3900, 3300, 2950],
          backgroundColor: "#6366f1",
          borderRadius: 6,
          order: 1
        },
        {
          type: "line",
          label: "预算（元）",
          data: [3000, 3000, 3000, 3500, 3500, 3500],
          borderColor: "#f59e0b",
          backgroundColor: "#f59e0b",
          tension: 0.3,
          // 数值小的画在上层：折线压在柱子上面。
          order: 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "bottom",
          // order 也会改变图例顺序，这里按数据集原来的顺序排回去。
          labels: {
            sort: function (a, b) {
              return a.datasetIndex - b.datasetIndex;
            }
          }
        }
      },
      scales: { y: { beginAtZero: true } }
    }
  });

  document.getElementById("version").textContent = "Chart.js " + Chart.version;
  document.getElementById("shuffle").addEventListener("click", function () {
    chart.data.datasets[0].data = randomSpend();
    chart.update();
  });

  lucide.createIcons();
})();
`,
};

const ERROR_FILES: Record<string, string> = {
  "index.html": `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>故意出错</title>
  <script src="/vendor/tailwind.js"></script>
  <link rel="stylesheet" href="styles.css">
</head>
<body class="min-h-screen bg-rose-50 p-6 text-slate-900">
  <main class="notice mx-auto max-w-md rounded-xl bg-white p-5 shadow-sm">
    <h1 id="title" class="text-xl font-semibold"></h1>
    <p class="mt-2 text-sm text-slate-600">这个示例会抛出一个运行错误和一个未处理的 Promise rejection。</p>
    <p id="status" class="mt-3 text-sm font-medium text-rose-600">脚本在出错的那一行停下了。</p>
  </main>
  <script src="js/util.js"></script>
  <script src="js/app.js"></script>
</body>
</html>
`,
  "styles.css": `.notice {
  border: 1px solid #fecdd3;
}

.notice h1 {
  letter-spacing: 0.01em;
}
`,
  "js/util.js": `window.App = window.App || {};

App.formatTitle = function (text) {
  return "⚠ " + text;
};
`,
  "js/app.js": `// 这个文件故意出错，用来验证错误上报和行号映射。
var App = window.App || {};

function renderTitle() {
  document.getElementById("title").textContent = App.formatTitle("故意出错的示例");
}

renderTitle();

// 先制造一个没有人处理的 rejection，它会在脚本结束后才被上报。
Promise.reject(new Error("加载数据失败（故意的 rejection）"));

// 再调用一个不存在的函数，脚本在这里中断。
undefinedFn();

document.getElementById("status").textContent = "这一行不会执行。";
`,
};

/** 1-based line of the first line containing `needle`. */
function lineOfText(source: string, needle: string): number {
  return source.split("\n").findIndex((line) => line.includes(needle)) + 1;
}

export const LAB_SAMPLES: LabSample[] = [
  {
    id: "todo",
    name: "Todo",
    description: "Tailwind + lucide + localStorage。添加数据后刷新整个页面，数据应该还在。",
    files: TODO_FILES,
  },
  {
    id: "chart",
    name: "图表",
    description: "Chart.js 柱状图加折线图。",
    files: CHART_FILES,
  },
  {
    id: "error",
    name: "故意出错",
    description: "一个 undefinedFn() 调用和一个未处理的 rejection，应该显示 2 条问题。",
    files: ERROR_FILES,
    expectedIssue: {
      file: "js/app.js",
      line: lineOfText(ERROR_FILES["js/app.js"], "undefinedFn();"),
    },
  },
];
